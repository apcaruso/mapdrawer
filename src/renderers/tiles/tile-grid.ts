// The grid the map is cut into at each zoom level: a tile is a square image, twice as fine at each level up
import { type Box, intersects, pad } from "./path-geometry";

export const TILE_SIZE = 512; // pixels of a tile side
export const GUTTER = 1; // pixels a tile is painted past each side: neighbours overlap, so no seam shows between them
const STRETCH = 1.15; // how far a tile may be enlarged on screen before the next level takes over
const MAX_LEVEL = 14;

export interface Tile {
  level: number;
  column: number;
  row: number;
}

export interface MapSize {
  width: number;
  height: number;
}

/** the level whose tiles are about as fine as the screen at this zoom */
export function getLevel(scale: number, pixelRatio: number): number {
  const level = Math.ceil(Math.log2((scale * pixelRatio) / STRETCH));
  return Math.max(0, Math.min(MAX_LEVEL, level || 0));
}

/** pixels of a tile per map unit */
export const getDensity = (level: number): number => 2 ** level;

/** map units a tile side covers */
export const getSpan = (level: number): number => TILE_SIZE / getDensity(level);

export const getTileKey = ({ level, column, row }: Tile): string => `${level}/${column}/${row}`;

/** the part of the map a tile shows, the gutter aside */
export function getTileBox({ level, column, row }: Tile): Box {
  const span = getSpan(level);
  return { x0: column * span, y0: row * span, x1: (column + 1) * span, y1: (row + 1) * span };
}

/** what a tile paints: its box, the gutter, and the pixel an edge is smoothed over */
export const getPaintedBox = (tile: Tile): Box => pad(getTileBox(tile), (GUTTER + 1) / getDensity(tile.level));

/** the tiles of a level that show part of the box, on the map only */
export function getTiles(box: Box, level: number, { width, height }: MapSize): Tile[] {
  const span = getSpan(level);
  const tiles: Tile[] = [];
  const first = (from: number) => Math.max(0, Math.floor(from / span));
  const last = (to: number, size: number) => Math.min(Math.ceil(size / span), Math.floor(to / span) + 1);
  for (let row = first(box.y0); row < last(box.y1, height); row++) {
    for (let column = first(box.x0); column < last(box.x1, width); column++) tiles.push({ level, column, row });
  }
  return tiles;
}

/** whether a change inside the box shows on the tile */
export const isPainting = (tile: Tile, box: Box): boolean => intersects(getPaintedBox(tile), box);

/**
 * Where a level hides the ones under it: the largest box of its tiles that are all shown. One box, as each part of a
 * tile shown around it is an element of its own, and a browser draws the whole view again once too many change at once
 */
export function getCover<T extends Tile>(tiles: T[], isShown: (tile: T) => boolean): Box | null {
  const shown = tiles.filter(isShown);
  if (!shown.length) return null;
  const { level } = shown[0];
  const keys = new Set(shown.map(getTileKey));
  const [columns, rows] = [shown.map(tile => tile.column), shown.map(tile => tile.row)];
  const [left, top] = [Math.min(...columns), Math.min(...rows)];
  const [width, height] = [Math.max(...columns) - left + 1, Math.max(...rows) - top + 1];

  let best = { area: 0, column: 0, row: 0, width: 0, height: 0 };
  const runs = new Array<number>(width).fill(0); // the shown tiles in a row above each cell, the cell included
  for (let row = top; row < top + height; row++) {
    for (let index = 0; index < width; index++) {
      runs[index] = keys.has(getTileKey({ level, column: left + index, row })) ? runs[index] + 1 : 0;
    }
    for (let from = 0; from < width; from++) {
      let tall = Infinity;
      for (let to = from; to < width && runs[to]; to++) {
        tall = Math.min(tall, runs[to]);
        const area = tall * (to - from + 1);
        if (area > best.area)
          best = { area, column: left + from, row: row - tall + 1, width: to - from + 1, height: tall };
      }
    }
  }
  const span = getSpan(level);
  const [x0, y0] = [best.column * span, best.row * span];
  return { x0, y0, x1: x0 + best.width * span, y1: y0 + best.height * span };
}

export const isWithin = (box: Box, outer: Box): boolean =>
  box.x0 >= outer.x0 && box.y0 >= outer.y0 && box.x1 <= outer.x1 && box.y1 <= outer.y1;

/** a box less another one: what is left above, below and on either side of it */
function getRest(box: Box, taken: Box): Box[] {
  const inner = {
    x0: Math.max(box.x0, taken.x0),
    y0: Math.max(box.y0, taken.y0),
    x1: Math.min(box.x1, taken.x1),
    y1: Math.min(box.y1, taken.y1)
  };
  if (inner.x1 <= inner.x0 || inner.y1 <= inner.y0) return [box];
  const { x0, y0, x1, y1 } = box;
  const sides = [
    { x0, y0, x1, y1: inner.y0 },
    { x0, y0: inner.y1, x1, y1 },
    { x0, y0: inner.y0, x1: inner.x0, y1: inner.y1 },
    { x0: inner.x1, y0: inner.y0, x1, y1: inner.y1 }
  ];
  return sides.filter(side => side.x1 > side.x0 && side.y1 > side.y0);
}

/** the parts of a box the levels above it leave in sight, all around the cover of each */
export function getSeen(box: Box, covers: Box[]): Box[] {
  let seen = [box];
  for (const cover of covers) seen = seen.flatMap(part => getRest(part, cover));
  return seen;
}
