import { describe, expect, it } from "vitest";
import { fuzzy } from "./Palette";

describe("fuzzy", () => {
  it("prefers direct substring matches", () => {
    expect(fuzzy("exp", "Export as PDF")).toBeGreaterThan(fuzzy("exp", "Edit side by side"));
  });
  it("matches characters in order", () => {
    expect(fuzzy("epdf", "Export as PDF")).toBeGreaterThan(0);
    expect(fuzzy("zzz", "Export as PDF")).toBe(-1);
  });
});
