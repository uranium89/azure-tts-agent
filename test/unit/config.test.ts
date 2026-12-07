import { isAbsolute } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig, redactSecret, resolveCredentials } from "../../src/config.js";
import { TtsError } from "../../src/errors.js";

describe("loadConfig", () => {
  it("applies defaults", () => {
    const config = loadConfig({});
    expect(config.outputDir.endsWith("azure-tts")).toBe(true);
    expect(config.format).toBe("mp3");
    expect(config.timeoutMs).toBe(60000);
    expect(config.maxCharsPerRequest).toBe(3000);
  });

  it("reads AZURE_TTS_FORMAT and lets an override win", () => {
    expect(loadConfig({ AZURE_TTS_FORMAT: "wav" }).format).toBe("wav");
    expect(loadConfig({ AZURE_TTS_FORMAT: "wav" }, { format: "mp3" }).format).toBe("mp3");
  });

  it("rejects an endpoint that is not a URL", () => {
    expect(() => loadConfig({ AZURE_SPEECH_ENDPOINT: "not a url" })).toThrowError(TtsError);
    try {
      loadConfig({ AZURE_SPEECH_ENDPOINT: "not a url" });
    } catch (error) {
      expect((error as TtsError).code).toBe("INVALID_INPUT");
    }
  });

  it("rejects an endpoint with a non-http protocol", () => {
    expect(() => loadConfig({ AZURE_SPEECH_ENDPOINT: "ftp://example.com" })).toThrowError(TtsError);
  });

  it("freezes the resulting config", () => {
    expect(Object.isFrozen(loadConfig({}))).toBe(true);
  });

  it("normalizes a relative output directory", () => {
    const config = loadConfig({ AZURE_TTS_OUTPUT_DIR: "relative-out" });
    expect(isAbsolute(config.outputDir)).toBe(true);
    expect(config.outputDir.endsWith("relative-out")).toBe(true);
  });
});

describe("resolveCredentials", () => {
  it("throws NO_CREDENTIALS without a key", () => {
    const config = loadConfig({ AZURE_SPEECH_REGION: "southeastasia" });
    expect(() => resolveCredentials(config)).toThrowError(TtsError);
    try {
      resolveCredentials(config);
    } catch (error) {
      expect((error as TtsError).code).toBe("NO_CREDENTIALS");
    }
  });

  it("throws NO_CREDENTIALS with a key but no region or endpoint", () => {
    const config = loadConfig({ AZURE_SPEECH_KEY: "secret" });
    try {
      resolveCredentials(config);
      expect.unreachable("resolveCredentials should throw");
    } catch (error) {
      expect((error as TtsError).code).toBe("NO_CREDENTIALS");
    }
  });

  it("returns the key and region", () => {
    const config = loadConfig({
      AZURE_SPEECH_KEY: "secret",
      AZURE_SPEECH_REGION: "southeastasia",
    });
    expect(resolveCredentials(config)).toEqual({
      key: "secret",
      region: "southeastasia",
    });
  });
});

describe("redactSecret", () => {
  it("replaces the key everywhere", () => {
    expect(redactSecret("key=abc123", "abc123")).toBe("key=[redacted]");
  });

  it("returns the text unchanged without a key", () => {
    expect(redactSecret("key=abc123")).toBe("key=abc123");
  });
});
