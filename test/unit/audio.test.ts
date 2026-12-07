import { describe, expect, it } from "vitest";
import { concatAudio, estimateDurationMs, FORMATS, parseFormat } from "../../src/audio.js";
import { TtsError } from "../../src/errors.js";

function wav(payload: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + payload.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(payload.length, 40);
  return Buffer.concat([header, payload]);
}

describe("parseFormat", () => {
  it("maps mp3-hq to the 96 kbps Azure format", () => {
    expect(FORMATS[parseFormat("mp3-hq")].azure).toBe("audio-24khz-96kbitrate-mono-mp3");
  });

  it("defaults to mp3", () => {
    expect(parseFormat()).toBe("mp3");
  });

  it("rejects an unknown format", () => {
    expect(() => parseFormat("opus")).toThrowError(TtsError);
    try {
      parseFormat("opus");
    } catch (error) {
      expect((error as TtsError).code).toBe("INVALID_INPUT");
    }
  });
});

describe("concatAudio", () => {
  it("concatenates MP3 buffers directly", () => {
    const a = Buffer.from([1, 2, 3]);
    const b = Buffer.from([4, 5]);
    expect(concatAudio([a, b], "mp3").length).toBe(a.length + b.length);
  });

  it("rewrites the WAV header when concatenating", () => {
    const a = wav(Buffer.from([1, 2, 3, 4]));
    const b = wav(Buffer.from([5, 6, 7, 8]));
    const output = concatAudio([a, b], "wav");

    expect(output.toString("ascii", 0, 4)).toBe("RIFF");
    expect(output.toString("ascii", 8, 12)).toBe("WAVE");
    expect(output.readUInt32LE(40)).toBe(8);
    expect(output.readUInt32LE(4)).toBe(output.length - 8);
    expect([...output.subarray(44)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("rejects WAV input without a data chunk", () => {
    expect(() => concatAudio([Buffer.from("not a wav")], "wav")).toThrowError(TtsError);
  });
});

describe("estimateDurationMs", () => {
  it("estimates a 48 kbps MP3 from its bitrate", () => {
    expect(estimateDurationMs(Buffer.alloc(6000), "mp3")).toBe(1000);
  });

  it("estimates WAV from the data chunk", () => {
    expect(estimateDurationMs(wav(Buffer.alloc(48000)), "wav")).toBe(1000);
  });
});
