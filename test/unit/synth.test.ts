import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EngineRequest, SpeechEngine } from "../../src/engine.js";
import { TtsError } from "../../src/errors.js";
import { chunkText, createTts, resolveVoicePlan, withRetry } from "../../src/synth.js";
import type { VoiceInfo, WordBoundary } from "../../src/types.js";

class FakeEngine implements SpeechEngine {
  requests: EngineRequest[] = [];
  boundaries: WordBoundary[] = [
    { text: "a", offsetMs: 0, durationMs: 500 },
    { text: "b", offsetMs: 500, durationMs: 500 },
  ];

  async synthesize(request: EngineRequest) {
    this.requests.push(request);
    return {
      audio: Buffer.alloc(6000, 1),
      boundaries: this.boundaries.map((boundary) => ({ ...boundary })),
      durationMs: 1000,
    };
  }

  async listVoices(): Promise<VoiceInfo[]> {
    return [{ name: "vi-VN-HoaiMyNeural", locale: "vi-VN", gender: "Female", source: "live" }];
  }
}

const ENV_KEYS = [
  "AZURE_SPEECH_KEY",
  "AZURE_SPEECH_REGION",
  "AZURE_SPEECH_ENDPOINT",
  "AZURE_TTS_OUTPUT_DIR",
  "AZURE_TTS_FORMAT",
] as const;

const savedEnv = new Map<string, string | undefined>();
const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "azure-tts-test-"));
  tempDirs.push(dir);
  return dir;
}

async function failureCode(promise: Promise<unknown>): Promise<string> {
  const error = await promise.catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(TtsError);
  return (error as TtsError).code;
}

function makeTts(dir: string, engine: SpeechEngine) {
  return createTts(
    {
      outputDir: dir,
      format: "mp3",
      maxCharsPerRequest: 3000,
    },
    engine,
  );
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  savedEnv.clear();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
});

describe("chunkText", () => {
  it("splits at sentence boundaries under the limit", () => {
    const text = `${"A".repeat(100)}. ${"B".repeat(100)}.`;
    const chunks = chunkText(text, 150);
    expect(chunks).toHaveLength(2);
    expect(chunks.every((chunk) => chunk.length <= 150)).toBe(true);
  });

  it("splits an unbroken token without losing characters", () => {
    const token = "x".repeat(7000);
    const chunks = chunkText(token, 3000);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.every((chunk) => chunk.length <= 3000)).toBe(true);
    expect(chunks.join("")).toBe(token);
  });
});

describe("resolveVoicePlan", () => {
  it("plans one segment per detected language", () => {
    const plan = resolveVoicePlan({
      text: "Xin chào. Hello.",
      voices: { vi: "vi-VN-HoaiMyNeural", en: "en-US-AvaNeural" },
    });
    expect(plan.map((entry) => entry.voice)).toEqual(["vi-VN-HoaiMyNeural", "en-US-AvaNeural"]);
    expect(plan.map((entry) => entry.locale)).toEqual(["vi-VN", "en-US"]);
    expect(plan[0]?.text).toBe("Xin chào.");
    expect(plan[1]?.text).toBe("Hello.");
  });

  it("uses a single voice for the whole text", () => {
    const plan = resolveVoicePlan({ text: "xin chào", voice: "vi-VN-HoaiMyNeural" });
    expect(plan).toEqual([{ text: "xin chào", voice: "vi-VN-HoaiMyNeural", locale: "vi-VN" }]);
  });

  it("rejects a language that does not match the voice", () => {
    expect(() =>
      resolveVoicePlan({ text: "hi", voice: "vi-VN-HoaiMyNeural", language: "en" }),
    ).toThrowError(TtsError);
  });

  it("rejects a request with no voice", () => {
    expect(() => resolveVoicePlan({ text: "hello" })).toThrowError(TtsError);
  });

  it("rejects voice plus voices", () => {
    expect(() =>
      resolveVoicePlan({
        text: "hello",
        voice: "en-US-AvaNeural",
        voices: { vi: "vi-VN-HoaiMyNeural", en: "en-US-AvaNeural" },
      }),
    ).toThrowError(TtsError);
  });

  it("rejects ssml plus voice", () => {
    expect(() =>
      resolveVoicePlan({
        ssml: '<speak><voice name="vi-VN-HoaiMyNeural">xin</voice></speak>',
        voice: "vi-VN-HoaiMyNeural",
      }),
    ).toThrowError(TtsError);
  });

  it("requires a voice element in SSML", () => {
    expect(() => resolveVoicePlan({ ssml: "<speak>xin</speak>" })).toThrowError(TtsError);
  });

  it("rejects a voice pair with swapped languages", () => {
    expect(() =>
      resolveVoicePlan({
        text: "hi",
        voices: { vi: "en-US-AvaNeural", en: "vi-VN-HoaiMyNeural" },
      }),
    ).toThrowError(TtsError);
  });
});

describe("createTts.synthesize", () => {
  it("shifts the second chunk's boundaries by the first chunk's duration", async () => {
    const dir = await tempDir();
    const engine = new FakeEngine();
    const tts = makeTts(dir, engine);
    const result = await tts.synthesize({
      text: "Xin chào. Hello.",
      voices: { vi: "vi-VN-HoaiMyNeural", en: "en-US-AvaNeural" },
      outFile: join(dir, "mixed.mp3"),
    });

    expect(engine.requests).toHaveLength(2);
    expect(result.boundaries.map((boundary) => boundary.offsetMs)).toEqual([0, 500, 1000, 1500]);
    expect(result.durationMs).toBe(2000);
    expect(result.voices).toEqual(["vi-VN-HoaiMyNeural", "en-US-AvaNeural"]);
    expect(result.languages).toEqual(["vi", "en"]);
  });

  it("advances by the chunk audio duration, not the last word", async () => {
    const dir = await tempDir();
    const engine = new FakeEngine();
    engine.boundaries = [
      { text: "a", offsetMs: 0, durationMs: 250 },
      { text: "b", offsetMs: 250, durationMs: 250 },
    ];
    const tts = createTts({ outputDir: dir, format: "mp3", maxCharsPerRequest: 5 }, engine);
    const result = await tts.synthesize({
      text: "aaaa. bbbb.",
      voice: "en-US-AvaNeural",
      outFile: join(dir, "offset.mp3"),
    });
    expect(engine.requests).toHaveLength(2);
    expect(result.boundaries.map((boundary) => boundary.offsetMs)).toEqual([0, 250, 1000, 1250]);
    expect(result.durationMs).toBe(2000);
  });

  it("writes a sibling SRT and returns its text", async () => {
    const dir = await tempDir();
    const tts = makeTts(dir, new FakeEngine());
    const outFile = join(dir, "out.mp3");
    const result = await tts.synthesize({
      text: "xin chào",
      voice: "vi-VN-HoaiMyNeural",
      outFile,
      subtitles: true,
    });

    const srt = await readFile(join(dir, "out.srt"), "utf8");
    expect(srt).toContain("-->");
    expect(result.srt).toBe(srt);
    expect(result.filePath).toBe(outFile);
  });

  it("creates a missing output directory", async () => {
    const dir = await tempDir();
    const tts = makeTts(dir, new FakeEngine());
    const outFile = join(dir, "missing", "deeper", "out.mp3");
    const result = await tts.synthesize({
      text: "xin chào",
      voice: "vi-VN-HoaiMyNeural",
      outFile,
    });
    await expect(stat(outFile)).resolves.toBeTruthy();
    expect(result.filePath).toBe(outFile);
  });

  it("resolves a relative outFile from the current directory", async () => {
    const dir = await tempDir();
    const tts = makeTts(dir, new FakeEngine());
    const name = `azure-tts-relative-${process.pid}-${Date.now()}.mp3`;
    const result = await tts.synthesize({
      text: "hi",
      voice: "en-US-AvaNeural",
      outFile: name,
    });
    expect(result.filePath).toBe(resolve(name));
    await rm(resolve(name), { force: true });
  });

  it("rejects multiple text sources", async () => {
    const dir = await tempDir();
    const tts = makeTts(dir, new FakeEngine());
    expect(
      await failureCode(
        tts.synthesize({ text: "hi", textFile: "ignored.txt", voice: "en-US-AvaNeural" }),
      ),
    ).toBe("INVALID_INPUT");
    expect(
      await failureCode(
        tts.synthesize({
          text: "hi",
          ssml: '<speak><voice name="en-US-AvaNeural">hi</voice></speak>',
        }),
      ),
    ).toBe("INVALID_INPUT");
  });

  it("writes SSML through without rebuilding it", async () => {
    const dir = await tempDir();
    const engine = new FakeEngine();
    const tts = makeTts(dir, engine);
    const ssml =
      '<speak version="1.0" xml:lang="vi-VN"><voice name="vi-VN-HoaiMyNeural">xin</voice></speak>';
    const result = await tts.synthesize({ ssml, outFile: join(dir, "ssml.mp3") });

    expect(engine.requests[0]?.ssml).toBe(ssml);
    expect(result.voices).toEqual(["vi-VN-HoaiMyNeural"]);
    expect(result.languages).toEqual(["vi"]);
  });

  it("throws INVALID_INPUT for empty text without calling the engine", async () => {
    const dir = await tempDir();
    const engine = new FakeEngine();
    const tts = makeTts(dir, engine);
    expect(await failureCode(tts.synthesize({ text: "   ", voice: "vi-VN-HoaiMyNeural" }))).toBe(
      "INVALID_INPUT",
    );
    expect(engine.requests).toHaveLength(0);
  });

  it("throws NO_CREDENTIALS before any engine call", async () => {
    const dir = await tempDir();
    const tts = createTts({ outputDir: dir });
    expect(await failureCode(tts.synthesize({ text: "hi", voice: "en-US-AvaNeural" }))).toBe(
      "NO_CREDENTIALS",
    );
  });

  it("maps a missing text file to IO", async () => {
    const dir = await tempDir();
    const tts = makeTts(dir, new FakeEngine());
    expect(
      await failureCode(
        tts.synthesize({
          textFile: join(dir, "missing.txt"),
          voice: "vi-VN-HoaiMyNeural",
        }),
      ),
    ).toBe("IO");
  });

  it("maps an unwritable destination to IO with the path", async () => {
    const dir = await tempDir();
    const destination = join(dir, "a-directory");
    await mkdir(destination);
    const tts = makeTts(dir, new FakeEngine());
    const error = await tts
      .synthesize({ text: "hi", voice: "en-US-AvaNeural", outFile: destination })
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TtsError);
    expect((error as TtsError).code).toBe("IO");
    expect((error as TtsError).message).toContain(destination);
  });

  it("lists live voices from the engine", async () => {
    const dir = await tempDir();
    const tts = makeTts(dir, new FakeEngine());
    const result = await tts.listVoices({ language: "vi" });
    expect(result.source).toBe("live");
    expect(result.voices.map((voice) => voice.name)).toEqual(["vi-VN-HoaiMyNeural"]);
  });
});

describe("withRetry", () => {
  it("retries a retryable error twice and then succeeds", async () => {
    let calls = 0;
    const value = await withRetry(
      async () => {
        calls += 1;
        if (calls < 3) {
          throw new TtsError("QUOTA", "busy", { retryable: true });
        }
        return "ok";
      },
      { retries: 2, delays: [0, 0] },
    );
    expect(value).toBe("ok");
    expect(calls).toBe(3);
  });

  it("does not retry a non-retryable error", async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls += 1;
          throw new TtsError("AUTH", "bad key");
        },
        { retries: 2, delays: [0, 0] },
      ),
    ).rejects.toThrowError(TtsError);
    expect(calls).toBe(1);
  });
});
