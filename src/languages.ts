import type { LanguageCode } from "./types.js";

export interface Segment {
  text: string;
  language: LanguageCode;
}

const VIETNAMESE_CHARACTERS = /[\u00C0-\u00FF\u0100-\u017F\u1EA0-\u1EF9]/;

export function detectLanguage(text: string): LanguageCode {
  return VIETNAMESE_CHARACTERS.test(text) ? "vi" : "en";
}

export function splitSentences(text: string): string[] {
  if (typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
    return [...segmenter.segment(text)].map((part) => part.segment);
  }
  return text.match(/[^.!?…]+[.!?…]*/g) ?? [text];
}

export function planSegments(text: string, forced?: LanguageCode): Segment[] {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }
  if (forced) {
    return [{ text: trimmed, language: forced }];
  }

  const segments: Segment[] = [];
  for (const part of splitSentences(trimmed)) {
    const sentence = part.trim();
    if (!sentence) {
      continue;
    }
    const language = detectLanguage(sentence);
    const last = segments.at(-1);
    if (last?.language === language) {
      last.text = `${last.text} ${sentence}`;
    } else {
      segments.push({ text: sentence, language });
    }
  }
  return segments;
}
