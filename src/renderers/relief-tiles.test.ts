import { describe, expect, it } from "vitest";
import type { ReliefIcon } from "@/generators/relief-generator";
import { getReliefTiles } from "./relief-tiles";

/** icons over a wide map, sorted by bottom edge as the generator leaves them */
function scatter(count: number, seed = 7): ReliefIcon[] {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const icons = Array.from({ length: count }, () => ({
    icon: `relief-${Math.floor(random() * 4)}`,
    x: Math.round(random() * 14000) / 10,
    y: Math.round(random() * 9000) / 10,
    s: 4 + Math.round(random() * 240) / 10
  }));
  return icons.sort((a, b) => a.y + a.s - (b.y + b.s));
}

const overlap = (a: ReliefIcon, b: ReliefIcon) =>
  a.x < b.x + b.s && b.x < a.x + a.s && a.y < b.y + b.s && b.y < a.y + a.s;

/** every pair of overlapping icons must be painted in the order the icons came in */
function expectSamePaintOrder(icons: ReliefIcon[]): void {
  const painted = getReliefTiles(icons).flatMap(tile => tile.icons);
  expect(painted).toHaveLength(icons.length);
  const position = new Map(painted.map((icon, index) => [icon, index]));
  for (let i = 0; i < icons.length; i++) {
    for (let j = i + 1; j < icons.length; j++) {
      if (overlap(icons[i], icons[j])) expect(position.get(icons[i])!).toBeLessThan(position.get(icons[j])!);
    }
  }
}

describe("getReliefTiles", () => {
  it("paints overlapping icons in their own order", () => {
    expectSamePaintOrder(scatter(1500));
  });

  it("keeps the order of icons put in front or behind by hand", () => {
    const icons = scatter(600);
    icons.push(icons.splice(40, 1)[0]); // brought to front
    icons.unshift(icons.splice(500, 1)[0]); // sent to back
    expectSamePaintOrder(icons);
  });

  it("holds every icon whole in the box of its tile, on whole map units", () => {
    for (const tile of getReliefTiles(scatter(800))) {
      for (const value of [tile.x, tile.y, tile.width, tile.height]) expect(Number.isInteger(value)).toBe(true);
      for (const { x, y, s } of tile.icons) {
        expect(x).toBeGreaterThanOrEqual(tile.x);
        expect(y).toBeGreaterThanOrEqual(tile.y);
        expect(x + s).toBeLessThanOrEqual(tile.x + tile.width);
        expect(y + s).toBeLessThanOrEqual(tile.y + tile.height);
      }
    }
  });

  it("rebuilds only the tiles near an edit", () => {
    const icons = scatter(1500);
    const sign = (list: ReliefIcon[]) => new Set(getReliefTiles(list).map(tile => JSON.stringify(tile)));
    const before = sign(icons);

    const edited = icons.filter(({ x, y }) => !(x > 600 && x < 640 && y > 400 && y < 440));
    expect(edited.length).toBeLessThan(icons.length);
    const after = sign(edited);

    const rebuilt = [...after].filter(tile => !before.has(tile));
    expect(rebuilt.length).toBeLessThan(after.size / 10);
  });

  it("has nothing to show for no icons", () => {
    expect(getReliefTiles([])).toEqual([]);
  });
});
