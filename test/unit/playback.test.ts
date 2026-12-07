import { describe, expect, it } from "vitest";
import { TtsError } from "../../src/errors.js";
import { findPlayer, playFile } from "../../src/playback.js";

function existsOnly(...commands: string[]): (command: string) => boolean {
  return (command) => commands.includes(command);
}

describe("findPlayer", () => {
  it("prefers ffplay on linux", () => {
    expect(findPlayer("linux", existsOnly("ffplay", "mpv", "paplay", "aplay"))?.command).toBe(
      "ffplay",
    );
  });

  it("falls back to mpv when ffplay is absent", () => {
    expect(findPlayer("linux", existsOnly("mpv", "paplay", "aplay"))?.command).toBe("mpv");
  });

  it("falls back to paplay and then aplay", () => {
    expect(findPlayer("linux", existsOnly("paplay", "aplay"))?.command).toBe("paplay");
    expect(findPlayer("linux", existsOnly("aplay"))?.command).toBe("aplay");
  });

  it("uses afplay on darwin", () => {
    expect(findPlayer("darwin", existsOnly("afplay"))?.command).toBe("afplay");
  });

  it("uses PowerShell on win32", () => {
    const player = findPlayer("win32", existsOnly("powershell"));
    expect(player?.command).toBe("powershell");
    expect(player?.args.join(" ")).toContain("Start-Process");
  });

  it("returns null when no player exists", () => {
    expect(findPlayer("linux", () => false)).toBeNull();
  });
});

describe("playFile", () => {
  it("resolves when the player exits zero", async () => {
    await expect(playFile("unused.mp3", { command: "true", args: [] })).resolves.toBeUndefined();
  });

  it("reports a non-zero exit as PLAYER_NOT_FOUND", async () => {
    const error = await playFile("unused.mp3", { command: "false", args: [] }).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(TtsError);
    expect((error as TtsError).code).toBe("PLAYER_NOT_FOUND");
    expect((error as TtsError).message).toContain("false");
  });

  it("reports an unknown player command as PLAYER_NOT_FOUND", async () => {
    const error = await playFile("unused.mp3", {
      command: "azure-tts-no-such-player",
      args: [],
    }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TtsError);
    expect((error as TtsError).code).toBe("PLAYER_NOT_FOUND");
  });
});
