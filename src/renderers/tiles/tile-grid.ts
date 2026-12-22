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

export const isWithin = (box: Box, outer: Box): boolean =>
  box.x0 >= outer.x0 && box.y0 >= outer.y0 && box.x1 <= outer.x1 && box.y1 <= outer.y1;
