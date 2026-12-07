export {
  type AudioFormat,
  concatAudio,
  estimateDurationMs,
  FORMATS,
  parseFormat,
} from "./audio.js";
export { createAzureEngine, mapCancellation } from "./azure-engine.js";
export { loadConfig, redactSecret, resolveCredentials } from "./config.js";
export type { EngineRequest, EngineResult, SpeechEngine } from "./engine.js";
export { TtsError, type TtsErrorCode, type TtsErrorOptions } from "./errors.js";
export { detectLanguage, planSegments, type Segment, splitSentences } from "./languages.js";
export { commandExists, findPlayer, playFile } from "./playback.js";
export {
  buildSsml,
  escapeSsml,
  normalizePitch,
  normalizeRate,
} from "./ssml.js";
export { boundariesToSrt } from "./subtitles.js";
export {
  chunkText,
  createTts,
  resolveVoicePlan,
  type Tts,
  type VoicePlanEntry,
  withRetry,
} from "./synth.js";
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
export {
  filterVoices,
  languageOfVoice,
  STATIC_VOICES,
  staticVoices,
  type VoiceFilter,
  voiceLocale,
} from "./voices.js";

export const VERSION = "0.1.0";
