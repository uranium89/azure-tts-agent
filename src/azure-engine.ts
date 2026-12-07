import { estimateDurationMs } from "./audio.js";
import { redactSecret } from "./config.js";
import type { EngineRequest, EngineResult, SpeechEngine } from "./engine.js";
import { TtsError, type TtsErrorCode, type TtsErrorOptions } from "./errors.js";
import type { AudioFormatName, VoiceInfo, WordBoundary } from "./types.js";

export interface AzureCredentials {
  key: string;
  region?: string;
  endpoint?: string;
}

export interface AzureSpeechConfig {
  speechSynthesisOutputFormat: number | string;
}

export interface AzureWordBoundaryEvent {
  text: string;
  audioOffset: number;
  duration: number;
}

export interface AzureSynthesisEvent {
  result: { audioData: Buffer | ArrayBuffer | Uint8Array };
}

export interface AzureSynthesisResultLike {
  audioData?: Buffer | ArrayBuffer | Uint8Array;
}

export interface AzureCancellationEvent {
  reason?: string | number;
  errorCode?: number;
  errorDetails?: string;
  result?: unknown;
}

export interface AzureSynthesizer {
  wordBoundary?: ((sender: unknown, event: AzureWordBoundaryEvent) => void) | undefined;
  synthesizeCompleted?: ((sender: unknown, event: AzureSynthesisEvent) => void) | undefined;
  synthesisCompleted?: ((sender: unknown, event: AzureSynthesisEvent) => void) | undefined;
  canceled?: ((sender: unknown, event: AzureCancellationEvent) => void) | undefined;
  SynthesisCanceled?: ((sender: unknown, event: AzureCancellationEvent) => void) | undefined;
  speakSsmlAsync(ssml: string): undefined | Promise<AzureSynthesisResultLike>;
  getVoicesAsync(): Promise<{ voices?: AzureVoice[] | undefined }>;
  close(): void;
}

export interface AzureVoice {
  shortName?: string;
  locale?: string;
  gender?: string | number;
  styleList?: string[];
}

export interface AzureSdk {
  SpeechConfig: {
    fromSubscription(key: string, region: string): AzureSpeechConfig;
    fromEndpoint(endpoint: URL, key: string): AzureSpeechConfig;
  };
  SpeechSynthesizer: new (config: AzureSpeechConfig) => AzureSynthesizer;
  SpeechSynthesisOutputFormat: Record<string, string | number>;
  CancellationReason?: Record<string, string | number>;
  CancellationDetails?: {
    fromResult(result: unknown): {
      reason?: string | number;
      errorDetails?: string;
      ErrorCode?: number;
    };
  };
}

function toBuffer(data: Buffer | ArrayBuffer | Uint8Array): Buffer {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (data instanceof Uint8Array) {
    return Buffer.from(data);
  }
  return Buffer.from(new Uint8Array(data));
}

const OUTPUT_FORMAT_KEYS: Record<AudioFormatName, string> = {
  mp3: "Audio24Khz48KBitRateMonoMp3",
  "mp3-hq": "Audio24Khz96KBitRateMonoMp3",
  wav: "Riff24Khz16BitMonoPcm",
};

async function loadAzureSdk(): Promise<AzureSdk> {
  const loaded = (await import("microsoft-cognitiveservices-speech-sdk")) as unknown as
    | ({ default?: AzureSdk } & AzureSdk)
    | undefined;
  if (!loaded) {
    throw new TtsError("SYNTH_FAILED", "Failed to load the Azure Speech SDK.");
  }
  return loaded.default ?? loaded;
}

function buildSpeechConfig(sdk: AzureSdk, creds: AzureCredentials): AzureSpeechConfig {
  if (creds.endpoint) {
    let endpoint: URL;
    try {
      endpoint = new URL(creds.endpoint);
    } catch {
      throw new TtsError(
        "INVALID_INPUT",
        `Azure endpoint must be a full URL. Received "${creds.endpoint}".`,
      );
    }
    return sdk.SpeechConfig.fromEndpoint(endpoint, creds.key);
  }
  if (creds.region) {
    return sdk.SpeechConfig.fromSubscription(creds.key, creds.region);
  }
  throw new TtsError("NO_CREDENTIALS", "Azure Speech region or endpoint is required.");
}

function classifyCancellation(errorCode: number | undefined): {
  code: TtsErrorCode;
  retryable: boolean;
} {
  if (errorCode === 401 || errorCode === 403 || errorCode === 1) {
    return { code: "AUTH", retryable: false };
  }
  if (errorCode === 429 || errorCode === 3 || errorCode === 8) {
    return { code: "QUOTA", retryable: true };
  }
  if (
    errorCode !== undefined &&
    ((errorCode >= 500 && errorCode <= 599) || errorCode === 5 || errorCode === 6)
  ) {
    return { code: "SYNTH_FAILED", retryable: true };
  }
  return { code: "SYNTH_FAILED", retryable: false };
}

export function mapCancellation(
  reason: string,
  errorCode: number | undefined,
  details: string | undefined,
  key?: string,
): TtsError {
  const { code, retryable } = classifyCancellation(errorCode);
  const safeDetails = details ? redactSecret(details, key) : undefined;
  const message = redactSecret(
    `Azure synthesis canceled${errorCode === undefined ? "" : ` (${errorCode})`}: ${
      safeDetails ?? reason
    }`,
    key,
  );
  const options: TtsErrorOptions = { retryable };
  if (safeDetails) {
    options.details = safeDetails;
  }
  return new TtsError(code, message, options);
}

interface CancellationInfo {
  reason: string;
  errorCode?: number;
  details?: string;
}

function readCancellation(sdk: AzureSdk, event: AzureCancellationEvent): CancellationInfo {
  let reason = "Error";
  let errorCode: number | undefined;
  let details: string | undefined;

  if (event.reason !== undefined || event.errorCode !== undefined) {
    reason = String(event.reason ?? "Error");
    errorCode = event.errorCode;
    details = event.errorDetails;
  } else if (event.result !== undefined && sdk.CancellationDetails) {
    const cancellation = sdk.CancellationDetails.fromResult(event.result);
    reason = String(cancellation.reason ?? "Error");
    errorCode = cancellation.ErrorCode;
    details = cancellation.errorDetails;
  }

  const info: CancellationInfo = { reason };
  if (errorCode !== undefined) {
    info.errorCode = errorCode;
  }
  if (details !== undefined) {
    info.details = details;
  }
  return info;
}

function durationFrom(boundaries: WordBoundary[], audio: Buffer, format: AudioFormatName): number {
  const last = boundaries.at(-1);
  return last ? last.offsetMs + last.durationMs : estimateDurationMs(audio, format);
}

function startError(error: unknown, key: string): TtsError {
  if (error instanceof TtsError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new TtsError("SYNTH_FAILED", `Azure synthesis failed: ${redactSecret(message, key)}`);
}

const GENDER_NAMES: Record<number, string> = {
  0: "Unknown",
  1: "Female",
  2: "Male",
  3: "Neutral",
};

function genderName(gender: string | number | undefined): string {
  if (typeof gender === "string") {
    return gender || "Unknown";
  }
  if (typeof gender === "number") {
    return GENDER_NAMES[gender] ?? "Unknown";
  }
  return "Unknown";
}

function toVoiceInfo(voice: AzureVoice): VoiceInfo {
  const info: VoiceInfo = {
    name: voice.shortName ?? "",
    locale: voice.locale ?? "",
    gender: genderName(voice.gender),
    source: "live",
  };
  if (voice.styleList && voice.styleList.length > 0) {
    info.styles = [...voice.styleList];
  }
  return info;
}

export function createAzureEngine(creds: AzureCredentials, sdk?: AzureSdk): SpeechEngine {
  const sdkPromise = sdk ? Promise.resolve(sdk) : loadAzureSdk();

  return {
    async synthesize(request: EngineRequest): Promise<EngineResult> {
      const azure = await sdkPromise;
      return new Promise<EngineResult>((resolve, reject) => {
        const config = buildSpeechConfig(azure, creds);
        const outputFormat = azure.SpeechSynthesisOutputFormat[OUTPUT_FORMAT_KEYS[request.format]];
        if (outputFormat === undefined) {
          reject(
            new TtsError(
              "SYNTH_FAILED",
              `The Azure Speech SDK has no output format for "${request.format}".`,
            ),
          );
          return;
        }
        config.speechSynthesisOutputFormat = outputFormat;

        let synthesizer: AzureSynthesizer;
        try {
          synthesizer = new azure.SpeechSynthesizer(config);
        } catch (error) {
          reject(
            new TtsError(
              "SYNTH_FAILED",
              `Failed to create the Azure synthesizer: ${redactSecret(String(error), creds.key)}`,
            ),
          );
          return;
        }

        const boundaries: WordBoundary[] = [];
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const settle = (action: () => void): void => {
          if (settled) {
            return;
          }
          settled = true;
          if (timer !== undefined) {
            clearTimeout(timer);
          }
          try {
            synthesizer.close();
          } catch {
            // Closing is best effort; the result is already decided.
          }
          action();
        };

        timer = setTimeout(() => {
          settle(() => {
            reject(
              new TtsError("TIMEOUT", `Azure synthesis timed out after ${request.timeoutMs} ms.`),
            );
          });
        }, request.timeoutMs);

        synthesizer.wordBoundary = (_sender, event) => {
          if (settled) {
            return;
          }
          boundaries.push({
            text: event.text,
            offsetMs: Math.round(event.audioOffset / 10_000),
            durationMs: Math.round(event.duration / 10_000),
          });
        };

        const completed = (_sender: unknown, event: AzureSynthesisEvent): void => {
          settle(() => {
            const audio = toBuffer(event.result.audioData);
            resolve({
              audio,
              boundaries,
              durationMs: durationFrom(boundaries, audio, request.format),
            });
          });
        };
        synthesizer.synthesizeCompleted = completed;
        synthesizer.synthesisCompleted = completed;

        const canceled = (_sender: unknown, event: AzureCancellationEvent): void => {
          const cancellation = readCancellation(azure, event);
          settle(() => {
            reject(
              mapCancellation(
                cancellation.reason,
                cancellation.errorCode,
                cancellation.details,
                creds.key,
              ),
            );
          });
        };
        synthesizer.canceled = canceled;
        synthesizer.SynthesisCanceled = canceled;

        const started = (() => {
          try {
            return synthesizer.speakSsmlAsync(request.ssml);
          } catch (error) {
            settle(() => {
              reject(startError(error, creds.key));
            });
            return undefined;
          }
        })();

        if (started && typeof started.then === "function") {
          void started
            .then((result) => {
              if (result?.audioData) {
                completed(undefined, { result: { audioData: result.audioData } });
              }
            })
            .catch((error: unknown) => {
              settle(() => {
                reject(startError(error, creds.key));
              });
            });
        }
      });
    },

    async listVoices(): Promise<VoiceInfo[]> {
      const azure = await sdkPromise;
      const config = buildSpeechConfig(azure, creds);
      const synthesizer = new azure.SpeechSynthesizer(config);
      try {
        const result = await synthesizer.getVoicesAsync();
        if (!result.voices) {
          const details = azure.CancellationDetails?.fromResult(result);
          const mapped = classifyCancellation(details?.ErrorCode);
          throw new TtsError(
            mapped.code,
            `Failed to list Azure voices: ${redactSecret(
              details?.errorDetails ?? "request canceled",
              creds.key,
            )}`,
            { retryable: mapped.retryable },
          );
        }
        return result.voices.map(toVoiceInfo);
      } catch (error) {
        if (error instanceof TtsError) {
          throw error;
        }
        throw new TtsError(
          "SYNTH_FAILED",
          `Failed to list Azure voices: ${redactSecret(String(error), creds.key)}`,
        );
      } finally {
        try {
          synthesizer.close();
        } catch {
          // Closing is best effort.
        }
      }
    },
  };
}
