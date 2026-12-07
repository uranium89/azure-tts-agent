import { describe, expect, it } from "vitest";
import { TtsError } from "../../src/errors.js";

describe("TtsError", () => {
  it("keeps the code, message, and retryable flag", () => {
    const error = new TtsError("AUTH", "bad key", { retryable: false });
    expect(error.code).toBe("AUTH");
    expect(error.message).toBe("bad key");
    expect(error.retryable).toBe(false);
  });

  it("is an Error", () => {
    expect(new TtsError("IO", "disk") instanceof Error).toBe(true);
  });

  it("defaults retryable to false", () => {
    expect(new TtsError("INVALID_INPUT", "nope").retryable).toBe(false);
  });
});
