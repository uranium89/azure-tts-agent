import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { TtsError } from "./errors.js";
import type { Player } from "./types.js";

const LINUX_PLAYERS: Player[] = [
  { command: "ffplay", args: ["-nodisp", "-autoexit", "-loglevel", "quiet"] },
  { command: "mpv", args: ["--no-video", "--really-quiet"] },
  { command: "paplay", args: [] },
  { command: "aplay", args: [] },
];

function playerNames(platform: NodeJS.Platform): string {
  if (platform === "linux") {
    return "ffplay, mpv, paplay, aplay";
  }
  if (platform === "darwin") {
    return "afplay";
  }
  if (platform === "win32") {
    return "powershell";
  }
  return "no known player";
}

export function findPlayer(
  platform: NodeJS.Platform,
  exists: (command: string) => boolean,
): Player | null {
  if (platform === "linux") {
    return LINUX_PLAYERS.find((player) => exists(player.command)) ?? null;
  }
  if (platform === "darwin") {
    return exists("afplay") ? { command: "afplay", args: [] } : null;
  }
  if (platform === "win32") {
    return exists("powershell")
      ? {
          command: "powershell",
          args: ["-NoProfile", "-Command", "(New-Object Media.SoundPlayer '{file}').PlaySync()"],
        }
      : null;
  }
  return null;
}

export function commandExists(command: string): boolean {
  const searchPath = process.env.PATH ?? "";
  const extensions = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  return searchPath.split(delimiter).some((directory) => {
    if (!directory) {
      return false;
    }
    return extensions.some((extension) => {
      try {
        accessSync(join(directory, `${command}${extension}`), constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  });
}

function playerArgs(player: Player, file: string): string[] {
  const escaped = file.replaceAll("'", "''");
  if (player.args.some((arg) => arg.includes("{file}"))) {
    return player.args.map((arg) => arg.replaceAll("{file}", escaped));
  }
  return [...player.args, file];
}

export async function playFile(file: string, player?: Player): Promise<void> {
  const chosen = player ?? findPlayer(process.platform, commandExists);
  if (!chosen) {
    throw new TtsError(
      "PLAYER_NOT_FOUND",
      `No audio player found on ${process.platform}. Tried ${playerNames(process.platform)}.`,
    );
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      action();
    };

    const child = spawn(chosen.command, playerArgs(chosen, file), { stdio: "ignore" });
    child.once("error", (error) => {
      finish(() => {
        reject(
          new TtsError(
            "PLAYER_NOT_FOUND",
            `Could not start player "${chosen.command}": ${error.message}`,
          ),
        );
      });
    });
    child.once("exit", (code) => {
      if (code === 0) {
        finish(resolve);
      } else {
        finish(() => {
          reject(
            new TtsError(
              "PLAYER_NOT_FOUND",
              `Player "${chosen.command}" exited with code ${code ?? "unknown"}.`,
            ),
          );
        });
      }
    });
  });
}
