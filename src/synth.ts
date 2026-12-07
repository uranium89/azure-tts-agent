import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { concatAudio, estimateDurationMs, FORMATS, parseFormat } from "./audio.js";
import { createAzureEngine } from "./azure-engine.js";
import { loadConfig, resolveCredentials } from "./config.js";
import type { SpeechEngine } from "./engine.js";
import { TtsError } from "./errors.js";
import { planSegments, splitSentences } from "./languages.js";
import { playFile } from "./playback.js";
import { buildSsml } from "./ssml.js";
import { boundariesToSrt } from "./subtitles.js";
import type {
  AudioFormatName,
  SynthesizeOptions,
  SynthesizeResult,
  TtsConfig,
  VoiceInfo,
  WordBoundary,
} from "./types.js";
import { filterVoices, languageOfVoice, voiceLocale } from "./voices.js";

export interface Tts {
  synthesize(opts: SynthesizeOptions): Promise<SynthesizeResult>;
  speak(opts: SynthesizeOptions): Promise<SynthesizeResult>;
  listVoices(filter?: {
    language?: string;
    gender?: string;
  }): Promise<{ voices: VoiceInfo[]; source: "live" }>;
}

export interface VoicePlanEntry {
  text: string;
  voice: string;
  locale: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function extractSsmlVoice(ssml: string): string {
  const match = /<voice\b[^>]*\bname\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(ssml);
  const name = match?.[1] ?? match?.[2];
  if (!name) {
    throw new TtsError("INVALID_INPUT", 'SSML must include a <voice name="..."> element.');
  }
  return name;
}

export function resolveVoicePlan(opts: SynthesizeOptions): VoicePlanEntry[] {
  const voice = opts.voice?.trim();
  const hasVoices = opts.voices !== undefined;
  const hasSsml = opts.ssml !== undefined;
  const selected = (voice ? 1 : 0) + (hasVoices ? 1 : 0) + (hasSsml ? 1 : 0);

  if (selected === 0) {
    throw new TtsError(
      "INVALID_INPUT",
      "A voice is required. Pass voice, voices: { vi, en }, or ssml.",
    );
  }
  if (selected > 1) {
    throw new TtsError("INVALID_INPUT", "Pass exactly one of voice, voices, or ssml.");
  }

  if (hasSsml) {
    if (
      voice ||
      hasVoices ||
      opts.language !== undefined ||
      opts.style !== undefined ||
      opts.rate !== undefined ||
      opts.pitch !== undefined
    ) {
      throw new TtsError(
        "INVALID_INPUT",
        "SSML owns voice, language, style, rate, and pitch. Do not pass them with ssml.",
      );
    }
    const ssml = opts.ssml ?? "";
    const ssmlVoice = extractSsmlVoice(ssml);
    return [{ text: ssml, voice: ssmlVoice, locale: voiceLocale(ssmlVoice) }];
  }

  const text = opts.text ?? "";

  if (hasVoices) {
    const pair = opts.voices;
    if (!pair) {
      throw new TtsError("INVALID_INPUT", "voices must include vi and en.");
    }
    const vi = pair.vi.trim();
    const en = pair.en.trim();
    if (!vi || !en) {
      throw new TtsError("INVALID_INPUT", "voices must include both vi and en.");
    }
    if (languageOfVoice(vi) !== "vi") {
      throw new TtsError("INVALID_INPUT", `voices.vi must be a Vietnamese voice, got "${vi}".`);
    }
    if (languageOfVoice(en) !== "en") {
      throw new TtsError("INVALID_INPUT", `voices.en must be an English voice, got "${en}".`);
    }
    const planFor = (language: "vi" | "en"): string => (language === "vi" ? vi : en);
    return planSegments(text, opts.language).map((segment) => {
      const chosen = planFor(segment.language);
      return {
        text: segment.text,
        voice: chosen,
        locale: voiceLocale(chosen),
      };
    });
  }

  if (voice) {
    const locale = voiceLocale(voice);
    if (opts.language && languageOfVoice(voice) !== opts.language) {
      throw new TtsError("INVALID_INPUT", `Voice "${voice}" is not a ${opts.language} voice.`);
    }
    const trimmed = text.trim();
    return trimmed ? [{ text: trimmed, voice, locale }] : [];
  }

  throw new TtsError("INVALID_INPUT", "A voice is required.");
}

function splitLong(text: string, maxChars: number): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(" ", maxChars);
    if (cut <= 0) {
      cut = maxChars;
    }
    const part = rest.slice(0, cut).trim();
    if (part) {
      parts.push(part);
    }
    rest = rest.slice(cut).trimStart();
  }
  const tail = rest.trim();
  if (tail) {
    parts.push(tail);
  }
  return parts;
}

export function chunkText(text: string, maxChars: number): string[] {
  if (maxChars <= 0) {
    throw new TtsError("INVALID_INPUT", "maxChars must be greater than zero.");
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }

  const chunks: string[] = [];
  let current = "";
  for (const sentence of splitSentences(trimmed)) {
    const clean = sentence.trim();
    if (!clean) {
      continue;
    }
    const parts = clean.length > maxChars ? splitLong(clean, maxChars) : [clean];
    for (const part of parts) {
      if (!current) {
        current = part;
      } else if (current.length + 1 + part.length <= maxChars) {
        current += ` ${part}`;
      } else {
        chunks.push(current);
        current = part;
      }
    }
  }
  if (current) {
    chunks.push(current);
  }
  return chunks;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { retries?: number; delays?: number[] } = {},
): Promise<T> {
  const delays = opts.delays ?? [500, 1500];
  const retries = opts.retries ?? delays.length;
  let attempt = 0;

  while (true) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= retries || !(error instanceof TtsError) || !error.retryable) {
        throw error;
      }
      const delay = delays[Math.min(attempt, delays.length - 1)] ?? 0;
      if (delay > 0) {
        await sleep(delay);
      }
      attempt += 1;
    }
  }
}

async function readTextFile(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    throw new TtsError("IO", `Failed to read ${path}: ${errorMessage(error)}`);
  }
}

async function writeOutput(filePath: string, data: Buffer | string): Promise<void> {
  const directory = dirname(filePath);
  const temp = join(
    directory,
    `.${basename(filePath)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`,
  );
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(temp, data);
    await rename(temp, filePath);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw new TtsError("IO", `Failed to write ${filePath}: ${errorMessage(error)}`);
  }
}

function srtPathFor(filePath: string): string {
  const extension = extname(filePath);
  return `${extension ? filePath.slice(0, -extension.length) : filePath}.srt`;
}

function outputPathFor(
  opts: SynthesizeOptions,
  config: TtsConfig,
  format: AudioFormatName,
  voice: string,
): string {
  if (opts.outFile) {
    return resolve(opts.outFile);
  }
  const safeVoice = voice.replace(/[^A-Za-z0-9]/g, "-");
  return join(config.outputDir, `${Date.now()}-${safeVoice}.${FORMATS[format].extension}`);
}

async function textFor(opts: SynthesizeOptions): Promise<string> {
  if (opts.text !== undefined && opts.text.trim() !== "") {
    return opts.text;
  }
  if (opts.textFile) {
    return readTextFile(opts.textFile);
  }
  return opts.text ?? "";
}

export function createTts(overrides: Partial<TtsConfig> = {}, engine?: SpeechEngine): Tts {
  const config = loadConfig(process.env, overrides);
  let activeEngine = engine;

  const getEngine = (): SpeechEngine => {
    if (!activeEngine) {
      activeEngine = createAzureEngine(resolveCredentials(config));
    }
    return activeEngine;
  };

  async function synthesize(opts: SynthesizeOptions): Promise<SynthesizeResult> {
    const hasText = opts.text !== undefined && opts.text.trim() !== "";
    const sources =
      Number(hasText) + Number(opts.textFile !== undefined) + Number(opts.ssml !== undefined);
    if (sources > 1) {
      throw new TtsError("INVALID_INPUT", "Pass exactly one of text, textFile, or ssml.");
    }
    if (sources === 0) {
      throw new TtsError("INVALID_INPUT", "Text is required. Pass text, textFile, or ssml.");
    }

    const preview = resolveVoicePlan({ ...opts, text: opts.text ?? "" });
    const format = parseFormat(opts.format ?? config.format);

    let text = "";
    if (opts.ssml === undefined) {
      text = await textFor(opts);
      if (!text.trim()) {
        throw new TtsError("INVALID_INPUT", "Text is empty or contains only whitespace.");
      }
    }

    const plan = opts.ssml === undefined ? resolveVoicePlan({ ...opts, text }) : preview;
    if (plan.length === 0) {
      throw new TtsError("INVALID_INPUT", "Text is empty or contains only whitespace.");
    }

    const synthesized = getEngine();
    const audioBuffers: Buffer[] = [];
    const boundaries: WordBoundary[] = [];
    let elapsedMs = 0;

    for (const entry of plan) {
      const chunks =
        opts.ssml !== undefined ? [opts.ssml] : chunkText(entry.text, config.maxCharsPerRequest);
      for (const chunk of chunks) {
        const ssml =
          opts.ssml ??
          buildSsml({
            text: chunk,
            voice: entry.voice,
            locale: entry.locale,
            style: opts.style,
            rate: opts.rate,
            pitch: opts.pitch,
          });
        const result = await withRetry(() =>
          synthesized.synthesize({
            ssml,
            voice: entry.voice,
            locale: entry.locale,
            format,
            timeoutMs: config.timeoutMs,
          }),
        );

        audioBuffers.push(result.audio);
        for (const boundary of result.boundaries) {
          boundaries.push({
            text: boundary.text,
            offsetMs: boundary.offsetMs + elapsedMs,
            durationMs: boundary.durationMs,
          });
        }
        const last = result.boundaries.at(-1);
        elapsedMs += last
          ? last.offsetMs + last.durationMs
          : estimateDurationMs(result.audio, format);
      }
    }

    const audio = concatAudio(audioBuffers, format);
    const filePath = outputPathFor(opts, config, format, plan[0]?.voice ?? "audio");

    await writeOutput(filePath, audio);

    const result: SynthesizeResult = {
      audio,
      format,
      mimeType: FORMATS[format].mimeType,
      voices: [...new Set(plan.map((entry) => entry.voice))],
      languages: [...new Set(plan.map((entry) => languageOfVoice(entry.voice)))],
      durationMs: elapsedMs,
      boundaries,
      filePath,
    };

    if (opts.subtitles) {
      const srt = boundariesToSrt(boundaries);
      await writeOutput(srtPathFor(filePath), srt);
      result.srt = srt;
    }

    return result;
  }

  async function speak(opts: SynthesizeOptions): Promise<SynthesizeResult> {
    const format = parseFormat(opts.format ?? config.format);
    const tempFile = join(
      tmpdir(),
      `azure-tts-${process.pid}-${Date.now()}.${FORMATS[format].extension}`,
    );
    const result = await synthesize({ ...opts, outFile: tempFile });
    await playFile(result.filePath ?? tempFile);
    return result;
  }

  async function listVoices(filter?: {
    language?: string;
    gender?: string;
  }): Promise<{ voices: VoiceInfo[]; source: "live" }> {
    const voices = await getEngine().listVoices();
    return {
      voices: filterVoices(voices, filter),
      source: "live",
    };
  }

  return { synthesize, speak, listVoices };
}
