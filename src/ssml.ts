import { TtsError } from "./errors.js";

const RATE_PERCENT = /^[+-]?\d+(\.\d+)?%$/;
const RATE_KEYWORD = /^(x-slow|slow|medium|fast|x-fast|default)$/;
const PITCH_VALUE = /^[+-]?\d+(\.\d+)?(Hz|st|%)$/;
const PITCH_KEYWORD = /^(x-low|low|medium|high|x-high|default)$/;

export function escapeSsml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function normalizeRate(rate?: string | number): string | undefined {
  if (rate === undefined) {
    return undefined;
  }
  if (typeof rate === "number") {
    if (!Number.isFinite(rate)) {
      throw new TtsError("INVALID_INPUT", `Invalid rate: ${rate}.`);
    }
    const percent = Math.round((rate - 1) * 100);
    return `${percent >= 0 ? "+" : ""}${percent}%`;
  }
  const value = rate.trim();
  if (RATE_PERCENT.test(value) || RATE_KEYWORD.test(value)) {
    return value;
  }
  throw new TtsError(
    "INVALID_INPUT",
    `Invalid rate "${rate}". Use a percentage such as -10%, a multiplier such as 0.9, or slow/fast.`,
  );
}

export function normalizePitch(pitch?: string): string | undefined {
  if (pitch === undefined) {
    return undefined;
  }
  const value = pitch.trim();
  if (PITCH_VALUE.test(value) || PITCH_KEYWORD.test(value)) {
    return value;
  }
  throw new TtsError(
    "INVALID_INPUT",
    `Invalid pitch "${pitch}". Use a percentage, Hz, semitones, or low/high.`,
  );
}

export function buildSsml(opts: {
  text: string;
  voice: string;
  locale: string;
  style?: string | undefined;
  rate?: string | number | undefined;
  pitch?: string | undefined;
}): string {
  if (opts.style !== undefined && (opts.style.includes('"') || opts.style.includes("<"))) {
    throw new TtsError("INVALID_INPUT", `Invalid style "${opts.style}".`);
  }

  let inner = escapeSsml(opts.text);

  const rate = normalizeRate(opts.rate);
  const pitch = normalizePitch(opts.pitch);
  const prosody: string[] = [];
  if (rate) {
    prosody.push(`rate="${rate}"`);
  }
  if (pitch) {
    prosody.push(`pitch="${pitch}"`);
  }
  if (prosody.length > 0) {
    inner = `<prosody ${prosody.join(" ")}>${inner}</prosody>`;
  }
  if (opts.style) {
    inner = `<mstts:express-as style="${opts.style}">${inner}</mstts:express-as>`;
  }

  return (
    '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" ' +
    'xmlns:mstts="https://www.w3.org/2001/mstts" ' +
    `xml:lang="${opts.locale}"><voice name="${opts.voice}">${inner}</voice></speak>`
  );
}
