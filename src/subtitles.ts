import type { SrtOptions, WordBoundary } from "./types.js";

const DEFAULT_MAX_CHARS_PER_LINE = 42;
const DEFAULT_MAX_LINES = 2;
const DEFAULT_MAX_CUE_MS = 6000;
const MIN_CUE_MS = 500;
const CUE_TAIL_MS = 300;
const MAX_GAP_MS = 2000;

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const millis = total % 1000;
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)},${pad(millis, 3)}`;
}

function wrapWords(words: string[], width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (!line) {
      line = word;
      continue;
    }
    const separator = /^[.,!?;:…%)\]}'"]/.test(word) ? "" : " ";
    if (line.length + separator.length + word.length <= width) {
      line += `${separator}${word}`;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) {
    lines.push(line);
  }
  return lines;
}

function buildCues(
  boundaries: WordBoundary[],
  maxCharsPerLine: number,
  maxLines: number,
  maxCueMs: number,
): WordBoundary[][] {
  const cues: WordBoundary[][] = [];
  let current: WordBoundary[] = [];
  let startMs = 0;
  const characterLimit = maxCharsPerLine * maxLines;

  for (const boundary of boundaries) {
    if (current.length === 0) {
      current = [boundary];
      startMs = boundary.offsetMs;
      continue;
    }

    const previous = current[current.length - 1];
    if (!previous) {
      continue;
    }
    const gap = boundary.offsetMs - (previous.offsetMs + previous.durationMs);
    const candidate = [...current, boundary];
    const candidateText = candidate.map((word) => word.text).join(" ");
    const endMs = boundary.offsetMs + boundary.durationMs;
    const tooLong = candidateText.length > characterLimit;
    const tooManyLines =
      wrapWords(
        candidate.map((word) => word.text),
        maxCharsPerLine,
      ).length > maxLines;
    const tooLongInTime = endMs - startMs > maxCueMs;

    if (gap > MAX_GAP_MS || tooLong || tooManyLines || tooLongInTime) {
      cues.push(current);
      current = [boundary];
      startMs = boundary.offsetMs;
    } else {
      current.push(boundary);
    }
  }

  if (current.length > 0) {
    cues.push(current);
  }
  return cues;
}

export function boundariesToSrt(boundaries: WordBoundary[], opts: SrtOptions = {}): string {
  if (boundaries.length === 0) {
    return "";
  }

  const maxCharsPerLine = opts.maxCharsPerLine ?? DEFAULT_MAX_CHARS_PER_LINE;
  const maxLines = opts.maxLines ?? DEFAULT_MAX_LINES;
  const maxCueMs = opts.maxCueMs ?? DEFAULT_MAX_CUE_MS;
  const cues = buildCues(boundaries, maxCharsPerLine, maxLines, maxCueMs);

  return cues
    .map((cue, index) => {
      const first = cue[0];
      const last = cue[cue.length - 1];
      if (!first || !last) {
        return "";
      }
      const startMs = first.offsetMs;
      const lastEndMs = last.offsetMs + last.durationMs;
      const endMs = Math.max(lastEndMs + CUE_TAIL_MS, startMs + MIN_CUE_MS);
      const text = wrapWords(
        cue.map((word) => word.text),
        maxCharsPerLine,
      ).join("\n");
      return `${index + 1}\n${formatTimestamp(startMs)} --> ${formatTimestamp(endMs)}\n${text}`;
    })
    .join("\n\n");
}
