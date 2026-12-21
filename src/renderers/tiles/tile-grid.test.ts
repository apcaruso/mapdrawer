import { describe, expect, it } from "vitest";
import {
  getCover,
  getLevel,
  getSeen,
  getSpan,
  getTileBox,
  getTileKey,
  getTiles,
  isPainting,
  isWithin
} from "./tile-grid";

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

describe("getCover", () => {
  const at = (column: number, row: number) => ({ level: 2, column, row }); // 128 units a tile
  const grid = (columns: number, rows: number) =>
    Array.from({ length: columns * rows }, (_, index) => at(index % columns, Math.floor(index / columns)));

  it("is the box of the tiles when all of them are shown", () => {
    expect(getCover(grid(3, 2), () => true)).toEqual({ x0: 0, y0: 0, x1: 384, y1: 256 });
    expect(getCover([at(4, 3)], () => true)).toEqual({ x0: 512, y0: 384, x1: 640, y1: 512 });
  });

  it("is the largest box with every tile in it shown", () => {
    // a row not yet shown under two that are, and a column half shown beside them
    const isShown = ({ column, row }: { column: number; row: number }) => row < 2 && (column < 3 || row === 0);
    expect(getCover(grid(4, 3), isShown)).toEqual({ x0: 0, y0: 0, x1: 384, y1: 256 });
    // once the column is all shown, the box takes it in
    expect(getCover(grid(4, 3), ({ row }) => row < 2)).toEqual({ x0: 0, y0: 0, x1: 512, y1: 256 });
  });

  it("leaves out a cell no tile was made for", () => {
    expect(getCover([at(1, 1), at(2, 1), at(3, 2)], () => true)).toEqual({ x0: 128, y0: 128, x1: 384, y1: 256 });
  });

  it("is nothing while no tile is shown", () => {
    expect(getCover([], () => true)).toBeNull();
    expect(getCover(grid(2, 2), () => false)).toBeNull();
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

describe("getSeen", () => {
  const box = { x0: 0, y0: 0, x1: 512, y1: 512 };
  const area = (boxes: { x0: number; y0: number; x1: number; y1: number }[]) =>
    boxes.reduce((sum, { x0, y0, x1, y1 }) => sum + (x1 - x0) * (y1 - y0), 0);

  it("is the whole box when nothing is over it", () => {
    expect(getSeen(box, [])).toEqual([box]);
    expect(getSeen(box, [{ x0: 600, y0: 0, x1: 700, y1: 100 }])).toEqual([box]);
    expect(getSeen(box, [{ x0: 512, y0: 0, x1: 640, y1: 512 }])).toEqual([box]); // side by side
  });

  it("is four strips around a cover inside the box", () => {
    const seen = getSeen(box, [{ x0: 128, y0: 128, x1: 384, y1: 256 }]);
    expect(seen).toEqual([
      { x0: 0, y0: 0, x1: 512, y1: 128 },
      { x0: 0, y0: 256, x1: 512, y1: 512 },
      { x0: 0, y0: 128, x1: 128, y1: 256 },
      { x0: 384, y0: 128, x1: 512, y1: 256 }
    ]);
  });

  it("keeps the strips that a cover growing to one side does not touch", () => {
    const narrow = getSeen(box, [{ x0: 128, y0: 128, x1: 256, y1: 256 }]);
    const wide = getSeen(box, [{ x0: 128, y0: 128, x1: 384, y1: 256 }]);
    expect(wide.slice(0, 3)).toEqual(narrow.slice(0, 3));
  });

  it("is nothing under a cover all over the box", () => {
    expect(getSeen(box, [{ x0: -512, y0: -512, x1: 1024, y1: 1024 }])).toEqual([]);
  });

  it("takes each cover from what the ones before it left, without overlap", () => {
    const seen = getSeen(box, [
      { x0: 128, y0: 128, x1: 384, y1: 384 },
      { x0: 0, y0: 0, x1: 256, y1: 256 }
    ]);
    // the box, less the first cover, less what the second one adds to it
    expect(area(seen)).toBe(512 * 512 - 256 * 256 - (256 * 256 - 128 * 128));
    for (const [index, a] of seen.entries()) {
      for (const b of seen.slice(index + 1)) {
        expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1).toBe(false);
      }
    }
  });
});
