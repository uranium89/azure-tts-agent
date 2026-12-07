import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/index.js";

describe("scaffold", () => {
  it("exports the package version", () => {
    expect(VERSION).toBe("0.1.0");
  });

  it("maps the azure-tts bin to the built CLI", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      bin: Record<string, string>;
    };
    expect(pkg.bin["azure-tts"]?.endsWith("dist/cli.js")).toBe(true);
  });
});
