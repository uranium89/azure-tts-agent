import { describe, expect, it } from "vitest";
import { collidingIds, safeId, srtPathFor } from "../../src/paths.js";

describe("safeId", () => {
  it("replaces unsafe filename characters", () => {
    expect(safeId("a/b c")).toBe("a-b-c");
  });

  it("falls back for empty or dot-only ids", () => {
    expect(safeId("")).toBe("item");
    expect(safeId("..")).toBe("item");
  });
});

describe("collidingIds", () => {
  it("reports ids that map to the same filename", () => {
    const groups = collidingIds([{ id: "a/b" }, { id: "a-b" }, { id: "ok" }]);
    expect([...groups.keys()]).toEqual(["a-b"]);
    expect(groups.get("a-b")).toHaveLength(2);
  });

  it("returns no groups for distinct filenames", () => {
    expect(collidingIds([{ id: "a" }, { id: "b" }]).size).toBe(0);
  });
});

describe("srtPathFor", () => {
  it("replaces an extension with .srt", () => {
    expect(srtPathFor("/tmp/out.mp3")).toBe("/tmp/out.srt");
  });

  it("appends .srt when there is no extension", () => {
    expect(srtPathFor("/tmp/out")).toBe("/tmp/out.srt");
  });
});
