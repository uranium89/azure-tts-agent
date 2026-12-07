import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { FORMATS } from "../audio.js";
import { loadConfig } from "../config.js";
import { TtsError } from "../errors.js";
import { safeId } from "../paths.js";
import { createTts } from "../synth.js";
import type { SynthesizeOptions, SynthesizeResult } from "../types.js";
import { staticVoices } from "../voices.js";

const MAX_INLINE_BYTES = 5 * 1024 * 1024;

export const SERVER_INSTRUCTIONS =
  "Every synthesis needs an explicit voice. Curated voices: vi-VN-HoaiMyNeural " +
  "(female), vi-VN-NamMinhNeural (male), en-US-AvaNeural (female), " +
  "en-US-AndrewNeural (male), en-US-JennyNeural (female), en-US-GuyNeural (male). " +
  "Use voices: { vi, en } for mixed Vietnamese and English text. " +
  "tts_list_voices works without credentials and reports source: static.";

const formatSchema = z.enum(["mp3", "mp3-hq", "wav"]);
const voicesSchema = z.object({ vi: z.string(), en: z.string() });

function toolError(error: unknown): CallToolResult {
  const ttsError =
    error instanceof TtsError
      ? error
      : new TtsError("SYNTH_FAILED", error instanceof Error ? error.message : String(error));
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({ code: ttsError.code, message: ttsError.message }),
      },
    ],
  };
}

function jsonContent(data: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data) }],
  };
}

function synthesizeContent(result: SynthesizeResult, inline: boolean): CallToolResult {
  const data: Record<string, unknown> = {
    file: result.filePath,
    format: result.format,
    mimeType: result.mimeType,
    voices: result.voices,
    languages: result.languages,
    durationMs: result.durationMs,
    boundaries: result.boundaries,
  };
  if (result.srt !== undefined) {
    data.srt = result.srt;
  }

  const content: CallToolResult["content"] = [{ type: "text", text: JSON.stringify(data) }];
  if (inline) {
    if (result.audio.length <= MAX_INLINE_BYTES) {
      content.push({
        type: "audio",
        data: result.audio.toString("base64"),
        mimeType: result.mimeType,
      });
    } else {
      data.note = "Audio is larger than 5 MB. Use the file path.";
      content[0] = { type: "text", text: JSON.stringify(data) };
    }
  }
  return { content };
}

function synthesisOptions(args: {
  text?: string | undefined;
  ssml?: string | undefined;
  voice?: string | undefined;
  voices?: { vi: string; en: string } | undefined;
  language?: "vi" | "en" | undefined;
  style?: string | undefined;
  rate?: string | number | undefined;
  pitch?: string | undefined;
  format?: "mp3" | "mp3-hq" | "wav" | undefined;
  subtitles?: boolean | undefined;
  outFile?: string | undefined;
  inline?: boolean | undefined;
}): SynthesizeOptions {
  const options: SynthesizeOptions = {};
  if (args.text !== undefined) {
    options.text = args.text;
  }
  if (args.ssml !== undefined) {
    options.ssml = args.ssml;
  }
  if (args.voice !== undefined) {
    options.voice = args.voice;
  }
  if (args.voices !== undefined) {
    options.voices = args.voices;
  }
  if (args.language !== undefined) {
    options.language = args.language;
  }
  if (args.style !== undefined) {
    options.style = args.style;
  }
  if (args.rate !== undefined) {
    options.rate = args.rate;
  }
  if (args.pitch !== undefined) {
    options.pitch = args.pitch;
  }
  if (args.format !== undefined) {
    options.format = args.format;
  }
  if (args.subtitles !== undefined) {
    options.subtitles = args.subtitles;
  }
  if (args.outFile !== undefined) {
    options.outFile = args.outFile;
  }
  if (args.inline !== undefined) {
    options.inline = args.inline;
  }
  return options;
}

function credentialsPresent(): boolean {
  const config = loadConfig(process.env);
  return Boolean(config.key && (config.region || config.endpoint));
}

export function registerTools(server: McpServer): void {
  server.registerTool(
    "tts_speak",
    {
      title: "Speak text now",
      description:
        "Synthesize text with an explicit voice and return a file path plus inline audio.",
      inputSchema: {
        text: z.string().min(1),
        voice: z.string().optional(),
        voices: voicesSchema.optional(),
        language: z.enum(["vi", "en"]).optional(),
        style: z.string().optional(),
        rate: z.union([z.string(), z.number()]).optional(),
        pitch: z.string().optional(),
        format: formatSchema.optional(),
      },
    },
    async (args) => {
      try {
        const result = await createTts().synthesize(synthesisOptions({ ...args, inline: true }));
        return synthesizeContent(result, true);
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "tts_synthesize",
    {
      title: "Synthesize to a file",
      description: "Synthesize text with an explicit voice and optionally write subtitles.",
      inputSchema: {
        text: z.string().min(1),
        voice: z.string().optional(),
        voices: voicesSchema.optional(),
        language: z.enum(["vi", "en"]).optional(),
        style: z.string().optional(),
        rate: z.union([z.string(), z.number()]).optional(),
        pitch: z.string().optional(),
        format: formatSchema.optional(),
        subtitles: z.boolean().optional(),
        outFile: z.string().optional(),
        inline: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const result = await createTts().synthesize(synthesisOptions(args));
        return synthesizeContent(result, args.inline === true);
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "tts_list_voices",
    {
      title: "List voices",
      description:
        "List Azure voices. Uses the live list when credentials exist, otherwise the curated catalog.",
      inputSchema: {
        language: z.string().optional(),
        gender: z.string().optional(),
        live: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const filter: { language?: string; gender?: string } = {};
        if (args.language !== undefined) {
          filter.language = args.language;
        }
        if (args.gender !== undefined) {
          filter.gender = args.gender;
        }

        if (args.live === true || (args.live !== false && credentialsPresent())) {
          try {
            const result = await createTts().listVoices(filter);
            return jsonContent({ source: "live", voices: result.voices });
          } catch (error) {
            if (
              args.live === true ||
              !(error instanceof TtsError) ||
              error.code !== "NO_CREDENTIALS"
            ) {
              throw error;
            }
          }
        }
        return jsonContent({ source: "static", voices: staticVoices(filter) });
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "tts_synthesize_ssml",
    {
      title: "Synthesize SSML",
      description: "Synthesize raw SSML that owns its own voice and locale.",
      inputSchema: {
        ssml: z.string().min(1),
        format: formatSchema.optional(),
        inline: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const result = await createTts().synthesize(synthesisOptions(args));
        return synthesizeContent(result, args.inline === true);
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "tts_batch",
    {
      title: "Synthesize many clips",
      description: "Synthesize up to 50 clips sequentially. Every item needs a unique id.",
      inputSchema: {
        items: z
          .array(
            z.object({
              id: z.string().min(1),
              text: z.string().min(1),
              voice: z.string().optional(),
              voices: voicesSchema.optional(),
              language: z.enum(["vi", "en"]).optional(),
            }),
          )
          .min(1)
          .max(50),
        outDir: z.string().optional(),
        subtitles: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const seen = new Set<string>();
        const targets = new Set<string>();
        for (const item of args.items) {
          if (seen.has(item.id)) {
            throw new TtsError("INVALID_INPUT", `Duplicate batch id "${item.id}".`);
          }
          seen.add(item.id);
          const target = safeId(item.id);
          if (targets.has(target)) {
            throw new TtsError(
              "INVALID_INPUT",
              `Batch ids collide after filename sanitization: "${target}".`,
            );
          }
          targets.add(target);
        }

        const config = loadConfig(process.env);
        const outDir = args.outDir ?? config.outputDir;
        const tts = createTts(args.outDir ? { outputDir: args.outDir } : {});
        const extension = FORMATS[config.format].extension;
        const results: Array<Record<string, unknown>> = [];

        for (const item of args.items) {
          const options: SynthesizeOptions = {
            text: item.text,
            outFile: join(outDir, `${safeId(item.id)}.${extension}`),
          };
          if (item.voice !== undefined) {
            options.voice = item.voice;
          }
          if (item.voices !== undefined) {
            options.voices = item.voices;
          }
          if (item.language !== undefined) {
            options.language = item.language;
          }
          if (args.subtitles) {
            options.subtitles = true;
          }

          try {
            const result = await tts.synthesize(options);
            results.push({
              id: item.id,
              ok: true,
              file: result.filePath,
              durationMs: result.durationMs,
              voices: result.voices,
              languages: result.languages,
            });
          } catch (error) {
            const ttsError =
              error instanceof TtsError
                ? error
                : new TtsError(
                    "SYNTH_FAILED",
                    error instanceof Error ? error.message : String(error),
                  );
            results.push({
              id: item.id,
              ok: false,
              error: { code: ttsError.code, message: ttsError.message },
            });
          }
        }

        return jsonContent({ items: results });
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "tts_doctor",
    {
      title: "Check configuration",
      description:
        "Report credential presence, format, output directory, and optional live reachability.",
      inputSchema: {},
    },
    async () => {
      try {
        const config = loadConfig(process.env);
        const credentials = Boolean(config.key && (config.region || config.endpoint));
        const data: Record<string, unknown> = {
          credentials,
          key: Boolean(config.key),
          region: Boolean(config.region),
          endpoint: Boolean(config.endpoint),
          format: config.format,
          outputDir: config.outputDir,
        };

        if (credentials) {
          try {
            const result = await createTts().listVoices();
            data.reachable = true;
            data.voiceCount = result.voices.length;
          } catch {
            data.reachable = false;
          }
        } else {
          data.reachable = false;
        }

        return jsonContent(data);
      } catch (error) {
        return toolError(error);
      }
    },
  );
}
