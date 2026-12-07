import { describe, expect, it } from "vitest";
import { TtsError } from "../../src/errors.js";
import { buildSsml, escapeSsml, normalizePitch, normalizeRate } from "../../src/ssml.js";

describe("escapeSsml", () => {
  it("escapes the five XML entities", () => {
    expect(escapeSsml(`a & b < c > d "e" 'f'`)).toBe(
      "a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;",
    );
  });
});

describe("normalizeRate", () => {
  it("converts numbers to signed percentages", () => {
    expect(normalizeRate(0.9)).toBe("-10%");
    expect(normalizeRate(1)).toBe("+0%");
  });

  it("passes valid strings through", () => {
    expect(normalizeRate("+15%")).toBe("+15%");
    expect(normalizeRate("fast")).toBe("fast");
  });

  it("converts numeric strings to signed percentages", () => {
    expect(normalizeRate("0.9")).toBe("-10%");
    expect(normalizeRate("1.1")).toBe("+10%");
  });

  it("returns undefined when unset", () => {
    expect(normalizeRate()).toBeUndefined();
  });

  it("rejects nonsense", () => {
    expect(() => normalizeRate("nonsense")).toThrowError(TtsError);
    try {
      normalizeRate("nonsense");
    } catch (error) {
      expect((error as TtsError).code).toBe("INVALID_INPUT");
    }
  });
});

describe("normalizePitch", () => {
  it("accepts percentages and hertz", () => {
    expect(normalizePitch("-2%")).toBe("-2%");
    expect(normalizePitch("+10Hz")).toBe("+10Hz");
  });

  it("rejects an invalid value", () => {
    expect(() => normalizePitch("higher")).toThrowError(TtsError);
  });
});

describe("buildSsml", () => {
  it("builds a styled prosody SSML document with escaped text", () => {
    const ssml = buildSsml({
      text: `a & b < c > d "e" 'f'`,
      voice: "vi-VN-HoaiMyNeural",
      locale: "vi-VN",
      style: "cheerful",
      rate: 0.9,
    });
    expect(ssml).toContain('xml:lang="vi-VN"');
    expect(ssml).toContain('name="vi-VN-HoaiMyNeural"');
    expect(ssml).toContain('mstts:express-as style="cheerful"');
    expect(ssml).toContain('rate="-10%"');
    expect(ssml).toContain("a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;");
    expect(ssml).not.toContain("< c");
  });

  it("never emits raw script tags", () => {
    const ssml = buildSsml({ text: "<script>", voice: "en-US-AvaNeural", locale: "en-US" });
    expect(ssml).not.toContain("<script>");
    expect(ssml).toContain("&lt;script&gt;");
  });

  it("omits wrappers when no style, rate, or pitch is set", () => {
    const ssml = buildSsml({ text: "hello", voice: "en-US-AvaNeural", locale: "en-US" });
    expect(ssml).not.toContain("mstts:express-as");
    expect(ssml).not.toContain("<prosody");
  });

  it("rejects a style containing a quote or angle bracket", () => {
    expect(() =>
      buildSsml({
        text: "hello",
        voice: "en-US-AvaNeural",
        locale: "en-US",
        style: 'bad"style',
      }),
    ).toThrowError(TtsError);
  });

  it("rejects attribute injection in the voice name", () => {
    expect(() =>
      buildSsml({
        text: "hello",
        voice: 'vi-VN-"><script>',
        locale: "vi-VN",
      }),
    ).toThrowError(TtsError);
  });
});
