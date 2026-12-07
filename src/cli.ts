import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Command, CommanderError, type OptionValues } from "commander";
import { FORMATS, parseFormat } from "./audio.js";
import { loadConfig } from "./config.js";
import { TtsError } from "./errors.js";
import { VERSION } from "./index.js";
import { collidingIds, safeId, srtPathFor } from "./paths.js";
import { playFile } from "./playback.js";
import { createTts } from "./synth.js";
import type {
  SynthesizeOptions,
  SynthesizeResult,
  TtsConfig,
  VoiceInfo,
  VoicePair,
} from "./types.js";
import { staticVoices } from "./voices.js";

interface CliFlags {
  voice?: string;
  voiceVi?: string;
  voiceEn?: string;
  lang?: string;
  out?: string;
  format?: string;
  style?: string;
  rate?: string;
  pitch?: string;
  srt?: boolean;
  play?: boolean;
  inline?: boolean;
  json?: boolean;
  live?: boolean;
  gender?: string;
  outDir?: string;
  concurrency?: string;
  http?: boolean;
  host?: string;
  port?: string;
}

interface BatchItem {
  id: string;
  text?: string;
  voice?: string;
  voices?: VoicePair;
  language?: "vi" | "en";
  error?: TtsError;
}

interface BatchSuccess {
  id: string;
  ok: true;
  file?: string;
  srt?: string;
  durationMs: number;
  voices: string[];
  languages: string[];
}

interface BatchFailure {
  id: string;
  ok: false;
  error: { code: string; message: string };
}

type BatchResult = BatchSuccess | BatchFailure;

function usage(message: string): TtsError {
  return new TtsError("INVALID_INPUT", message);
}

function flagsOf(options: OptionValues): CliFlags {
  return options as CliFlags;
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value));
}

function rateValue(value: string): string | number {
  const trimmed = value.trim();
  return /^[+-]?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : value;
}

function synthesisOptions(flags: CliFlags, text?: string, textFile?: string): SynthesizeOptions {
  const options: SynthesizeOptions = {};
  if (text !== undefined) {
    options.text = text;
  }
  if (textFile !== undefined) {
    options.textFile = textFile;
  }

  const voice = flags.voice?.trim();
  const vi = flags.voiceVi?.trim();
  const en = flags.voiceEn?.trim();
  if (voice && (vi || en)) {
    throw usage("--voice cannot be combined with --voice-vi/--voice-en.");
  }
  if (vi || en) {
    if (!vi || !en) {
      throw usage("Mixed mode requires both --voice-vi and --voice-en.");
    }
    options.voices = { vi, en };
  } else if (voice) {
    options.voice = voice;
  } else {
    throw usage("A voice is required. Use --voice <name> or --voice-vi/--voice-en.");
  }

  if (flags.lang !== undefined) {
    if (flags.lang !== "vi" && flags.lang !== "en") {
      throw usage("--lang must be vi or en.");
    }
    options.language = flags.lang;
  }
  if (flags.out) {
    options.outFile = flags.out;
  }
  if (flags.format) {
    options.format = parseFormat(flags.format);
  }
  if (flags.style) {
    options.style = flags.style;
  }
  if (flags.rate) {
    options.rate = rateValue(flags.rate);
  }
  if (flags.pitch) {
    options.pitch = flags.pitch;
  }
  if (flags.srt) {
    options.subtitles = true;
  }
  if (flags.inline) {
    options.inline = true;
  }
  return options;
}

function emitResult(result: SynthesizeResult, flags: CliFlags): void {
  if (flags.json) {
    const data: Record<string, unknown> = {
      file: result.filePath,
      voices: result.voices,
      languages: result.languages,
      durationMs: result.durationMs,
    };
    if (flags.srt && result.filePath) {
      data.srt = srtPathFor(result.filePath);
    }
    if (flags.inline) {
      data.audio = result.audio.toString("base64");
    }
    printJson({ ok: true, data });
    return;
  }
  if (result.filePath) {
    console.log(result.filePath);
  }
}

function fail(error: unknown, json: boolean): void {
  const ttsError =
    error instanceof TtsError
      ? error
      : new TtsError("SYNTH_FAILED", error instanceof Error ? error.message : String(error));
  if (json) {
    printJson({
      ok: false,
      error: { code: ttsError.code, message: ttsError.message },
    });
  } else {
    console.error(ttsError.message);
  }
  process.exitCode = ttsError.code === "INVALID_INPUT" ? 2 : 1;
}

async function guard(json: boolean, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    if (error instanceof CommanderError) {
      process.exitCode = error.exitCode === 0 ? 0 : 2;
      return;
    }
    fail(error, json);
  }
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (chunk: Buffer) => chunks.push(chunk));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
    process.stdin.resume();
  });
}

async function readInput(parts: string[]): Promise<string> {
  const joined = parts.join(" ").trim();
  if (joined === "-") {
    return readStdin();
  }
  if (joined) {
    return joined;
  }
  if (process.stdin.isTTY) {
    throw usage("Text is required. Pass text, -, or pipe it on stdin.");
  }
  return readStdin();
}

function addSynthesisOptions(command: Command): Command {
  return command
    .option("--voice <name>", "voice for the whole text")
    .option("--voice-vi <name>", "Vietnamese voice for mixed text")
    .option("--voice-en <name>", "English voice for mixed text")
    .option("--lang <language>", "language override: vi or en")
    .option("-o, --out <file>", "output audio file")
    .option("--format <format>", "mp3, mp3-hq, or wav")
    .option("--style <style>", "Azure speaking style")
    .option("--rate <rate>", "speech rate, for example 0.9 or +10%")
    .option("--pitch <pitch>", "pitch, for example -2% or +10Hz")
    .option("--srt", "write an SRT beside the audio")
    .option("--play", "play the audio after writing it")
    .option("--inline", "include base64 audio in JSON output")
    .option("--json", "print a JSON envelope");
}

async function runSay(parts: string[], flags: CliFlags): Promise<void> {
  await guard(Boolean(flags.json), async () => {
    const text = await readInput(parts);
    const tts = createTts();
    const result = await tts.synthesize(synthesisOptions(flags, text));
    if (flags.play && result.filePath) {
      await playFile(result.filePath);
    }
    emitResult(result, flags);
  });
}

async function runFile(input: string, flags: CliFlags): Promise<void> {
  await guard(Boolean(flags.json), async () => {
    const tts = createTts();
    const result = await tts.synthesize(synthesisOptions(flags, undefined, input));
    if (flags.play && result.filePath) {
      await playFile(result.filePath);
    }
    emitResult(result, flags);
  });
}

async function runVoices(flags: CliFlags): Promise<void> {
  await guard(Boolean(flags.json), async () => {
    const filter: { language?: string; gender?: string } = {};
    if (flags.lang !== undefined) {
      if (flags.lang !== "vi" && flags.lang !== "en") {
        throw usage("--lang must be vi or en.");
      }
      filter.language = flags.lang;
    }
    if (flags.gender) {
      filter.gender = flags.gender;
    }

    const config = loadConfig(process.env);
    const canUseLive = Boolean(config.key && (config.region || config.endpoint));
    let voices: VoiceInfo[];
    let source: "static" | "live" = "static";

    if (flags.live || canUseLive) {
      try {
        const result = await createTts().listVoices(filter);
        voices = result.voices;
        source = "live";
      } catch (error) {
        const missingCredentials = error instanceof TtsError && error.code === "NO_CREDENTIALS";
        if (flags.live || !missingCredentials) {
          throw error;
        }
        voices = staticVoices(filter);
      }
    } else {
      voices = staticVoices(filter);
    }

    if (flags.json) {
      printJson({ ok: true, data: { source, voices } });
      return;
    }
    console.log("NAME\tLOCALE\tGENDER\tSOURCE");
    for (const voice of voices) {
      console.log(`${voice.name}\t${voice.locale}\t${voice.gender}\t${source}`);
    }
  });
}

async function runDoctor(flags: CliFlags): Promise<void> {
  await guard(Boolean(flags.json), async () => {
    const config = loadConfig(process.env);
    const credentials = Boolean(config.key && (config.region || config.endpoint));

    let live: { reachable: boolean; voiceCount?: number } | undefined;
    if (flags.live) {
      try {
        const result = await createTts().listVoices();
        live = { reachable: true, voiceCount: result.voices.length };
      } catch {
        live = { reachable: false };
      }
    }

    if (flags.json) {
      const data: Record<string, unknown> = {
        credentials,
        key: Boolean(config.key),
        region: Boolean(config.region),
        endpoint: Boolean(config.endpoint),
        format: config.format,
        outputDir: config.outputDir,
      };
      if (live) {
        data.live = live;
      }
      printJson({ ok: true, data });
      return;
    }

    console.log(`credentials: ${credentials ? "yes" : "no"}`);
    console.log(`key: ${config.key ? "set" : "not set"}`);
    console.log(`region: ${config.region ? "set" : "not set"}`);
    console.log(`endpoint: ${config.endpoint ? "set" : "not set"}`);
    console.log(`format: ${config.format}`);
    console.log(`output: ${config.outputDir}`);
    if (live) {
      console.log(
        live.reachable ? `live: reachable (${live.voiceCount ?? 0} voices)` : "live: unreachable",
      );
    }
  });
}

function parseBatchItem(value: unknown, index: number): BatchItem {
  const fallbackId = `line-${index + 1}`;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      id: fallbackId,
      error: new TtsError("INVALID_INPUT", `Line ${index + 1} is not a JSON object.`),
    };
  }
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : fallbackId;
  if (typeof record.text !== "string" || !record.text.trim()) {
    return {
      id,
      error: new TtsError("INVALID_INPUT", `Line ${index + 1} requires text.`),
    };
  }

  const item: BatchItem = { id, text: record.text };
  if (typeof record.voice === "string" && record.voice.trim()) {
    item.voice = record.voice.trim();
  }
  if (typeof record.voices === "object" && record.voices !== null) {
    const pair = record.voices as Record<string, unknown>;
    if (typeof pair.vi === "string" && typeof pair.en === "string") {
      item.voices = { vi: pair.vi, en: pair.en };
    } else {
      item.error = new TtsError(
        "INVALID_INPUT",
        `Line ${index + 1} voices must include vi and en.`,
      );
    }
  }
  if (record.lang === "vi" || record.lang === "en") {
    item.language = record.lang;
  }
  return item;
}

async function runBatch(manifest: string, flags: CliFlags): Promise<void> {
  await guard(Boolean(flags.json), async () => {
    const concurrency = flags.concurrency === undefined ? 1 : Number(flags.concurrency);
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 3) {
      throw usage("--concurrency must be 1, 2, or 3.");
    }

    let raw: string;
    try {
      raw = await readFile(manifest, "utf8");
    } catch (error) {
      throw new TtsError(
        "IO",
        `Failed to read ${manifest}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const items: BatchItem[] = [];
    const lines = raw.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]?.trim();
      if (!line) {
        continue;
      }
      try {
        items.push(parseBatchItem(JSON.parse(line) as unknown, index));
      } catch {
        items.push({
          id: `line-${index + 1}`,
          error: new TtsError("INVALID_INPUT", `Line ${index + 1} is not valid JSON.`),
        });
      }
    }

    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
    }
    for (const item of items) {
      if (!item.error && (counts.get(item.id) ?? 0) > 1) {
        item.error = new TtsError("INVALID_INPUT", `Duplicate batch id "${item.id}".`);
      }
    }

    for (const [safe, group] of collidingIds(items.filter((item) => !item.error))) {
      for (const item of group) {
        item.error = new TtsError(
          "INVALID_INPUT",
          `Batch ids collide after filename sanitization: "${safe}".`,
        );
      }
    }

    const overrides: Partial<TtsConfig> = flags.outDir ? { outputDir: flags.outDir } : {};
    const config = loadConfig(process.env, overrides);
    const tts = createTts(overrides);
    const results: BatchResult[] = new Array(items.length);
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) {
          return;
        }
        const item = items[index];
        if (!item) {
          continue;
        }
        if (item.error) {
          results[index] = {
            id: item.id,
            ok: false,
            error: { code: item.error.code, message: item.error.message },
          };
          continue;
        }

        const options: SynthesizeOptions = {
          text: item.text ?? "",
          outFile: join(config.outputDir, `${safeId(item.id)}.${FORMATS[config.format].extension}`),
        };
        if (item.voice) {
          options.voice = item.voice;
        }
        if (item.voices) {
          options.voices = item.voices;
        }
        if (item.language) {
          options.language = item.language;
        }
        if (flags.srt) {
          options.subtitles = true;
        }

        try {
          const result = await tts.synthesize(options);
          const success: BatchSuccess = {
            id: item.id,
            ok: true,
            durationMs: result.durationMs,
            voices: result.voices,
            languages: result.languages,
          };
          if (result.filePath) {
            success.file = result.filePath;
            if (flags.srt) {
              success.srt = srtPathFor(result.filePath);
            }
          }
          results[index] = success;
        } catch (error) {
          const ttsError =
            error instanceof TtsError
              ? error
              : new TtsError(
                  "SYNTH_FAILED",
                  error instanceof Error ? error.message : String(error),
                );
          results[index] = {
            id: item.id,
            ok: false,
            error: { code: ttsError.code, message: ttsError.message },
          };
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, worker),
    );

    const failed = results.some((result) => !result.ok);
    if (flags.json) {
      printJson({ ok: !failed, data: { items: results } });
    } else {
      for (const result of results) {
        if (result.ok) {
          console.log(`${result.id}: ${result.file ?? "written"}`);
        } else {
          console.log(`${result.id}: ${result.error.code} ${result.error.message}`);
        }
      }
    }
    if (failed) {
      process.exitCode = 1;
    }
  });
}

async function runMcp(flags: CliFlags): Promise<void> {
  await guard(false, async () => {
    const options: { http?: boolean; host?: string; port?: number } = {};
    if (flags.http) {
      options.http = true;
    }
    if (flags.host) {
      options.host = flags.host;
    }
    if (flags.port !== undefined) {
      const port = Number(flags.port);
      if (!Number.isInteger(port) || port <= 0 || port > 65535) {
        throw usage("--port must be a number between 1 and 65535.");
      }
      options.port = port;
    }
    const module = (await import("./mcp.js")) as unknown as {
      startMcpServer: (opts?: { http?: boolean; host?: string; port?: number }) => Promise<void>;
    };
    await module.startMcpServer(options);
  });
}

const program = new Command();
program
  .name("azure-tts")
  .description("Azure text-to-speech for agents: library, CLI, and MCP server.")
  .version(VERSION);
program.exitOverride();

addSynthesisOptions(
  program
    .command("say [text...]")
    .description("synthesize text, or stdin when text is omitted or -"),
).action(async (parts: string[], options: OptionValues) => {
  await runSay(parts, flagsOf(options));
});

addSynthesisOptions(program.command("file <input>").description("synthesize a text file")).action(
  async (input: string, options: OptionValues) => {
    await runFile(input, flagsOf(options));
  },
);

program
  .command("voices")
  .description("list curated or live Azure voices")
  .option("--lang <language>", "filter by vi or en")
  .option("--gender <gender>", "filter by Female or Male")
  .option("--live", "force a live Azure voice list")
  .option("--json", "print a JSON envelope")
  .action(async (options: OptionValues) => {
    await runVoices(flagsOf(options));
  });

program
  .command("batch <manifest>")
  .description("synthesize one JSONL item per line")
  .option("--out-dir <dir>", "output directory")
  .option("--srt", "write an SRT beside each audio file")
  .option("--json", "print a JSON envelope")
  .option("--concurrency <count>", "1 to 3 items at a time")
  .action(async (manifest: string, options: OptionValues) => {
    await runBatch(manifest, flagsOf(options));
  });

program
  .command("doctor")
  .description("check credentials and configuration")
  .option("--live", "also check live Azure reachability")
  .option("--json", "print a JSON envelope")
  .action(async (options: OptionValues) => {
    await runDoctor(flagsOf(options));
  });

program
  .command("mcp")
  .description("run the MCP server over stdio, or HTTP with --http")
  .option("--http", "serve Streamable HTTP at /mcp")
  .option("--host <host>", "HTTP host")
  .option("--port <port>", "HTTP port")
  .action(async (options: OptionValues) => {
    await runMcp(flagsOf(options));
  });

try {
  await program.parseAsync(process.argv);
} catch (error) {
  if (error instanceof CommanderError) {
    process.exitCode = error.exitCode === 0 ? 0 : 2;
  } else {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
