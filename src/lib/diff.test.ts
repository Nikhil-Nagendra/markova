import { describe, expect, it } from "vitest";
import { diffLines, withContext } from "./diff";

describe("diffLines", () => {
  it("marks added and removed lines", () => {
    const d = diffLines("a\nb\nc", "a\nB\nc\nd")!;
    expect(d.filter((l) => l.kind === "del").map((l) => l.text)).toEqual(["b"]);
    expect(d.filter((l) => l.kind === "add").map((l) => l.text)).toEqual(["B", "d"]);
  });
  it("returns only same lines when nothing changed", () => {
    expect(diffLines("x\ny", "x\ny")!.every((l) => l.kind === "same")).toBe(true);
  });
  it("collapses unchanged stretches", () => {
    const old = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const v = withContext(diffLines(old, old.replace("line 15", "changed"))!);
    expect(v.some((x) => x.kind === "gap")).toBe(true);
    expect(v.length).toBeLessThan(15);
  });
});
