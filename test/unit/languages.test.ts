import { describe, expect, it } from "vitest";
import { detectLanguage, planSegments } from "../../src/languages.js";

describe("detectLanguage", () => {
  it("detects Vietnamese with diacritics", () => {
    expect(detectLanguage("Xin chào, hôm nay trời đẹp.")).toBe("vi");
    expect(detectLanguage("Tiếng Việt rất đẹp.")).toBe("vi");
  });

  it("detects English", () => {
    expect(detectLanguage("Hello, how are you?")).toBe("en");
  });

  it("treats accented Latin text as Vietnamese", () => {
    expect(detectLanguage("café")).toBe("vi");
  });
});

describe("planSegments", () => {
  it("splits a vi/en/vi passage into three segments", () => {
    const segments = planSegments("Xin chào. Hello there. Tạm biệt.");
    expect(segments.map((segment) => segment.language)).toEqual(["vi", "en", "vi"]);
    expect(segments.map((segment) => segment.text)).toEqual([
      "Xin chào.",
      "Hello there.",
      "Tạm biệt.",
    ]);
  });

  it("merges adjacent segments with the same language", () => {
    const segments = planSegments("Xin chào. Tạm biệt. Hello.");
    expect(segments).toHaveLength(2);
    expect(segments[0]?.language).toBe("vi");
    expect(segments[0]?.text).toBe("Xin chào. Tạm biệt.");
    expect(segments[1]?.language).toBe("en");
  });

  it("honors a forced language", () => {
    expect(planSegments("Bất kỳ", "en")).toEqual([{ text: "Bất kỳ", language: "en" }]);
  });

  it("treats newlines as segment boundaries", () => {
    const segments = planSegments("Xin chào\nHello there");
    expect(segments).toEqual([
      { text: "Xin chào", language: "vi" },
      { text: "Hello there", language: "en" },
    ]);
  });

  it("returns no segments for whitespace-only text", () => {
    expect(planSegments("   ")).toEqual([]);
  });
});
