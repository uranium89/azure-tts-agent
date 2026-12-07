import { describe, expect, it } from "vitest";
import { boundariesToSrt } from "../../src/subtitles.js";
import type { WordBoundary } from "../../src/types.js";

function word(text: string, offsetMs: number, durationMs: number): WordBoundary {
  return { text, offsetMs, durationMs };
}

describe("boundariesToSrt", () => {
  it("renders two words as one cue", () => {
    const srt = boundariesToSrt([word("hello", 0, 500), word("world", 500, 200)]);
    expect(srt).toContain("00:00:00,000 --> 00:00:01,000");
    expect(srt).toContain("hello world");
  });

  it("widens a short cue to at least 500 ms", () => {
    const srt = boundariesToSrt([word("hi", 0, 0)]);
    expect(srt).toContain("00:00:00,000 --> 00:00:00,500");
  });

  it("wraps at the configured width and keeps at most two lines", () => {
    const srt = boundariesToSrt(
      [word("aaaa", 0, 100), word("bbbb", 100, 100), word("cccc", 200, 100)],
      { maxCharsPerLine: 9, maxLines: 2 },
    );
    expect(srt).toContain("aaaa bbbb\ncccc");
    const textLines = srt
      .split("\n")
      .filter((line) => !line.includes("-->") && !/^\d+$/.test(line));
    expect(textLines.every((line) => line.length <= 9)).toBe(true);
    expect(textLines).toHaveLength(2);
  });

  it("keeps punctuation attached to the preceding word", () => {
    const srt = boundariesToSrt([
      word("Xin", 0, 100),
      word("chào", 100, 100),
      word(",", 200, 50),
      word("hôm", 250, 100),
    ]);
    expect(srt).toContain("Xin chào, hôm");
    expect(srt).not.toContain("chào ,");
  });

  it("returns an empty string with no boundaries", () => {
    expect(boundariesToSrt([])).toBe("");
  });

  it("numbers cues from one and flushes on a long pause", () => {
    const srt = boundariesToSrt([word("one", 0, 100), word("two", 5000, 100)]);
    expect(srt.startsWith("1\n")).toBe(true);
    expect(srt).toContain("\n\n2\n");
  });
});
