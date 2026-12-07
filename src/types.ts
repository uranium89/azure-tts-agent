export type LanguageCode = "vi" | "en";

export type AudioFormatName = "mp3" | "mp3-hq" | "wav";

export interface TtsConfig {
  key?: string;
  region?: string;
  endpoint?: string;
  outputDir: string;
  format: AudioFormatName;
  timeoutMs: number;
  maxCharsPerRequest: number;
}

export interface VoicePair {
  vi: string;
  en: string;
}

export interface VoiceInfo {
  name: string;
  locale: string;
  gender: string;
  styles?: string[];
  source: "static" | "live";
}

export interface WordBoundary {
  text: string;
  offsetMs: number;
  durationMs: number;
}

export interface SynthesizeOptions {
  text?: string;
  textFile?: string;
  ssml?: string;
  voice?: string;
  voices?: VoicePair;
  language?: LanguageCode;
  style?: string;
  rate?: string | number;
  pitch?: string;
  format?: AudioFormatName;
  subtitles?: boolean;
  outFile?: string;
  inline?: boolean;
}

export interface SynthesizeResult {
  audio: Buffer;
  format: AudioFormatName;
  mimeType: string;
  voices: string[];
  languages: string[];
  durationMs: number;
  boundaries: WordBoundary[];
  srt?: string;
  filePath?: string;
}

export interface SrtOptions {
  maxCharsPerLine?: number;
  maxLines?: number;
  maxCueMs?: number;
}

export interface Player {
  command: string;
  args: string[];
}
