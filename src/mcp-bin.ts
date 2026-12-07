import { startMcpServer } from "./mcp.js";

startMcpServer().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
