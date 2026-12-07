import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm", "cjs"],
    dts: true,
    platform: "node",
    target: "node22",
    sourcemap: true,
    clean: false,
    splitting: false,
  },
  {
    entry: { cli: "src/cli.ts", mcp: "src/mcp.ts", "mcp-bin": "src/mcp-bin.ts" },
    format: ["esm"],
    dts: true,
    banner: { js: "#!/usr/bin/env node" },
    platform: "node",
    target: "node22",
    sourcemap: true,
    clean: false,
    splitting: false,
  },
]);
