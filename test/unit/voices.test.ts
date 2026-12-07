import { describe, expect, it } from "vitest";
import { TtsError } from "../../src/errors.js";
import {
  filterVoices,
  languageOfVoice,
  STATIC_VOICES,
  staticVoices,
  voiceLocale,
} from "../../src/voices.js";

describe("STATIC_VOICES", () => {
  it("has exactly six curated voices", () => {
    expect(STATIC_VOICES).toHaveLength(6);
    expect(STATIC_VOICES.every((voice) => voice.source === "static")).toBe(true);
  });

  it("includes both Vietnamese voices", () => {
    const names = STATIC_VOICES.map((voice) => voice.name);
    expect(names).toContain("vi-VN-HoaiMyNeural");
    expect(names).toContain("vi-VN-NamMinhNeural");
  });
});

describe("filterVoices", () => {
  it("filters by language", () => {
    expect(filterVoices(STATIC_VOICES, { language: "vi" })).toHaveLength(2);
  });

  it("filters by gender and language", () => {
    expect(filterVoices(STATIC_VOICES, { gender: "male", language: "en" })).toHaveLength(2);
  });

  it("returns a copy of the catalog entries", () => {
    const filtered = staticVoices();
    const first = filtered[0];
    if (!first) {
      throw new Error("staticVoices returned no voices");
    }
    first.name = "mutated";
    expect(STATIC_VOICES[0]?.name).not.toBe("mutated");
  });
});

describe("voiceLocale", () => {
  it("returns the first two parts", () => {
    expect(voiceLocale("vi-VN-HoaiMyNeural")).toBe("vi-VN");
    expect(voiceLocale("en-GB-RyanNeural")).toBe("en-GB");
  });

  it("handles colon-suffixed HD names", () => {
    expect(voiceLocale("vi-VN-Linh:MAI-Voice-2-Flash")).toBe("vi-VN");
  });

  it("rejects a name with no locale", () => {
    expect(() => voiceLocale("Bare")).toThrowError(TtsError);
    try {
      voiceLocale("Bare");
    } catch (error) {
      expect((error as TtsError).code).toBe("INVALID_INPUT");
    }
  });
});

describe("languageOfVoice", () => {
  it("returns the first part", () => {
    expect(languageOfVoice("vi-VN-Linh:MAI-Voice-2-Flash")).toBe("vi");
    expect(languageOfVoice("en-US-AvaNeural")).toBe("en");
  });
});
