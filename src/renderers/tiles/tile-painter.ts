// Paints one tile of a surface on a canvas. A surface is a list of fills, lines and icons, painted in order; no DOM,
// so a worker runs it
import type { CityOp } from "./city-painter";
import type { CountryOp } from "./countryside";
import type { Frame } from "./local-path";
import { type Box, intersects, pad, shift } from "./path-geometry";
import { GUTTER, getDensity, getPaintedBox, getTileBox, type MapSize, TILE_SIZE, type Tile } from "./tile-grid";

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
  hold?: number; // how much smaller than they are listed, standing where they stand
}

/** Keeps what is painted so far only where the fills of the mask paint */
export interface MaskOp {
  mask: FillOp[];
}

/** Under what is painted so far, its shadow: the drop shadow of an SVG filter, black, blurred and moved */
export interface ShadowOp {
  shadow: { blur: number; dx: number; dy: number }; // the deviation of the blur and the offset, in map units
}

export type PaintOp = FillOp | LineOp | IconOp | CountryOp | CityOp | MaskOp | ShadowOp;

/**
 * The ops with all that has a size of its own, and not one of the map, that much smaller: how wide lines are, how far a
 * shadow falls. Deep in the map they stay as large on screen as they were on the way there
 */
export function shrink(ops: PaintOp[], hold: number): PaintOp[] {
  if (hold === 1) return ops;
  const shrinkFill = (op: FillOp): FillOp =>
    op.dx || op.dy ? { ...op, dx: (op.dx ?? 0) * hold, dy: (op.dy ?? 0) * hold } : op;
  return ops.map(op => {
    if ("mask" in op) return { mask: op.mask.map(shrinkFill) };
    if ("shadow" in op) {
      const { blur, dx, dy } = op.shadow;
      return { shadow: { blur: blur * hold, dx: dx * hold, dy: dy * hold } };
    }
    if ("country" in op || "city" in op) return op;
    if ("icons" in op) return { ...op, hold };
    if ("fill" in op) return shrinkFill(op);
    return { ...op, width: op.width * hold, ...(op.dash && { dash: op.dash.map(length => length * hold) }) };
  });
}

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
  | "getImageData"
  | "globalAlpha"
  | "globalCompositeOperation"
  | "lineCap"
  | "lineJoin"
  | "lineWidth"
  | "miterLimit"
  | "putImageData"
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
  // both of them in the pixels of the frame, a dashed line with its dashes cut
  getLocalArea: (shape: string, box: Box, frame: Frame) => Path2D | null;
  getLocalLine: (shape: string, box: Box, frame: Frame, dash: number[]) => Path2D | null;
  paintIcons: (canvas: Canvas2D, op: IconOp, box: Box, density: number, frame?: Frame) => boolean; // false: none is there
  paintCountry: (canvas: Canvas2D, op: CountryOp, box: Box, frame: Frame) => boolean;
  paintCity: (canvas: Canvas2D, op: CityOp, box: Box, frame: Frame) => boolean;
  createPath: () => Path2D;
  createCanvas: (size: number) => Canvas2D; // a clear square canvas
}

export const TILE_PIXELS = TILE_SIZE + 2 * GUTTER;

export const LOCAL_LEVEL = 6; // from here on a tile is painted in pixels of its own: see local-path

/** what is painted on: a canvas, the part of the map it shows and how */
interface Sheet {
  canvas: Canvas2D;
  box: Box;
  density: number;
  frame?: Frame; // the canvas is drawn on in pixels and not in map units
}

/** The tile of a surface, or null when nothing of the surface shows on it. For hold, see shrink */
export function paintTile(all: PaintOp[], tile: Tile, map: MapSize, painter: Painter, hold = 1): Canvas2D | null {
  const ops = shrink(all, hold);
  const density = getDensity(tile.level);
  // a shadow falls on the tile from what lies off it: that much more is painted around, and cut off at the end
  const margin = Math.ceil(getShadowReach(ops) * density);
  const box = pad(getPaintedBox(tile), margin / density);
  const newSheet = () => createSheet(tile, map, painter, margin, box);
  let sheet = newSheet();
  let painted = false;

  for (const op of ops) {
    if (!("mask" in op) && !("shadow" in op)) {
      if (paintOp(sheet, op, painter) && !isCut(op)) painted = true; // a cut leaves less, not more
      continue;
    }
    if (!painted) continue;
    const layer = newSheet();
    if ("mask" in op) {
      painted = op.mask.map(part => paintFill(layer, part, painter)).some(Boolean);
      const { canvas } = sheet;
      canvas.globalCompositeOperation = "destination-in";
      canvas.globalAlpha = 1;
      canvas.setTransform(1, 0, 0, 1, 0, 0);
      canvas.drawImage(layer.canvas.canvas, 0, 0);
      aim(sheet, tile, margin);
      continue;
    }
    const { canvas } = layer;
    canvas.setTransform(1, 0, 0, 1, 0, 0);
    canvas.shadowColor = "#000";
    canvas.shadowBlur = 2 * op.shadow.blur * density; // a canvas blurs by half of it
    canvas.shadowOffsetX = op.shadow.dx * density;
    canvas.shadowOffsetY = op.shadow.dy * density;
    canvas.drawImage(sheet.canvas.canvas, 0, 0);
    canvas.shadowColor = "transparent";
    aim(layer, tile, margin);
    sheet = layer;
  }
  if (!painted || !margin) return painted ? sheet.canvas : null;
  const cut = painter.createCanvas(TILE_PIXELS);
  cut.drawImage(sheet.canvas.canvas, -margin, -margin);
  return cut;
}

/**
 * What can be half seen through would be seen twice where a tile lies over its neighbour: there each of them has so
 * much less of it that the two together come to what it was
 */
export function thinEdges(canvas: Pick<Canvas2D, "getImageData" | "putImageData">, size: number): void {
  const wide = 2 * GUTTER;
  const sides = [
    [0, 0, size, wide],
    [0, size - wide, size, wide],
    [0, 0, wide, size],
    [size - wide, 0, wide, size]
  ];
  for (const [x, y, width, height] of sides) {
    const image = canvas.getImageData(x, y, width, height);
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255 * (1 - Math.sqrt(1 - image.data[i] / 255));
    canvas.putImageData(image, x, y);
  }
}

/** false when the op leaves the tile as it was */
function paintOp(sheet: Sheet, op: FillOp | LineOp | IconOp | CountryOp | CityOp, painter: Painter): boolean {
  if ("stroke" in op) return paintLine(sheet, op, painter);
  if ("country" in op) return sheet.frame ? painter.paintCountry(sheet.canvas, op, sheet.box, sheet.frame) : false;
  if ("city" in op) return sheet.frame ? painter.paintCity(sheet.canvas, op, sheet.box, sheet.frame) : false;
  if (!("icons" in op)) return paintFill(sheet, op, painter);
  const { canvas, box, density, frame } = sheet;
  canvas.globalCompositeOperation = "source-over";
  canvas.globalAlpha = 1;
  return painter.paintIcons(canvas, op, box, density, frame);
}

/** map units to the pixels of the tile, on a canvas with a margin around it, unless it is drawn on in pixels */
function aim({ canvas, density, frame }: Sheet, tile: Tile, margin: number): void {
  const edge = GUTTER + margin;
  if (frame) canvas.setTransform(1, 0, 0, 1, 0, 0);
  else canvas.setTransform(density, 0, 0, density, edge - tile.column * TILE_SIZE, edge - tile.row * TILE_SIZE);
}

function createSheet(tile: Tile, map: MapSize, painter: Painter, margin: number, box: Box): Sheet {
  const canvas = painter.createCanvas(TILE_PIXELS + 2 * margin);
  const density = getDensity(tile.level);
  const { x0, y0 } = pad(getTileBox(tile), (GUTTER + margin) / density);
  const sheet = { canvas, box, density, ...(tile.level >= LOCAL_LEVEL && { frame: { x: x0, y: y0, density, map } }) };
  aim(sheet, tile, margin);
  canvas.beginPath();
  canvas.rect(...getRect({ x0: 0, y0: 0, x1: map.width, y1: map.height }, sheet));
  canvas.clip(); // nothing is painted off the map
  return sheet;
}

/** a box the way it is given to the canvas */
function getRect({ x0, y0, x1, y1 }: Box, { frame }: Pick<Sheet, "frame">): [number, number, number, number] {
  const { x, y, density } = frame ?? { x: 0, y: 0, density: 1 };
  return [(x0 - x) * density, (y0 - y) * density, (x1 - x0) * density, (y1 - y0) * density];
}

function getArea(shape: string, box: Box, frame: Frame | undefined, painter: Painter): Path2D | null {
  if (frame) return painter.getLocalArea(shape, box, frame);
  // an outline that does not reach the tile fills nothing on it, whichever fill rule
  const reaching = painter.getOutlines(shape).filter(outline => intersects(outline.box, box));
  if (!reaching.length) return null;
  const path = painter.createPath();
  for (const outline of reaching) path.addPath(outline.path);
  return path;
}

function paintFill(sheet: Sheet, op: FillOp, painter: Painter): boolean {
  const { canvas, box, density, frame } = sheet;
  const { shape, dx = 0, dy = 0 } = op;
  const path = shape === undefined ? null : getArea(shape, shift(box, -dx, -dy), frame, painter);
  if (shape !== undefined && !path) return false;

  canvas.globalCompositeOperation = op.cut ? "destination-out" : op.under ? "destination-over" : "source-over";
  canvas.globalAlpha = op.alpha ?? 1;
  canvas.fillStyle = op.cut ? "#000" : op.fill;
  if (!path) canvas.fillRect(...getRect(box, sheet));
  else if (dx || dy) {
    const unit = frame ? density : 1;
    canvas.translate(dx * unit, dy * unit);
    canvas.fill(path, op.rule ?? "evenodd");
    canvas.translate(-dx * unit, -dy * unit);
  } else canvas.fill(path, op.rule ?? "evenodd");

  // two fills side by side, smoothed, each cover half of the pixels between them: a quarter of what is under them
  // would show there. A line of the same colour along the outline covers them whole
  const isWhole = shape !== undefined && !op.cut && !dx && !dy && (op.alpha ?? 1) === 1;
  const edge = op.joined && isWhole ? getLine(sheet, shape, box, [], painter) : null;
  if (edge) {
    canvas.strokeStyle = op.fill;
    canvas.lineWidth = frame ? 1 : 1 / density;
    canvas.lineCap = "butt";
    canvas.lineJoin = "round";
    canvas.setLineDash([]);
    canvas.stroke(edge);
  }
  return true;
}

const getLine = ({ frame }: Sheet, shape: string, box: Box, dash: number[], painter: Painter): Path2D | null =>
  frame ? painter.getLocalLine(shape, box, frame, dash) : painter.getLine(shape, box, dash.length > 0);

function paintLine(sheet: Sheet, op: LineOp, painter: Painter): boolean {
  const { canvas, box, density, frame } = sheet;
  const dash = op.dash ?? [];
  const path = getLine(sheet, op.shape, pad(box, getLineReach(op)), dash, painter);
  if (!path) return false;

  canvas.globalCompositeOperation = op.cut ? "destination-out" : "source-over";
  canvas.globalAlpha = op.alpha ?? 1;
  canvas.strokeStyle = op.cut ? "#000" : op.stroke;
  canvas.lineWidth = op.width * (frame ? density : 1);
  canvas.lineCap = op.cap ?? "butt";
  canvas.lineJoin = op.join ?? "miter";
  canvas.miterLimit = MITER_LIMIT;
  canvas.setLineDash(frame ? [] : dash);
  canvas.stroke(path);
  return true;
}
