import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createTts } from "../../src/index.js";

const enabled =
  process.env.AZURE_TTS_INTEGRATION === "1" &&
  Boolean(process.env.AZURE_SPEECH_KEY) &&
  Boolean(process.env.AZURE_SPEECH_REGION || process.env.AZURE_SPEECH_ENDPOINT);

const tempDirs: string[] = [];

async function outputDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "azure-tts-live-"));
  tempDirs.push(dir);
  return dir;
}

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe.skipIf(!enabled)("live Azure Speech", () => {
  it("synthesizes Vietnamese with word boundaries", async () => {
    const dir = await outputDir();
    const tts = createTts({ outputDir: dir });
    const result = await tts.synthesize({
      text: "Xin chào, đây là bài kiểm tra.",
      voice: "vi-VN-HoaiMyNeural",
      outFile: join(dir, "vi.mp3"),
    });
    expect(result.audio.length).toBeGreaterThan(1000);
    expect(result.boundaries.length).toBeGreaterThan(0);
    expect(result.languages).toEqual(["vi"]);
  }, 60000);

  it("synthesizes English with word boundaries", async () => {
    const dir = await outputDir();
    const tts = createTts({ outputDir: dir });
    const result = await tts.synthesize({
      text: "Hello, this is a test.",
      voice: "en-US-AvaNeural",
      outFile: join(dir, "en.mp3"),
    });
    expect(result.audio.length).toBeGreaterThan(1000);
    expect(result.boundaries.length).toBeGreaterThan(0);
    expect(result.languages).toEqual(["en"]);
  }, 60000);

  it("synthesizes mixed text with two voices and an SRT", async () => {
    const dir = await outputDir();
    const tts = createTts({ outputDir: dir });
    const result = await tts.synthesize({
      text: "Xin chào, hôm nay trời đẹp. Hello there, how are you?",
      voices: { vi: "vi-VN-HoaiMyNeural", en: "en-US-AvaNeural" },
      subtitles: true,
      outFile: join(dir, "mixed.mp3"),
    });
    expect(result.languages).toContain("vi");
    expect(result.languages).toContain("en");
    expect(result.srt).toContain("-->");
    expect(result.audio.length).toBeGreaterThan(1000);
  }, 60000);

  it("chunks and concatenates 4000 characters", async () => {
    const dir = await outputDir();
    const tts = createTts({ outputDir: dir });
    const result = await tts.synthesize({
      text: "Xin chào. ".repeat(400),
      voice: "vi-VN-HoaiMyNeural",
      outFile: join(dir, "long.mp3"),
    });
    expect(result.audio.length).toBeGreaterThan(10000);
  }, 120000);

  it("lists live voices", async () => {
    const tts = createTts();
    const result = await tts.listVoices();
    expect(result.source).toBe("live");
    expect(result.voices.some((voice) => voice.name === "vi-VN-HoaiMyNeural")).toBe(true);
  }, 60000);
});
