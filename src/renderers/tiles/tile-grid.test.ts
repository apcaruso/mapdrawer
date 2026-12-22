import { describe, expect, it } from "vitest";
import { getLevel, getSpan, getTileBox, getTileKey, getTiles, isPainting, isWithin } from "./tile-grid";

const map = { width: 1920, height: 1080 };

describe("getLevel", () => {
  it("rises one level each time the screen gets twice as fine", () => {
    expect([1, 2, 4, 8, 16].map(scale => getLevel(scale, 1))).toEqual([0, 1, 2, 3, 4]);
    expect(getLevel(1, 2)).toBe(1);
    expect(getLevel(20, 2)).toBe(6);
  });

  it("stretches a level a little before it moves on, and never goes below the base", () => {
    expect(getLevel(1.1, 1)).toBe(0);
    expect(getLevel(1.2, 1)).toBe(1);
    expect(getLevel(0.3, 1)).toBe(0);
    expect(getLevel(1e9, 1)).toBe(14);
    expect(getLevel(Number.NaN, 1)).toBe(0);
  });
});

describe("getTiles", () => {
  it("covers the map with whole tiles, the last ones reaching past its edge", () => {
    const tiles = getTiles({ x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity }, 0, map);
    expect(tiles).toHaveLength(4 * 3);
    expect(getTileBox(tiles.at(-1)!)).toEqual({ x0: 1536, y0: 1024, x1: 2048, y1: 1536 });
  });

  it("gives the tiles a box touches at a level", () => {
    const tiles = getTiles({ x0: 250, y0: 10, x1: 260, y1: 300 }, 1, map); // 256 units a tile
    expect(tiles.map(getTileKey)).toEqual(["1/0/0", "1/1/0", "1/0/1", "1/1/1"]);
    expect(getSpan(1)).toBe(256);
  });

  it("gives none for a box off the map", () => {
    expect(getTiles({ x0: 3000, y0: 0, x1: 3100, y1: 50 }, 2, map)).toEqual([]);
    expect(getTiles({ x0: -50, y0: -50, x1: -10, y1: -10 }, 2, map)).toEqual([]);
  });
});

describe("isPainting", () => {
  it("counts the gutter and the smoothed edge of a tile", () => {
    const tile = { level: 0, column: 1, row: 0 }; // 512..1024
    expect(isPainting(tile, { x0: 505, y0: 5, x1: 509, y1: 9 })).toBe(false);
    expect(isPainting(tile, { x0: 505, y0: 5, x1: 510.5, y1: 9 })).toBe(true);
    expect(isPainting({ level: 3, column: 8, row: 0 }, { x0: 505, y0: 5, x1: 511.7, y1: 9 })).toBe(false);
  });
});

describe("isWithin", () => {
  it("tells a box inside another one, its edges included", () => {
    const outer = { x0: 0, y0: 0, x1: 384, y1: 256 };
    expect(isWithin({ x0: 256, y0: 128, x1: 384, y1: 256 }, outer)).toBe(true);
    expect(isWithin({ x0: 384, y0: 128, x1: 512, y1: 256 }, outer)).toBe(false);
    expect(isWithin({ x0: 256, y0: 128, x1: 385, y1: 256 }, outer)).toBe(false);
  });
});
