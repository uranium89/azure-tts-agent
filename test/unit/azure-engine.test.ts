import { beforeEach, describe, expect, it } from "vitest";
import {
  type AzureCancellationEvent,
  type AzureSdk,
  type AzureSpeechConfig,
  type AzureSynthesisEvent,
  type AzureSynthesizer,
  type AzureWordBoundaryEvent,
  createAzureEngine,
  mapCancellation,
} from "../../src/azure-engine.js";
import { TtsError } from "../../src/errors.js";

interface FakeVoice {
  shortName: string;
  locale: string;
  gender: string | number;
  styleList?: string[];
}

class FakeSpeechConfig implements AzureSpeechConfig {
  speechSynthesisOutputFormat: string | number = 0;
  key = "";
  region = "";
  endpoint: URL | undefined;

  static fromSubscription(key: string, region: string): FakeSpeechConfig {
    const config = new FakeSpeechConfig();
    config.key = key;
    config.region = region;
    return config;
  }

  static fromEndpoint(endpoint: URL, key: string): FakeSpeechConfig {
    const config = new FakeSpeechConfig();
    config.key = key;
    config.endpoint = endpoint;
    return config;
  }
}

class FakeSynthesizer implements AzureSynthesizer {
  static instances: FakeSynthesizer[] = [];
  static cancelPlan: AzureCancellationEvent | undefined;
  static rejectPlan: string | undefined;
  static voices: FakeVoice[] | undefined = [];
  static audio = Buffer.from("audio");

  wordBoundary: ((sender: unknown, event: AzureWordBoundaryEvent) => void) | undefined;
  synthesizeCompleted: ((sender: unknown, event: AzureSynthesisEvent) => void) | undefined;
  synthesisCompleted: ((sender: unknown, event: AzureSynthesisEvent) => void) | undefined;
  canceled: ((sender: unknown, event: AzureCancellationEvent) => void) | undefined;
  SynthesisCanceled: ((sender: unknown, event: AzureCancellationEvent) => void) | undefined;

  readonly config: AzureSpeechConfig;
  ssml = "";
  closed = false;

  constructor(config: AzureSpeechConfig) {
    this.config = config;
    FakeSynthesizer.instances.push(this);
  }

  speakSsmlAsync(ssml: string): undefined | Promise<{ audioData?: Buffer }> {
    this.ssml = ssml;
    if (FakeSynthesizer.rejectPlan) {
      return Promise.reject(new Error(FakeSynthesizer.rejectPlan));
    }
    this.wordBoundary?.({}, { text: "xin", audioOffset: 10_000_000, duration: 5_000_000 });
    const plan = FakeSynthesizer.cancelPlan;
    if (plan) {
      this.canceled?.({}, plan);
      this.SynthesisCanceled?.({}, plan);
      return;
    }
    this.synthesizeCompleted?.({}, { result: { audioData: FakeSynthesizer.audio } });
  }

  async getVoicesAsync(): Promise<{ voices?: FakeVoice[] | undefined }> {
    return { voices: FakeSynthesizer.voices };
  }

  close(): void {
    this.closed = true;
  }
}

const sdk: AzureSdk = {
  SpeechConfig: FakeSpeechConfig,
  SpeechSynthesizer: FakeSynthesizer,
  SpeechSynthesisOutputFormat: {
    Audio24Khz48KBitRateMonoMp3: 6,
    Audio24Khz96KBitRateMonoMp3: 7,
    Riff24Khz16BitMonoPcm: 12,
  },
  CancellationReason: { Error: "Error" },
  CancellationDetails: {
    fromResult: () => ({ ErrorCode: 1, errorDetails: "bad key" }),
  },
};

const request = {
  ssml: '<speak><voice name="vi-VN-HoaiMyNeural">xin</voice></speak>',
  voice: "vi-VN-HoaiMyNeural",
  locale: "vi-VN",
  format: "mp3" as const,
  timeoutMs: 1000,
};

async function failure(promise: Promise<unknown>): Promise<TtsError> {
  const error = await promise.catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(TtsError);
  return error as TtsError;
}

beforeEach(() => {
  FakeSynthesizer.instances = [];
  FakeSynthesizer.cancelPlan = undefined;
  FakeSynthesizer.rejectPlan = undefined;
  FakeSynthesizer.voices = [];
  FakeSynthesizer.audio = Buffer.from("audio");
});

describe("createAzureEngine.synthesize", () => {
  it("returns boundaries in milliseconds and the audio bytes", async () => {
    const engine = createAzureEngine({ key: "secret", region: "southeastasia" }, sdk);
    const result = await engine.synthesize(request);

    expect(result.boundaries).toEqual([{ text: "xin", offsetMs: 1000, durationMs: 500 }]);
    expect(result.audio.equals(Buffer.from("audio"))).toBe(true);
    expect(result.durationMs).toBe(1500);
    expect(FakeSynthesizer.instances[0]?.ssml).toBe(request.ssml);
    expect(FakeSynthesizer.instances[0]?.closed).toBe(true);
  });

  it("maps an async start rejection to SYNTH_FAILED and redacts the key", async () => {
    FakeSynthesizer.rejectPlan = "start failed for secret";
    const engine = createAzureEngine({ key: "secret", region: "southeastasia" }, sdk);
    const error = await failure(engine.synthesize(request));
    expect(error.code).toBe("SYNTH_FAILED");
    expect(error.message).toContain("[redacted]");
    expect(error.message).not.toContain("secret");
  });

  it("sets the SDK output format for wav", async () => {
    const engine = createAzureEngine({ key: "secret", region: "southeastasia" }, sdk);
    await engine.synthesize({ ...request, format: "wav" });
    expect(FakeSynthesizer.instances[0]?.config.speechSynthesisOutputFormat).toBe(12);
  });

  it("maps a 401 cancellation to AUTH", async () => {
    FakeSynthesizer.cancelPlan = { reason: "Error", errorCode: 401 };
    const engine = createAzureEngine({ key: "secret", region: "southeastasia" }, sdk);
    const error = await failure(engine.synthesize(request));
    expect(error.code).toBe("AUTH");
    expect(error.retryable).toBe(false);
  });

  it("maps a 429 cancellation to retryable QUOTA", async () => {
    FakeSynthesizer.cancelPlan = { reason: "Error", errorCode: 429 };
    const engine = createAzureEngine({ key: "secret", region: "southeastasia" }, sdk);
    const error = await failure(engine.synthesize(request));
    expect(error.code).toBe("QUOTA");
    expect(error.retryable).toBe(true);
  });

  it("maps a 503 cancellation to a retryable SYNTH_FAILED", async () => {
    FakeSynthesizer.cancelPlan = { reason: "Error", errorCode: 503 };
    const engine = createAzureEngine({ key: "secret", region: "southeastasia" }, sdk);
    const error = await failure(engine.synthesize(request));
    expect(error.code).toBe("SYNTH_FAILED");
    expect(error.retryable).toBe(true);
  });

  it("redacts the key from cancellation details", async () => {
    FakeSynthesizer.cancelPlan = {
      reason: "Error",
      errorCode: 500,
      errorDetails: "request with key secret failed",
    };
    const engine = createAzureEngine({ key: "secret", region: "southeastasia" }, sdk);
    const error = await failure(engine.synthesize(request));
    expect(error.details).toBe("request with key [redacted] failed");
  });
});

describe("createAzureEngine.listVoices", () => {
  it("maps live voices to VoiceInfo", async () => {
    FakeSynthesizer.voices = [
      {
        shortName: "vi-VN-HoaiMyNeural",
        locale: "vi-VN",
        gender: "Female",
        styleList: ["cheerful"],
      },
    ];
    const engine = createAzureEngine({ key: "secret", region: "southeastasia" }, sdk);
    const voices = await engine.listVoices();
    expect(voices).toEqual([
      {
        name: "vi-VN-HoaiMyNeural",
        locale: "vi-VN",
        gender: "Female",
        styles: ["cheerful"],
        source: "live",
      },
    ]);
    expect(FakeSynthesizer.instances[0]?.closed).toBe(true);
  });

  it("maps numeric SDK genders", async () => {
    FakeSynthesizer.voices = [
      { shortName: "vi-VN-NamMinhNeural", locale: "vi-VN", gender: 2 },
      { shortName: "vi-VN-HoaiMyNeural", locale: "vi-VN", gender: 1 },
    ];
    const engine = createAzureEngine({ key: "secret", region: "southeastasia" }, sdk);
    const voices = await engine.listVoices();
    expect(voices.map((voice) => voice.gender)).toEqual(["Male", "Female"]);
  });

  it("maps a canceled voices result to AUTH", async () => {
    FakeSynthesizer.voices = undefined;
    const engine = createAzureEngine({ key: "secret", region: "southeastasia" }, sdk);
    const error = await failure(engine.listVoices());
    expect(error.code).toBe("AUTH");
    expect(error.message).toContain("bad key");
  });
});

describe("mapCancellation", () => {
  it("maps 403 to AUTH", () => {
    expect(mapCancellation("Error", 403, undefined).code).toBe("AUTH");
  });

  it("maps an unknown error to a non-retryable SYNTH_FAILED", () => {
    const error = mapCancellation("Error", 418, "teapot");
    expect(error.code).toBe("SYNTH_FAILED");
    expect(error.retryable).toBe(false);
    expect(error.details).toBe("teapot");
  });
});
