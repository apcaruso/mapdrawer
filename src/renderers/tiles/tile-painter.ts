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
  under?: boolean; // painted behind what is there so far
  rule?: CanvasFillRule; // evenodd unless told
  dx?: number;
  dy?: number;
  joined?: boolean; // one of several side by side: painted half a pixel past its outline, see paintFill
}

/** A line drawn along the outlines of a shape, the way SVG strokes them, or cut out of what is painted so far */
export interface LineOp {
  shape: string;
  stroke: string;
  width: number;
  alpha?: number;
  cut?: boolean;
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

/** Under what is painted so far, its shadow: the drop shadow of an SVG filter, black, blurred and moved */
export interface ShadowOp {
  shadow: { blur: number; dx: number; dy: number }; // the deviation of the blur and the offset, in map units
}

export type PaintOp = FillOp | LineOp | IconOp | MaskOp | ShadowOp;

const isCut = (op: PaintOp): boolean => "cut" in op && op.cut === true;

const MITER_LIMIT = 4; // of SVG; a canvas starts at 10

/** how far from an outline its line paints: half its width, or the tip of a mitred corner */
export const getLineReach = ({ width, join }: Pick<LineOp, "width" | "join">): number =>
  (width / 2) * (join === "round" || join === "bevel" ? 1 : MITER_LIMIT);

/** how far from what casts them the shadows of a surface still show */
export const getShadowReach = (ops: PaintOp[]): number =>
  ops.reduce((most, op) => {
    if (!("shadow" in op)) return most;
    const { blur, dx, dy } = op.shadow;
    return Math.max(most, 3 * blur + Math.max(Math.abs(dx), Math.abs(dy)));
  }, 0);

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
  | "shadowBlur"
  | "shadowColor"
  | "shadowOffsetX"
  | "shadowOffsetY"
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
  const density = getDensity(tile.level);
  // a shadow falls on the tile from what lies off it: that much more is painted around, and cut off at the end
  const margin = Math.ceil(getShadowReach(ops) * density);
  const box = pad(getPaintedBox(tile), margin / density);
  let canvas = createLayer(tile, map, painter, margin);
  let painted = false;

  for (const op of ops) {
    if (!("mask" in op) && !("shadow" in op)) {
      if (paintOp(canvas, op, tile, box, painter) && !isCut(op)) painted = true; // a cut leaves less, not more
      continue;
    }
    if (!painted) continue;
    const layer = createLayer(tile, map, painter, margin);
    if ("mask" in op) {
      painted = op.mask.map(part => paintFill(layer, part, box, painter)).some(Boolean);
      canvas.globalCompositeOperation = "destination-in";
      canvas.globalAlpha = 1;
      canvas.setTransform(1, 0, 0, 1, 0, 0);
      canvas.drawImage(layer.canvas, 0, 0);
      aim(canvas, tile, margin);
      continue;
    }
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.shadowColor = "#000";
    layer.shadowBlur = 2 * op.shadow.blur * density; // a canvas blurs by half of it
    layer.shadowOffsetX = op.shadow.dx * density;
    layer.shadowOffsetY = op.shadow.dy * density;
    layer.drawImage(canvas.canvas, 0, 0);
    layer.shadowColor = "transparent";
    aim(layer, tile, margin);
    canvas = layer;
  }
  if (!painted || !margin) return painted ? canvas : null;
  const cut = painter.createCanvas(TILE_PIXELS);
  cut.drawImage(canvas.canvas, -margin, -margin);
  return cut;
}

/** false when the op leaves the tile as it was */
function paintOp(canvas: Canvas2D, op: FillOp | LineOp | IconOp, tile: Tile, box: Box, painter: Painter): boolean {
  if ("stroke" in op) return paintLine(canvas, op, box, painter);
  if (!("icons" in op)) return paintFill(canvas, op, box, painter, 1 / getDensity(tile.level));
  canvas.globalCompositeOperation = "source-over";
  canvas.globalAlpha = 1;
  return painter.paintIcons(canvas, op.icons, box, getDensity(tile.level));
}

/** map units to the pixels of the tile, on a canvas with a margin around it */
function aim(canvas: Canvas2D, tile: Tile, margin: number): void {
  const density = getDensity(tile.level);
  const edge = GUTTER + margin;
  canvas.setTransform(density, 0, 0, density, edge - tile.column * TILE_SIZE, edge - tile.row * TILE_SIZE);
}

function createLayer(tile: Tile, { width, height }: MapSize, painter: Painter, margin: number): Canvas2D {
  const canvas = painter.createCanvas(TILE_PIXELS + 2 * margin);
  aim(canvas, tile, margin);
  canvas.beginPath();
  canvas.rect(0, 0, width, height);
  canvas.clip(); // nothing is painted off the map
  return canvas;
}

function paintFill(canvas: Canvas2D, op: FillOp, box: Box, painter: Painter, pixel = 0): boolean {
  const { shape, dx = 0, dy = 0 } = op;
  let path: Path2D | null = null;
  if (shape !== undefined) {
    // an outline that does not reach the tile fills nothing on it, whichever fill rule
    const reaching = painter.getOutlines(shape).filter(outline => intersects(shift(outline.box, dx, dy), box));
    if (!reaching.length) return false;
    path = painter.createPath();
    for (const outline of reaching) path.addPath(outline.path);
  }

  canvas.globalCompositeOperation = op.cut ? "destination-out" : op.under ? "destination-over" : "source-over";
  canvas.globalAlpha = op.alpha ?? 1;
  canvas.fillStyle = op.cut ? "#000" : op.fill;
  if (!path) canvas.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
  else if (dx || dy) {
    canvas.translate(dx, dy);
    canvas.fill(path, op.rule ?? "evenodd");
    canvas.translate(-dx, -dy);
  } else canvas.fill(path, op.rule ?? "evenodd");

  // two fills side by side, smoothed, each cover half of the pixels between them: a quarter of what is under them
  // would show there. A line of the same colour along the outline covers them whole
  const isWhole = shape !== undefined && !op.cut && !dx && !dy && (op.alpha ?? 1) === 1;
  const edge = op.joined && isWhole ? painter.getLine(shape, box, false) : null;
  if (edge) {
    canvas.strokeStyle = op.fill;
    canvas.lineWidth = pixel;
    canvas.lineCap = "butt";
    canvas.lineJoin = "round";
    canvas.setLineDash([]);
    canvas.stroke(edge);
  }
  return true;
}

function paintLine(canvas: Canvas2D, op: LineOp, box: Box, painter: Painter): boolean {
  const dash = op.dash ?? [];
  const path = painter.getLine(op.shape, pad(box, getLineReach(op)), dash.length > 0);
  if (!path) return false;

  canvas.globalCompositeOperation = op.cut ? "destination-out" : "source-over";
  canvas.globalAlpha = op.alpha ?? 1;
  canvas.strokeStyle = op.cut ? "#000" : op.stroke;
  canvas.lineWidth = op.width;
  canvas.lineCap = op.cap ?? "butt";
  canvas.lineJoin = op.join ?? "miter";
  canvas.miterLimit = MITER_LIMIT;
  canvas.setLineDash(dash);
  canvas.stroke(path);
  return true;
}
