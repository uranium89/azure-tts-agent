import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "./helpers.js";

interface Envelope<T> {
  ok: boolean;
  data: T;
  error?: { code: string; message: string };
}

describe("azure-tts CLI", () => {
  it("prints help and lists the main commands", async () => {
    const result = await runCli(["--help"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("say");
    expect(result.stdout).toContain("voices");
    expect(result.stdout).toContain("mcp");
  });

  it("prints the version", async () => {
    const result = await runCli(["--version"]);
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe("0.1.0");
  });

  it("lists the static voices as JSON", async () => {
    const result = await runCli(["voices", "--json"]);
    expect(result.code).toBe(0);
    const envelope = JSON.parse(result.stdout) as Envelope<{
      source: string;
      voices: Array<{ name: string }>;
    }>;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.source).toBe("static");
    const names = envelope.data.voices.map((voice) => voice.name);
    expect(names).toContain("vi-VN-HoaiMyNeural");
    expect(names).toContain("vi-VN-NamMinhNeural");
  });

  it("exits 2 when say has no voice", async () => {
    const result = await runCli(["say", "hello"]);
    expect(result.code).toBe(2);
    expect(`${result.stdout}${result.stderr}`).toContain("--voice");
  });

  it("returns a NO_CREDENTIALS envelope without a key", async () => {
    const result = await runCli(["say", "--voice", "vi-VN-HoaiMyNeural", "xin chào", "--json"]);
    expect(result.code).toBe(1);
    const envelope = JSON.parse(result.stdout) as Envelope<unknown>;
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.code).toBe("NO_CREDENTIALS");
  });

  it("exits 2 when a single voice and a voice pair are combined", async () => {
    const result = await runCli([
      "say",
      "--voice",
      "vi-VN-HoaiMyNeural",
      "--voice-en",
      "en-US-AvaNeural",
      "hi",
    ]);
    expect(result.code).toBe(2);
  });

  it("reports sanitized batch id collisions with a false envelope", async () => {
    const dir = await mkdtemp(join(tmpdir(), "azure-tts-batch-"));
    const manifest = join(dir, "manifest.jsonl");
    await writeFile(
      manifest,
      [
        '{"id":"a/b","text":"hi","voice":"en-US-AvaNeural"}',
        '{"id":"a-b","text":"there","voice":"en-US-AvaNeural"}',
      ].join("\n"),
    );
    try {
      const result = await runCli(["batch", manifest, "--json"]);
      expect(result.code).toBe(1);
      const envelope = JSON.parse(result.stdout) as Envelope<{
        items: Array<{ ok: boolean }>;
      }>;
      expect(envelope.ok).toBe(false);
      expect(envelope.data.items.every((item) => !item.ok)).toBe(true);
      expect(result.stdout).toContain("collide after filename sanitization");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reports doctor status without echoing the key", async () => {
    const secret = "super-secret-key-value";
    const result = await runCli(["doctor", "--json"], { AZURE_SPEECH_KEY: secret });
    expect(result.code).toBe(0);
    const envelope = JSON.parse(result.stdout) as Envelope<{ credentials: boolean }>;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.credentials).toBe(false);
    expect(result.stdout).not.toContain(secret);
    expect(result.stderr).not.toContain(secret);
  });
});
