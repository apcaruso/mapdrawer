// Paints one tile of a surface on a canvas. A surface is a list of fills, painted in order; no DOM, so a worker runs it
import { type Box, intersects, shift } from "./path-geometry";
import { GUTTER, getDensity, getPaintedBox, type MapSize, TILE_SIZE, type Tile } from "./tile-grid";

/** A shape, or the whole map without one, filled with a colour or cut out of what is painted so far */
export interface FillOp {
  shape?: string;
  fill: string;
  alpha?: number;
  cut?: boolean;
  dx?: number;
  dy?: number;
}

/** Keeps what is painted so far only where the fills of the mask paint */
export interface MaskOp {
  mask: FillOp[];
}

export type PaintOp = FillOp | MaskOp;

export interface Outline {
  box: Box;
  path: Path2D;
}

export type Canvas2D = Pick<
  OffscreenCanvasRenderingContext2D,
  | "beginPath"
  | "clip"
  | "drawImage"
  | "fill"
  | "fillRect"
  | "fillStyle"
  | "globalAlpha"
  | "globalCompositeOperation"
  | "rect"
  | "setTransform"
  | "translate"
> & { canvas: CanvasImageSource };

export interface Painter {
  getOutlines: (shape: string) => Outline[]; // the outlines of a shape, each with its box
  createPath: () => Path2D;
  createCanvas: (size: number) => Canvas2D; // a clear square canvas
}

export const TILE_PIXELS = TILE_SIZE + 2 * GUTTER;

/** The tile of a surface, or null when nothing of the surface shows on it */
export function paintTile(ops: PaintOp[], tile: Tile, map: MapSize, painter: Painter): Canvas2D | null {
  const box = getPaintedBox(tile);
  const canvas = createLayer(tile, map, painter);
  let painted = false;

  for (const op of ops) {
    if (!("mask" in op)) {
      if (paintFill(canvas, op, box, painter)) painted = true;
      continue;
    }
    if (!painted) continue;
    const mask = createLayer(tile, map, painter);
    painted = op.mask.map(part => paintFill(mask, part, box, painter)).some(Boolean);
    canvas.globalCompositeOperation = "destination-in";
    canvas.globalAlpha = 1;
    canvas.setTransform(1, 0, 0, 1, 0, 0);
    canvas.drawImage(mask.canvas, 0, 0);
    aim(canvas, tile);
  }
  return painted ? canvas : null;
}

/** map units to the pixels of the tile */
function aim(canvas: Canvas2D, tile: Tile): void {
  const density = getDensity(tile.level);
  canvas.setTransform(density, 0, 0, density, GUTTER - tile.column * TILE_SIZE, GUTTER - tile.row * TILE_SIZE);
}

function createLayer(tile: Tile, { width, height }: MapSize, painter: Painter): Canvas2D {
  const canvas = painter.createCanvas(TILE_PIXELS);
  aim(canvas, tile);
  canvas.beginPath();
  canvas.rect(0, 0, width, height);
  canvas.clip(); // nothing is painted off the map
  return canvas;
}

/** false when the fill leaves the tile as it was */
function paintFill(canvas: Canvas2D, op: FillOp, box: Box, painter: Painter): boolean {
  const { shape, dx = 0, dy = 0 } = op;
  let path: Path2D | null = null;
  if (shape !== undefined) {
    // an outline that does not reach the tile fills nothing on it, whichever fill rule
    const reaching = painter.getOutlines(shape).filter(outline => intersects(shift(outline.box, dx, dy), box));
    if (!reaching.length) return false;
    path = painter.createPath();
    for (const outline of reaching) path.addPath(outline.path);
  }

  canvas.globalCompositeOperation = op.cut ? "destination-out" : "source-over";
  canvas.globalAlpha = op.alpha ?? 1;
  canvas.fillStyle = op.cut ? "#000" : op.fill;
  if (!path) canvas.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
  else if (dx || dy) {
    canvas.translate(dx, dy);
    canvas.fill(path, "evenodd");
    canvas.translate(-dx, -dy);
  } else canvas.fill(path, "evenodd");
  return true;
}
