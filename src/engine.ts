import type { AudioFormatName, VoiceInfo, WordBoundary } from "./types.js";

export interface EngineRequest {
  ssml: string;
  voice: string;
  locale: string;
  format: AudioFormatName;
  timeoutMs: number;
}

export interface EngineResult {
  audio: Buffer;
  boundaries: WordBoundary[];
  durationMs: number;
}

export interface SpeechEngine {
  synthesize(req: EngineRequest): Promise<EngineResult>;
  listVoices(): Promise<VoiceInfo[]>;
  close?(): void;
}
