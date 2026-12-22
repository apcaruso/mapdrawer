import { describe, expect, it } from "vitest";
import { buildReliefField, getReliefChange, isReliefField, type Land, MARGIN, type ReliefField } from "./relief-field";

const SIZE = 400;
const SPACING = 10;

/** cells in rows, as high as told by their place */
function makeLand(getHeight: (x: number, y: number) => number, rivers: number[][] = []): Land {
  const cells: number[] = [];
  for (let y = SPACING / 2; y < SIZE; y += SPACING)
    for (let x = SPACING / 2; x < SIZE; x += SPACING) cells.push(x, y, getHeight(x, y));
  return {
    width: SIZE,
    height: SIZE,
    cells: Float64Array.from(cells),
    rivers: rivers.map(river => Float64Array.from(river)),
    seed: 7
  };
}

const isIsland = (x: number, y: number): boolean => Math.hypot(x - 200, y - 200) < 150;
const island = (x: number, y: number): number => (isIsland(x, y) ? 60 : 10);
const read = ({ heights, columns, step }: ReliefField, x: number, y: number): number =>
  heights[(Math.round(y / step) + MARGIN) * columns + Math.round(x / step) + MARGIN];

describe("the lie of the land", () => {
  const river = [200, 200, 260, 200, 380, 200];
  const plain = buildReliefField(makeLand(island));
  const drained = buildReliefField(makeLand(island, [river]));

  it("is a lattice over the map and a margin around it", () => {
    expect(isReliefField(plain)).toBe(true);
    expect(isReliefField("M0,0")).toBe(false);
    expect((plain.columns - 1 - 2 * MARGIN) * plain.step).toBeGreaterThanOrEqual(SIZE);
    expect(plain.heights).toHaveLength(plain.columns * plain.rows);
  });

  it("is flat at sea and rugged on high land", () => {
    const at = (x: number, y: number) =>
      plain.rough[(Math.round(y / plain.step) + MARGIN) * plain.columns + Math.round(x / plain.step) + MARGIN];
    expect(at(10, 10)).toBe(0);
    expect(at(200, 200)).toBeGreaterThan(150);
    expect(read(plain, 10, 10)).toBeCloseTo(0, 5);
    expect(read(plain, 200, 200)).toBeGreaterThan(0);
  });

  it("has the valleys where the rivers of the map run", () => {
    let lower = 0;
    for (let x = 230; x < 320; x += 5) {
      const banks = (read(drained, x, 185) + read(drained, x, 215)) / 2;
      if (read(drained, x, 200) < banks) lower++;
    }
    expect(lower).toBeGreaterThan(16); // of 18
  });

  it("is the same for the same land", () => {
    expect(getReliefChange(plain, buildReliefField(makeLand(island)))).toBeNull();
  });

  it("tells where it changed, and that another map is another one", () => {
    const raised = (x: number, y: number) => (Math.hypot(x - 120, y - 200) < 30 ? 90 : island(x, y));
    const change = getReliefChange(plain, buildReliefField(makeLand(raised)))!;
    expect(change.x0).toBeLessThan(120);
    expect(change.x1).toBeGreaterThan(120);
    expect(getReliefChange(plain, { ...plain, seed: 8 })).toBeUndefined();
  });

  it("makes do with a map with no land, or with no cells", () => {
    expect(buildReliefField(makeLand(() => 0)).heights.every(height => height === 0)).toBe(true);
    const empty = buildReliefField({ ...makeLand(island), cells: new Float64Array() });
    expect(empty.heights.every(Number.isFinite)).toBe(true);
  });
});
