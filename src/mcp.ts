import { realpathSync } from "node:fs";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { VERSION } from "./index.js";
import { registerTools, SERVER_INSTRUCTIONS } from "./mcp/tools.js";

export function createServer(): McpServer {
  const server = new McpServer(
    { name: "azure-tts", version: VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );
  registerTools(server);
  return server;
}

const MAX_BODY_BYTES = 1024 * 1024;

class BodyTooLargeError extends Error {}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;

    const fail = (error: unknown): void => {
      if (done) {
        return;
      }
      done = true;
      reject(error);
    };

    req.on("data", (chunk: Buffer) => {
      if (done) {
        return;
      }
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(new BodyTooLargeError("Request body exceeds 1 MB."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (done) {
        return;
      }
      done = true;
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolveBody(undefined);
        return;
      }
      try {
        resolveBody(JSON.parse(text));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", fail);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = (req.url ?? "").split("?")[0];
  if (req.method !== "POST" || path !== "/mcp") {
    res.setHeader("allow", "POST");
    sendJson(res, 405, { error: "Method not allowed. Use POST /mcp." });
    return;
  }

  let body: unknown;
  try {
    body = await readBody(req);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      sendJson(res, 413, { error: error.message });
      return;
    }
    sendJson(res, 400, { error: "Request body must be valid JSON." });
    return;
  }
  if (body === undefined) {
    sendJson(res, 400, { error: "Request body is required." });
    return;
  }

  const server = createServer();
  const transport = new StreamableHTTPServerTransport({});
  res.once("close", () => {
    void transport.close().catch(() => undefined);
    void server.close().catch(() => undefined);
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

async function startHttpServer(options: { host?: string; port?: number }): Promise<void> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 8787;
  const httpServer = createHttpServer((req, res) => {
    void handleHttpRequest(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendJson(res, 500, {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once("error", rejectListen);
    httpServer.listen(port, host, () => resolveListen());
  });

  console.error(`azure-tts MCP server listening on http://${host}:${port}/mcp`);
}

export async function startMcpServer(
  options: { http?: boolean; host?: string; port?: number } = {},
): Promise<void> {
  if (options.http) {
    await startHttpServer(options);
    return;
  }
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    const invoked = realpathSync(entry);
    const self = realpathSync(fileURLToPath(import.meta.url));
    return process.platform === "win32"
      ? invoked.toLowerCase() === self.toLowerCase()
      : invoked === self;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  startMcpServer().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
