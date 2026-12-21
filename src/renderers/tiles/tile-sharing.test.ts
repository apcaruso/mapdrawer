import { describe, expect, it } from "vitest";
import type { PaintOp } from "./tile-painter";
import { canFade, fade, getFade, getRuns } from "./tile-sharing";

describe("getRuns", () => {
  const all = () => true;

  it("puts neighbours in one run, in the order they are drawn", () => {
    expect(getRuns(["roads", "trails", "searoutes"], all)).toEqual([["roads", "trails", "searoutes"]]);
  });

  it("ends a run where something else is drawn in between", () => {
    expect(getRuns(["roads", null, "trails", "searoutes"], all)).toEqual([["roads"], ["trails", "searoutes"]]);
    expect(getRuns([null, "roads", null], all)).toEqual([["roads"]]);
  });

  it("leaves alone a group that cannot share, and starts again after it", () => {
    const runs = getRuns(["roads", "trails", "searoutes", "paths"], id => id !== "trails");
    expect(runs).toEqual([["roads"], ["trails"], ["searoutes", "paths"]]);
  });

  it("has no runs without groups", () => {
    expect(getRuns([], all)).toEqual([]);
    expect(getRuns([null, null], all)).toEqual([]);
  });
});

describe("getFade", () => {
  it("is how faint a group is next to the least faint one", () => {
    expect(getFade(0.9, 0.9)).toBe(1);
    expect(getFade(0.7, 1)).toBe(0.7);
    expect(getFade(0.8, 0.9)).toBe(0.8889);
  });

  it("is nothing to go by where no group shows", () => {
    expect(getFade(0, 0)).toBe(1);
  });
});

describe("fade", () => {
  const line: PaintOp = { shape: "roads", stroke: "#000", width: 1, alpha: 0.5 };
  const fill: PaintOp = { shape: "land", fill: "#fff" };

  it("paints fills and lines fainter, on top of their own alpha", () => {
    expect(fade([line, fill], 0.5)).toEqual([
      { ...line, alpha: 0.25 },
      { ...fill, alpha: 0.5 }
    ]);
  });

  it("hands back the same ops when there is nothing to fade", () => {
    const ops = [line, fill];
    expect(fade(ops, 1)).toBe(ops);
  });

  it("tells the ops that cannot be painted fainter", () => {
    expect(canFade([line, fill])).toBe(true);
    expect(canFade([line, { mask: [fill] }])).toBe(false);
    expect(canFade([{ icons: "relief" }])).toBe(false);
    expect(canFade([fill, { shadow: { blur: 1, dx: 0, dy: 0 } }])).toBe(false);
    expect(canFade([fill, { ...line, cut: true }])).toBe(false); // it would cut what the other groups paint
    expect(canFade([{ ...fill, under: true }])).toBe(false); // or go under it
  });
});
