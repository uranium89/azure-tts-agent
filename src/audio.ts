import { TtsError } from "./errors.js";
import type { AudioFormatName } from "./types.js";

export interface AudioFormat {
  name: AudioFormatName;
  azure: string;
  mimeType: string;
  extension: string;
}

export const FORMATS: Record<AudioFormatName, AudioFormat> = {
  mp3: {
    name: "mp3",
    azure: "audio-24khz-48kbitrate-mono-mp3",
    mimeType: "audio/mpeg",
    extension: "mp3",
  },
  "mp3-hq": {
    name: "mp3-hq",
    azure: "audio-24khz-96kbitrate-mono-mp3",
    mimeType: "audio/mpeg",
    extension: "mp3",
  },
  wav: {
    name: "wav",
    azure: "riff-24khz-16bit-mono-pcm",
    mimeType: "audio/wav",
    extension: "wav",
  },
};

const MP3_BITRATE_KBPS: Record<AudioFormatName, number> = {
  mp3: 48,
  "mp3-hq": 96,
  wav: 0,
};

export function parseFormat(name?: string): AudioFormatName {
  const normalized = name?.trim().toLowerCase();
  if (!normalized) {
    return "mp3";
  }
  if (normalized === "mp3" || normalized === "mp3-hq" || normalized === "wav") {
    return normalized;
  }
  throw new TtsError("INVALID_INPUT", `Unknown audio format "${name}". Use mp3, mp3-hq, or wav.`);
}

interface WavData {
  dataOffset: number;
  dataSize: number;
}

function findWavData(buffer: Buffer): WavData {
  if (
    buffer.length < 12 ||
    buffer.toString("ascii", 0, 4) !== "RIFF" ||
    buffer.toString("ascii", 8, 12) !== "WAVE"
  ) {
    throw new TtsError("INVALID_INPUT", "WAV audio must start with a RIFF/WAVE header.");
  }

  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "data") {
      if (offset + 8 + size > buffer.length) {
        throw new TtsError("INVALID_INPUT", "WAV data chunk is truncated.");
      }
      return { dataOffset: offset, dataSize: size };
    }
    offset += 8 + size + (size % 2);
  }

  throw new TtsError("INVALID_INPUT", "WAV audio has no data chunk.");
}

function wavPayload(buffer: Buffer): Buffer {
  const { dataOffset, dataSize } = findWavData(buffer);
  return buffer.subarray(dataOffset + 8, dataOffset + 8 + dataSize);
}

export function concatAudio(buffers: Buffer[], format: AudioFormatName): Buffer {
  if (buffers.length === 0) {
    return Buffer.alloc(0);
  }
  if (format !== "wav") {
    return Buffer.concat(buffers);
  }

  const first = buffers[0];
  if (!first) {
    return Buffer.alloc(0);
  }
  const { dataOffset } = findWavData(first);
  const header = Buffer.from(first.subarray(0, dataOffset + 8));
  const payload = Buffer.concat(buffers.map(wavPayload));
  const output = Buffer.concat([header, payload]);
  output.writeUInt32LE(output.length - 8, 4);
  output.writeUInt32LE(payload.length, dataOffset + 4);
  return output;
}

export function estimateDurationMs(buffer: Buffer, format: AudioFormatName): number {
  if (format === "wav") {
    let dataSize = buffer.length;
    try {
      dataSize = findWavData(buffer).dataSize;
    } catch {
      // Treat a headerless buffer as raw 24 kHz 16-bit mono PCM.
    }
    return Math.round((dataSize / 48000) * 1000);
  }

  const bitrate = MP3_BITRATE_KBPS[format];
  return Math.round((buffer.length * 8) / bitrate);
}
