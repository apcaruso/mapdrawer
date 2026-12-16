// Paints one tile of a surface on a canvas. A surface is a list of fills, lines and icons, painted in order; no DOM,
// so a worker runs it
import { type Box, intersects, pad, shift } from "./path-geometry";
import { GUTTER, getDensity, getPaintedBox, type MapSize, TILE_SIZE, type Tile } from "./tile-grid";

/** A shape, or the whole map without one, filled with a colour or cut out of what is painted so far */
export interface FillOp {
  shape?: string;
  fill: string;
  alpha?: number;
  cut?: boolean;
  rule?: CanvasFillRule; // evenodd unless told
  dx?: number;
  dy?: number;
}

/** A line drawn along the outlines of a shape, the way SVG strokes them */
export interface LineOp {
  shape: string;
  stroke: string;
  width: number;
  alpha?: number;
  dash?: number[];
  cap?: CanvasLineCap;
  join?: CanvasLineJoin;
}

/** The icons of a list, each the drawing of a symbol at its place */
export interface IconOp {
  icons: string;
}

/** Keeps what is painted so far only where the fills of the mask paint */
export interface MaskOp {
  mask: FillOp[];
}

export type PaintOp = FillOp | LineOp | IconOp | MaskOp;

const MITER_LIMIT = 4; // of SVG; a canvas starts at 10

/** how far from an outline its line paints: half its width, or the tip of a mitred corner */
export const getLineReach = ({ width, join }: Pick<LineOp, "width" | "join">): number =>
  (width / 2) * (join === "round" || join === "bevel" ? 1 : MITER_LIMIT);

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
  | "lineCap"
  | "lineJoin"
  | "lineWidth"
  | "miterLimit"
  | "rect"
  | "restore"
  | "save"
  | "setLineDash"
  | "setTransform"
  | "stroke"
  | "strokeStyle"
  | "transform"
  | "translate"
> & { canvas: CanvasImageSource };

export interface Painter {
  getOutlines: (shape: string) => Outline[]; // the outlines of a shape, each with its box
  getLine: (shape: string, box: Box, isDashed: boolean) => Path2D | null; // what a line along them shows of itself there
  paintIcons: (canvas: Canvas2D, icons: string, box: Box, density: number) => boolean; // false: none is in the box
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
      if (paintOp(canvas, op, tile, box, painter)) painted = true;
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

/** false when the op leaves the tile as it was */
function paintOp(canvas: Canvas2D, op: FillOp | LineOp | IconOp, tile: Tile, box: Box, painter: Painter): boolean {
  if ("stroke" in op) return paintLine(canvas, op, box, painter);
  if (!("icons" in op)) return paintFill(canvas, op, box, painter);
  canvas.globalCompositeOperation = "source-over";
  canvas.globalAlpha = 1;
  return painter.paintIcons(canvas, op.icons, box, getDensity(tile.level));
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
    canvas.fill(path, op.rule ?? "evenodd");
    canvas.translate(-dx, -dy);
  } else canvas.fill(path, op.rule ?? "evenodd");
  return true;
}

function paintLine(canvas: Canvas2D, op: LineOp, box: Box, painter: Painter): boolean {
  const dash = op.dash ?? [];
  const path = painter.getLine(op.shape, pad(box, getLineReach(op)), dash.length > 0);
  if (!path) return false;

  canvas.globalCompositeOperation = "source-over";
  canvas.globalAlpha = op.alpha ?? 1;
  canvas.strokeStyle = op.stroke;
  canvas.lineWidth = op.width;
  canvas.lineCap = op.cap ?? "butt";
  canvas.lineJoin = op.join ?? "miter";
  canvas.miterLimit = MITER_LIMIT;
  canvas.setLineDash(dash);
  canvas.stroke(path);
  return true;
}
