import { spawn } from "node:child_process";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

function childEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  env.AZURE_SPEECH_KEY = "";
  env.AZURE_SPEECH_REGION = "";
  env.AZURE_SPEECH_ENDPOINT = "";
  env.AZURE_TTS_OUTPUT_DIR = "";
  env.AZURE_TTS_FORMAT = "";
  return env;
}

async function withClient(fn: (client: Client) => Promise<void>): Promise<void> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(root, "dist", "mcp-bin.js")],
    env: childEnv(),
    stderr: "pipe",
  });
  const client = new Client({ name: "azure-tts-test", version: "0.0.0" });
  await client.connect(transport);
  try {
    await fn(client);
  } finally {
    await client.close();
  }
}

async function withSymlinkedBin(fn: (client: Client) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "azure-tts-bin-"));
  const link = join(dir, "azure-tts-mcp");
  await symlink(join(root, "dist", "mcp-bin.js"), link);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [link],
    env: childEnv(),
    stderr: "pipe",
  });
  const client = new Client({ name: "azure-tts-test", version: "0.0.0" });
  try {
    await client.connect(transport);
    await fn(client);
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  }
}

type ToolCallResult = Awaited<ReturnType<Client["callTool"]>>;

function textOf(result: ToolCallResult): string {
  if (!("content" in result) || !Array.isArray(result.content)) {
    throw new Error("tool result has no content");
  }
  const block = result.content.find((item) => item.type === "text");
  if (block?.type !== "text") {
    throw new Error("tool result has no text block");
  }
  return block.text;
}

function countInitializeResponses(command: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: childEnv(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let settled = false;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      child.kill();
      const count = stdout.split(/\r?\n/).filter((line) => line.includes('"id":1')).length;
      resolve(count);
    };
    const timer = setTimeout(finish, 1500);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", () => undefined);
    child.once("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", finish);
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "azure-tts-test", version: "0.0.0" },
        },
      })}\n`,
    );
    child.stdin.end();
  });
}

describe("azure-tts MCP server", () => {
  it("initializes with the azure-tts name", async () => {
    await withClient(async (client) => {
      expect(client.getServerVersion()?.name).toBe("azure-tts");
    });
  });

  it("lists exactly six tools", async () => {
    await withClient(async (client) => {
      const result = await client.listTools();
      expect(result.tools.map((tool) => tool.name).sort()).toEqual([
        "tts_batch",
        "tts_doctor",
        "tts_list_voices",
        "tts_speak",
        "tts_synthesize",
        "tts_synthesize_ssml",
      ]);
    });
  });

  it("lists the static voices offline", async () => {
    await withClient(async (client) => {
      const result = await client.callTool({ name: "tts_list_voices", arguments: {} });
      const data = JSON.parse(textOf(result)) as {
        source: string;
        voices: Array<{ name: string }>;
      };
      expect(data.source).toBe("static");
      const names = data.voices.map((voice) => voice.name);
      expect(names).toContain("vi-VN-HoaiMyNeural");
      expect(names).toContain("vi-VN-NamMinhNeural");
    });
  });

  it("returns NO_CREDENTIALS from tts_speak", async () => {
    await withClient(async (client) => {
      const result = await client.callTool({
        name: "tts_speak",
        arguments: { text: "xin chào", voice: "vi-VN-HoaiMyNeural" },
      });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("NO_CREDENTIALS");
    });
  });

  it("returns NO_CREDENTIALS when live voice listing is forced", async () => {
    await withClient(async (client) => {
      const result = await client.callTool({
        name: "tts_list_voices",
        arguments: { live: true },
      });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("NO_CREDENTIALS");
    });
  });

  it("rejects batch ids that collide after sanitization", async () => {
    await withClient(async (client) => {
      const result = await client.callTool({
        name: "tts_batch",
        arguments: {
          items: [
            { id: "a/b", text: "hi", voice: "en-US-AvaNeural" },
            { id: "a-b", text: "there", voice: "en-US-AvaNeural" },
          ],
        },
      });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("collide after filename sanitization");
    });
  });

  it("starts when invoked through a symlinked bin", async () => {
    await withSymlinkedBin(async (client) => {
      expect(client.getServerVersion()?.name).toBe("azure-tts");
    });
  });

  it("answers once when started through the CLI mcp command", async () => {
    const responses = await countInitializeResponses(process.execPath, [
      join(root, "dist", "cli.js"),
      "mcp",
    ]);
    expect(responses).toBe(1);
  });

  it("reports doctor status offline", async () => {
    await withClient(async (client) => {
      const result = await client.callTool({ name: "tts_doctor", arguments: {} });
      const data = JSON.parse(textOf(result)) as { credentials: boolean };
      expect(data.credentials).toBe(false);
    });
  });
});
