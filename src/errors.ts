export type TtsErrorCode =
  | "NO_CREDENTIALS"
  | "AUTH"
  | "QUOTA"
  | "INVALID_INPUT"
  | "SYNTH_FAILED"
  | "PLAYER_NOT_FOUND"
  | "TIMEOUT"
  | "IO";

export interface TtsErrorOptions {
  retryable?: boolean;
  details?: string;
}

export class TtsError extends Error {
  readonly code: TtsErrorCode;
  readonly retryable: boolean;
  readonly details?: string;

  constructor(code: TtsErrorCode, message: string, options: TtsErrorOptions = {}) {
    super(message);
    this.name = "TtsError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }
}
