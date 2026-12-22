// Paints one tile of the map on a canvas. The map is a pile of sheets, each a list of fills, lines and icons painted in
// order; no DOM, so a worker runs it
import type { CityOp } from "./city-painter";
import type { CountryOp } from "./countryside";
import type { Frame } from "./local-path";
import { type Box, intersects, pad, shift } from "./path-geometry";
import type { ShadeOp } from "./shade-painter";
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
  clip?: string; // a shape the line shows inside of
  thins?: number; // how fast the line gets thinner as the map is zoomed in: a power of the scale
}

/** A picture laid on the map: once, or over and over */
export interface ImageOp {
  image: string; // its address
  box: Box; // the place of it, or of the first of many
  repeat?: boolean;
  alpha?: number;
}

/** The icons of a list, each the drawing of a symbol at its place */
export interface IconOp {
  icons: string;
  hold?: number; // how much smaller than they are listed, standing where they stand
}

/** Keeps what is painted so far only where the fills of the mask paint */
export interface MaskOp {
  mask: FillOp[];
  name?: string; // of a mask that several sheets have: it is painted once for them all
}

/** Under what is painted so far, its shadow: the drop shadow of an SVG filter, black, blurred and moved */
export interface ShadowOp {
  shadow: { blur: number; dx: number; dy: number }; // the deviation of the blur and the offset, in map units
}

/** What another filter does to what is painted so far */
export interface FilterOp {
  filter: {
    blur?: number; // its deviation, in map units
    css?: string; // filter functions that know no lengths
    matrix?: number[]; // the rows of a colour matrix, on linear colours as SVG has it
  };
}

type DrawOp = FillOp | LineOp | ImageOp | IconOp | ShadeOp | CountryOp | CityOp;
type CastOp = ShadowOp | FilterOp; // paints all that is there over again
export type PaintOp = DrawOp | MaskOp | CastOp;

/** Ops painted together, then laid as one on what the sheets before them have painted */
export interface Sheet {
  ops: PaintOp[];
  opacity?: number;
  blend?: GlobalCompositeOperation;
  from?: number; // the first level that shows anything of it
}

const thin = <T extends PaintOp>(op: T, scale: number): T =>
  "thins" in op && op.thins ? { ...op, width: op.width / Math.max(scale, 1) ** op.thins } : op;

/**
 * The ops with all that has a size of its own, and not one of the map, that much smaller: how wide lines are, how far a
 * shadow falls. Deep in the map they stay as large on screen as they were on the way there
 */
export function shrink(ops: PaintOp[], hold: number, scale = 1): PaintOp[] {
  if (hold === 1) return scale === 1 ? ops : ops.map(op => thin(op, scale));
  const shrinkFill = (op: FillOp): FillOp =>
    op.dx || op.dy ? { ...op, dx: (op.dx ?? 0) * hold, dy: (op.dy ?? 0) * hold } : op;
  return ops.map(given => {
    const op = thin(given, scale);
    if ("mask" in op) return { ...op, mask: op.mask.map(shrinkFill) };
    if ("shadow" in op) {
      const { blur, dx, dy } = op.shadow;
      return { shadow: { blur: blur * hold, dx: dx * hold, dy: dy * hold } };
    }
    if ("filter" in op) return op.filter.blur ? { filter: { ...op.filter, blur: op.filter.blur * hold } } : op;
    if ("country" in op || "city" in op || "image" in op || "relief" in op) return op;
    if ("icons" in op) return { ...op, hold };
    if ("fill" in op) return shrinkFill(op);
    return { ...op, width: op.width * hold, ...(op.dash && { dash: op.dash.map(length => length * hold) }) };
  });
}

const isCut = (op: PaintOp): boolean => "cut" in op && op.cut === true;
const isCast = (op: PaintOp): op is CastOp => "shadow" in op || "filter" in op;

/** whether an op minds nothing of what is painted before it */
const isDirect = (op: PaintOp): op is DrawOp =>
  !("mask" in op) && !isCast(op) && !isCut(op) && !("under" in op && op.under);

const MITER_LIMIT = 4; // of SVG; a canvas starts at 10
const THINNEST = 0.1; // map units: a line that gets thinner is gone below it

/** how far from an outline its line paints: half its width, or the tip of a mitred corner */
export const getLineReach = ({ width, join }: Pick<LineOp, "width" | "join">): number =>
  (width / 2) * (join === "round" || join === "bevel" ? 1 : MITER_LIMIT);

/** how far from what casts them shadows and blurs still show */
export const getCastReach = (ops: PaintOp[]): number =>
  ops.reduce((reach, op) => {
    if ("filter" in op) return reach + 3 * (op.filter.blur ?? 0);
    if (!("shadow" in op)) return reach;
    const { blur, dx, dy } = op.shadow;
    return reach + 3 * blur + Math.max(Math.abs(dx), Math.abs(dy));
  }, 0);

export interface Outline {
  box: Box;
  path: Path2D;
}

export type Canvas2D = Pick<
  OffscreenCanvasRenderingContext2D,
  | "beginPath"
  | "clip"
  | "createPattern"
  | "drawImage"
  | "fill"
  | "fillRect"
  | "fillStyle"
  | "filter"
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
  getImage: (address: string) => ImageBitmap | undefined; // undefined: it could not be loaded
  paintIcons: (canvas: Canvas2D, op: IconOp, box: Box, density: number, frame?: Frame) => boolean; // false: none is there
  paintShade: (canvas: Canvas2D, op: ShadeOp, box: Box, frame: Omit<Frame, "map">) => boolean;
  paintCountry: (canvas: Canvas2D, op: CountryOp, box: Box, frame: Frame) => boolean;
  paintCity: (canvas: Canvas2D, op: CityOp, box: Box, frame: Frame) => boolean;
  createPath: () => Path2D;
  createCanvas: (size: number) => Canvas2D; // a clear square canvas
}

export const TILE_PIXELS = TILE_SIZE + 2 * GUTTER;

export const LOCAL_LEVEL = 6; // from here on a tile is painted in pixels of its own: see local-path
const LARGEST_MARGIN = 256; // pixels painted around a tile for what is cast on it: a wider blur is painted coarser

/** what is painted on: a canvas, the part of the map it shows and how */
interface Board {
  canvas: Canvas2D;
  size: number; // pixels of its side
  x: number; // the place of its corner on the map
  y: number;
  density: number;
  box: Box; // what shows on it
  frame?: Frame; // the canvas is drawn on in pixels and not in map units
}

/** The tile of all the sheets, one laid on the other. Null when nothing shows on it. For hold and scale, see shrink */
export function paintSheets(
  sheets: Sheet[],
  tile: Tile,
  map: MapSize,
  painter: Painter,
  hold = 1,
  scale = 1
): Canvas2D | null {
  const board = createBoard(tile, map, painter);
  const masks: Masks = new Map();
  let isPainted = false;
  for (const { ops, opacity = 1, blend = "source-over", from = 0 } of sheets) {
    if (tile.level < from) continue;
    if (opacity === 1 && blend === "source-over" && ops.every(isDirect)) {
      for (const op of shrink(ops, hold, scale)) if (isDirect(op) && paintOp(board, op, painter)) isPainted = true;
      continue;
    }
    const sheet = paintTile(ops, tile, map, painter, hold, scale, masks);
    if (!sheet) continue;
    const { canvas } = board;
    canvas.setTransform(1, 0, 0, 1, 0, 0);
    canvas.globalCompositeOperation = blend;
    canvas.globalAlpha = opacity;
    canvas.drawImage(sheet.canvas, 0, 0);
    aim(board);
    isPainted = true;
  }
  return isPainted ? board.canvas : null;
}

type Masks = Map<string, Canvas2D | null>; // the named ones of a tile; null where nothing shows through

/** The tile of one sheet */
export function paintTile(
  all: PaintOp[],
  tile: Tile,
  map: MapSize,
  painter: Painter,
  hold = 1,
  scale = 1,
  masks: Masks = new Map()
): Canvas2D | null {
  const ops = shrink(all, hold, scale);
  const newBoard = () => createBoard(tile, map, painter);
  const cast = ops.findLastIndex(isCast) + 1;
  if (!cast) return paintOn(newBoard(), ops, newBoard, painter, masks);

  // what is cast on the tile comes from off it, too: that much more is painted around, and cut off at the end
  const reach = getCastReach(ops) * getDensity(tile.level);
  const coarser = 2 ** Math.max(0, Math.ceil(Math.log2(reach / LARGEST_MARGIN)));
  const margin = Math.ceil(reach / coarser);
  const newWide = () => createBoard(tile, map, painter, margin, coarser);
  const wide = paintOn(newWide(), ops.slice(0, cast), newWide, painter, new Map());
  if (!wide) return null;
  const board = newBoard();
  board.canvas.setTransform(coarser, 0, 0, coarser, -margin * coarser, -margin * coarser);
  board.canvas.drawImage(wide.canvas, 0, 0);
  aim(board);
  return paintOn(board, ops.slice(cast), newBoard, painter, masks, true);
}

/** Paint the ops on a board. Null when nothing shows on it */
function paintOn(
  first: Board,
  ops: PaintOp[],
  newBoard: () => Board,
  painter: Painter,
  masks: Masks,
  isPainted = false
): Canvas2D | null {
  let board = first;
  for (const op of ops) {
    if (!("mask" in op) && !isCast(op)) {
      if (paintOp(board, op, painter) && !isCut(op)) isPainted = true; // a cut leaves less, not more
      continue;
    }
    if (!isPainted) continue;
    if ("mask" in op) {
      const known = op.name ? masks.get(op.name) : undefined;
      const mask = known === undefined ? paintMask(op, newBoard(), painter) : known;
      if (op.name) masks.set(op.name, mask);
      if (!mask) return null;
      const { canvas } = board;
      canvas.globalCompositeOperation = "destination-in";
      canvas.globalAlpha = 1;
      canvas.setTransform(1, 0, 0, 1, 0, 0);
      canvas.drawImage(mask.canvas, 0, 0);
      aim(board);
      continue;
    }
    const layer = newBoard();
    const { canvas, density } = layer;
    canvas.setTransform(1, 0, 0, 1, 0, 0);
    if ("shadow" in op) {
      canvas.shadowColor = "#000";
      canvas.shadowBlur = 2 * op.shadow.blur * density; // a canvas blurs by half of it
      canvas.shadowOffsetX = op.shadow.dx * density;
      canvas.shadowOffsetY = op.shadow.dy * density;
    } else canvas.filter = getFunctions(op, density);
    canvas.drawImage(board.canvas.canvas, 0, 0);
    if ("shadow" in op) canvas.shadowColor = "transparent";
    else {
      canvas.filter = "none";
      if (op.filter.matrix) paintColours(layer, op.filter.matrix);
    }
    aim(layer);
    board = layer;
  }
  return isPainted ? board.canvas : null;
}

const paintMask = ({ mask }: MaskOp, board: Board, painter: Painter): Canvas2D | null =>
  mask.map(part => paintFill(board, part, painter)).some(Boolean) ? board.canvas : null;

const getFunctions = ({ filter: { blur, css } }: FilterOp, density: number): string =>
  [blur && `blur(${blur * density}px)`, css].filter(Boolean).join(" ") || "none";

const LINEAR = Float32Array.from({ length: 256 }, (_, byte) =>
  byte <= 10 ? byte / 255 / 12.92 : ((byte / 255 + 0.055) / 1.055) ** 2.4
);
const toByte = (linear: number): number =>
  255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055);

/** put the colours of a board through a colour matrix, which leaves the alpha as it is */
function paintColours({ canvas, size }: Board, matrix: number[]): void {
  const image = canvas.getImageData(0, 0, size, size);
  const { data } = image;
  for (let at = 0; at < data.length; at += 4) {
    if (!data[at + 3]) continue;
    const [red, green, blue] = [LINEAR[data[at]], LINEAR[data[at + 1]], LINEAR[data[at + 2]]];
    for (let row = 0; row < 3; row++) {
      const [ofRed, ofGreen, ofBlue] = [matrix[row * 5], matrix[row * 5 + 1], matrix[row * 5 + 2]];
      data[at + row] = toByte(ofRed * red + ofGreen * green + ofBlue * blue);
    }
  }
  canvas.putImageData(image, 0, 0);
}

/** false when the op leaves the board as it was */
function paintOp(board: Board, op: DrawOp, painter: Painter): boolean {
  if ("stroke" in op) return paintLine(board, op, painter);
  if ("relief" in op) {
    const { canvas, box } = board;
    canvas.setTransform(1, 0, 0, 1, 0, 0);
    const isPainted = painter.paintShade(canvas, op, box, board);
    aim(board);
    return isPainted;
  }
  if ("country" in op) return board.frame ? painter.paintCountry(board.canvas, op, board.box, board.frame) : false;
  if ("city" in op) return board.frame ? painter.paintCity(board.canvas, op, board.box, board.frame) : false;
  if ("image" in op) return paintImage(board, op, painter);
  if (!("icons" in op)) return paintFill(board, op, painter);
  const { canvas, box, density, frame } = board;
  canvas.globalCompositeOperation = "source-over";
  canvas.globalAlpha = 1;
  return painter.paintIcons(canvas, op, box, density, frame);
}

/** map units to the pixels of the board, unless it is drawn on in pixels */
function aim({ canvas, x, y, density, frame }: Board): void {
  if (frame) canvas.setTransform(1, 0, 0, 1, 0, 0);
  else canvas.setTransform(density, 0, 0, density, -x * density, -y * density);
}

/** A board for a tile, with so many pixels more around it, and all of it that much coarser */
function createBoard(tile: Tile, map: MapSize, painter: Painter, margin = 0, coarser = 1): Board {
  const fine = getDensity(tile.level);
  const density = fine / coarser;
  const size = Math.ceil(TILE_PIXELS / coarser) + 2 * margin;
  const canvas = painter.createCanvas(size);
  const { x0: x, y0: y } = pad(getTileBox(tile), GUTTER / fine + margin / density);
  const isLocal = density >= getDensity(LOCAL_LEVEL);
  const board: Board = { canvas, size, x, y, density, box: pad(getPaintedBox(tile), margin / density) };
  if (isLocal) board.frame = { x, y, density, map };
  aim(board);
  canvas.beginPath();
  canvas.rect(...getRect({ x0: 0, y0: 0, x1: map.width, y1: map.height }, board));
  canvas.clip(); // nothing is painted off the map
  return board;
}

/** a box the way it is given to the canvas */
function getRect({ x0, y0, x1, y1 }: Box, { frame }: Pick<Board, "frame">): [number, number, number, number] {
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

function paintFill(board: Board, op: FillOp, painter: Painter): boolean {
  const { canvas, box, density, frame } = board;
  const { shape, dx = 0, dy = 0 } = op;
  const path = shape === undefined ? null : getArea(shape, shift(box, -dx, -dy), frame, painter);
  if (shape !== undefined && !path) return false;

  canvas.globalCompositeOperation = op.cut ? "destination-out" : op.under ? "destination-over" : "source-over";
  canvas.globalAlpha = op.alpha ?? 1;
  canvas.fillStyle = op.cut ? "#000" : op.fill;
  if (!path) canvas.fillRect(...getRect(box, board));
  else if (dx || dy) {
    const unit = frame ? density : 1;
    canvas.translate(dx * unit, dy * unit);
    canvas.fill(path, op.rule ?? "evenodd");
    canvas.translate(-dx * unit, -dy * unit);
  } else canvas.fill(path, op.rule ?? "evenodd");

  // two fills side by side, smoothed, each cover half of the pixels between them: a quarter of what is under them
  // would show there. A line of the same colour along the outline covers them whole
  const isWhole = shape !== undefined && !op.cut && !dx && !dy && (op.alpha ?? 1) === 1;
  const edge = op.joined && isWhole ? getLine(board, shape, box, [], painter) : null;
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

const getLine = ({ frame }: Board, shape: string, box: Box, dash: number[], painter: Painter): Path2D | null =>
  frame ? painter.getLocalLine(shape, box, frame, dash) : painter.getLine(shape, box, dash.length > 0);

function paintLine(board: Board, op: LineOp, painter: Painter): boolean {
  const { canvas, box, density, frame } = board;
  const dash = op.dash ?? [];
  if (op.thins && op.width < THINNEST) return false;
  const path = getLine(board, op.shape, pad(box, getLineReach(op)), dash, painter);
  const inside = op.clip === undefined ? undefined : getArea(op.clip, box, frame, painter);
  if (!path || inside === null) return false;

  canvas.globalCompositeOperation = op.cut ? "destination-out" : "source-over";
  canvas.globalAlpha = op.alpha ?? 1;
  canvas.strokeStyle = op.cut ? "#000" : op.stroke;
  canvas.lineWidth = op.width * (frame ? density : 1);
  canvas.lineCap = op.cap ?? "butt";
  canvas.lineJoin = op.join ?? "miter";
  canvas.miterLimit = MITER_LIMIT;
  canvas.setLineDash(frame ? [] : dash);
  if (!inside) canvas.stroke(path);
  else {
    canvas.save();
    canvas.clip(inside, "evenodd");
    canvas.stroke(path);
    canvas.restore();
  }
  return true;
}

/** a picture large enough to cover its place, the middle of it in sight, or as large as its place, side by side */
function paintImage(board: Board, { image, box: place, repeat, alpha = 1 }: ImageOp, painter: Painter): boolean {
  const { canvas, box } = board;
  const picture = painter.getImage(image);
  if (!picture || !(repeat || intersects(place, box))) return false;
  canvas.globalCompositeOperation = "source-over";
  canvas.globalAlpha = alpha;
  const [x, y, width, height] = getRect(place, board);
  if (!repeat) {
    const scale = Math.max(width / picture.width, height / picture.height);
    const [across, down] = [width / scale, height / scale];
    const [left, top] = [(picture.width - across) / 2, (picture.height - down) / 2];
    canvas.drawImage(picture, left, top, across, down, x, y, width, height);
    return true;
  }
  const pattern = canvas.createPattern(picture, "repeat");
  if (!pattern) return false;
  pattern.setTransform(new DOMMatrix([width / picture.width, 0, 0, height / picture.height, x, y]));
  canvas.fillStyle = pattern;
  canvas.fillRect(...getRect(box, board));
  return true;
}
