import { TtsError } from "./errors.js";
import type { VoiceInfo } from "./types.js";

export const STATIC_VOICES: VoiceInfo[] = [
  {
    name: "vi-VN-HoaiMyNeural",
    locale: "vi-VN",
    gender: "Female",
    source: "static",
  },
  {
    name: "vi-VN-NamMinhNeural",
    locale: "vi-VN",
    gender: "Male",
    source: "static",
  },
  {
    name: "en-US-AvaNeural",
    locale: "en-US",
    gender: "Female",
    source: "static",
  },
  {
    name: "en-US-AndrewNeural",
    locale: "en-US",
    gender: "Male",
    source: "static",
  },
  {
    name: "en-US-JennyNeural",
    locale: "en-US",
    gender: "Female",
    source: "static",
  },
  {
    name: "en-US-GuyNeural",
    locale: "en-US",
    gender: "Male",
    source: "static",
  },
];

export interface VoiceFilter {
  language?: string;
  gender?: string;
}

function cloneVoice(voice: VoiceInfo): VoiceInfo {
  const copy: VoiceInfo = { ...voice };
  if (voice.styles) {
    copy.styles = [...voice.styles];
  }
  return copy;
}

export function filterVoices(voices: VoiceInfo[], filter: VoiceFilter = {}): VoiceInfo[] {
  const language = filter.language?.trim().toLowerCase();
  const gender = filter.gender?.trim().toLowerCase();

  return voices
    .filter((voice) => {
      if (language) {
        const locale = voice.locale.toLowerCase();
        if (locale !== language && !locale.startsWith(`${language}-`)) {
          return false;
        }
      }
      if (gender && voice.gender.toLowerCase() !== gender) {
        return false;
      }
      return true;
    })
    .map(cloneVoice);
}

export function staticVoices(filter?: VoiceFilter): VoiceInfo[] {
  return filterVoices([...STATIC_VOICES], filter);
}

export function voiceLocale(name: string): string {
  const parts = name.split("-").filter((part) => part.length > 0);
  if (parts.length < 2) {
    throw new TtsError(
      "INVALID_INPUT",
      `Voice "${name}" has no locale. Use a full voice name such as vi-VN-HoaiMyNeural.`,
    );
  }
  return `${parts[0]}-${parts[1]}`;
}

export function languageOfVoice(name: string): string {
  const [language = ""] = voiceLocale(name).split("-");
  return language;
}
