import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseFormat } from "./audio.js";
import { TtsError } from "./errors.js";
import type { TtsConfig } from "./types.js";

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_CHARS = 3000;

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function validateEndpoint(endpoint: string | undefined): string | undefined {
  if (!endpoint) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new TtsError(
      "INVALID_INPUT",
      `AZURE_SPEECH_ENDPOINT must be a full URL such as https://example.cognitiveservices.azure.com/. Received "${endpoint}".`,
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TtsError(
      "INVALID_INPUT",
      `AZURE_SPEECH_ENDPOINT must use http or https, not "${url.protocol}".`,
    );
  }
  return endpoint;
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Partial<TtsConfig> = {},
): TtsConfig {
  const key = clean(overrides.key) ?? clean(env.AZURE_SPEECH_KEY);
  const region = clean(overrides.region) ?? clean(env.AZURE_SPEECH_REGION);
  const endpoint = validateEndpoint(clean(overrides.endpoint) ?? clean(env.AZURE_SPEECH_ENDPOINT));
  const outputDir = resolve(
    clean(overrides.outputDir) ?? clean(env.AZURE_TTS_OUTPUT_DIR) ?? join(tmpdir(), "azure-tts"),
  );
  const format = parseFormat(overrides.format ?? clean(env.AZURE_TTS_FORMAT));
  const timeoutMs = overrides.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxCharsPerRequest = overrides.maxCharsPerRequest ?? DEFAULT_MAX_CHARS;

  const config: TtsConfig = { outputDir, format, timeoutMs, maxCharsPerRequest };
  if (key) {
    config.key = key;
  }
  if (region) {
    config.region = region;
  }
  if (endpoint) {
    config.endpoint = endpoint;
  }
  return Object.freeze(config);
}

export function resolveCredentials(config: TtsConfig): {
  key: string;
  region?: string;
  endpoint?: string;
} {
  const key = clean(config.key);
  if (!key) {
    throw new TtsError(
      "NO_CREDENTIALS",
      "AZURE_SPEECH_KEY is required. Set it in the environment or pass it in the config.",
    );
  }

  const region = clean(config.region);
  const endpoint = clean(config.endpoint);
  if (!region && !endpoint) {
    throw new TtsError(
      "NO_CREDENTIALS",
      "AZURE_SPEECH_REGION or AZURE_SPEECH_ENDPOINT is required.",
    );
  }

  const credentials: { key: string; region?: string; endpoint?: string } = { key };
  if (region) {
    credentials.region = region;
  }
  if (endpoint) {
    credentials.endpoint = endpoint;
  }
  return credentials;
}

export function redactSecret(text: string, key?: string): string {
  const secret = key?.trim();
  if (!secret) {
    return text;
  }
  return text.split(secret).join("[redacted]");
}
