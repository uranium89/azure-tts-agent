export {
  type AudioFormat,
  concatAudio,
  estimateDurationMs,
  FORMATS,
  parseFormat,
} from "./audio.js";
export { loadConfig, redactSecret, resolveCredentials } from "./config.js";
export { TtsError, type TtsErrorCode, type TtsErrorOptions } from "./errors.js";
export type {
  AudioFormatName,
  LanguageCode,
  Player,
  SrtOptions,
  SynthesizeOptions,
  SynthesizeResult,
  TtsConfig,
  VoiceInfo,
  VoicePair,
  WordBoundary,
} from "./types.js";

export const VERSION = "0.1.0";
