// A worker of the tile engine: it keeps the shapes and surfaces it is sent and paints the tiles it is asked for
import { type City, type CityOp, isCity, paintCity as paintPlan } from "./city-painter";
import { type CountryOp, type Countryside, isCountryside, paintCountryside } from "./countryside";
import { type IconList, isIconList } from "./icon-list";
import { createIconPainter } from "./icon-painter";
import { type Frame, getStarts, traceArea, traceDashes, traceLine, type Walk } from "./local-path";
import {
  BEND_REACH,
  getCoastWalk,
  getCourseTrack,
  getPath,
  isNaturalShape,
  type NaturalShape,
  traceRiver
} from "./natural-shape";
import { type Box, getLineIn, getRings, getTrack, intersects, pad, type Ring, type Track } from "./path-geometry";
import type { Drawing } from "./symbol-drawing";
import type { MapSize, Tile } from "./tile-grid";
import {
  type Canvas2D,
  type IconOp,
  type Outline,
  type PaintOp,
  paintTile,
  TILE_PIXELS,
  thinEdges
} from "./tile-painter";
import { FARTHEST } from "./waterfront";

/** what an op names: an outline as path data, one with more to it up close, icons at their places, or the land itself */
export type Shape = string | NaturalShape | IconList | Countryside | City;

export type TileMessage =
  | { type: "shapes"; shapes: [id: string, shape: Shape | null][] } // null: the shape is gone
  | { type: "symbols"; symbols: [id: string, drawing: Drawing][] }
  | { type: "surface"; id: string; ops: PaintOp[] | null }
  | { type: "paint"; job: number; surface: string; tile: Tile; map: MapSize; hold: number };

export interface TileReply {
  job: number;
  url: string | null; // of the image, made here: making it costs the page a pause. null: the tile is empty
  error?: string;
}

interface RingOutline extends Outline {
  ring?: Ring; // none for a path that cannot be split
  track?: Track; // made for the first tile that is painted in pixels of its own, likewise the starts
  starts?: Float64Array;
}

interface KnownShape {
  d: Shape;
  outlines?: RingOutline[];
  course?: Track; // of a river
}

const shapes = new Map<string, KnownShape>();
const symbols = new Map<string, Drawing>();
const surfaces = new Map<string, PaintOp[]>();

/** the outlines of a shape, made when a tile first needs them. A path that cannot be split is one outline everywhere */
function getOutlines(id: string): RingOutline[] {
  const shape = shapes.get(id);
  const d = getPath(shape?.d);
  if (!shape || d === undefined) return [];
  shape.outlines ??= getRings(d)?.map(ring => ({ box: ring.box, path: new Path2D(ring.d), ring })) ?? [
    { box: { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity }, path: new Path2D(d) }
  ];
  return shape.outlines;
}

/** the outlines a line along a shape shows in the box with. Of a long one, only the stretches that pass there */
function getLine(id: string, box: Box, isDashed: boolean): Path2D | null {
  let line: Path2D | null = null;
  for (const { box: reach, path, ring } of getOutlines(id)) {
    if (!intersects(reach, box)) continue;
    const d = ring && !isDashed ? getLineIn(ring, box) : undefined; // dashes are counted from the start of an outline
    if (d === null) continue;
    line ??= new Path2D();
    line.addPath(d === undefined || d === ring?.d ? path : new Path2D(d));
  }
  return line;
}

/** the outlines of a shape that reach the box, drawn in the pixels of the frame */
function trace(
  id: string,
  box: Box,
  { x, y, density, map }: Frame,
  draw: (track: Track, outline: RingOutline, path: Path2D, walk?: Walk) => boolean
): Path2D | null {
  const path = new Path2D();
  let isDrawn = false;
  const shape = shapes.get(id)?.d;
  const walk = isNaturalShape(shape) ? getCoastWalk({ density, map }, shape.ports) : undefined;
  for (const outline of getOutlines(id)) {
    if (!intersects(outline.box, pad(box, walk?.reach ?? 0))) continue;
    if (outline.ring) outline.track ??= getTrack(outline.ring.d);
    if (outline.track) {
      if (draw(outline.track, outline, path, walk)) isDrawn = true;
      continue;
    }
    path.addPath(outline.path, new DOMMatrix([density, 0, 0, density, -x * density, -y * density]));
    isDrawn = true;
  }
  return isDrawn ? path : null;
}

function getLocalArea(id: string, box: Box, frame: Frame): Path2D | null {
  const shape = shapes.get(id);
  if (!isNaturalShape(shape?.d) || !shape.d.course)
    return trace(id, box, frame, (track, _, path, walk) => traceArea(track, box, frame, path, walk));
  if (!getOutlines(id).some(outline => intersects(outline.box, pad(box, BEND_REACH + FARTHEST)))) return null;
  shape.course ??= getCourseTrack(shape.d.course);
  const path = new Path2D();
  return shape.course && traceRiver(shape.d.course, shape.course, box, frame, path, shape.d.pulls) ? path : null;
}

const getLocalLine = (id: string, box: Box, frame: Frame, dash: number[]): Path2D | null =>
  trace(id, box, frame, (track, outline, path, walk) => {
    if (!dash.length) return traceLine(track, box, frame, path, walk);
    outline.starts ??= getStarts(track);
    return traceDashes(track, outline.starts, dash, box, frame, path);
  });

// painted on the processor: the graphics card is left to the page, and the pixels are read back to make the image
const createCanvas = (size: number): Canvas2D =>
  new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true })!;

const icons = createIconPainter({ getDrawing: id => symbols.get(id), createPath: d => new Path2D(d), createCanvas });

function paintIcons(canvas: Canvas2D, { icons: id, hold }: IconOp, box: Box, density: number, frame?: Frame): boolean {
  const list = shapes.get(id)?.d;
  return isIconList(list) && icons.paint(canvas, list, box, density, hold, frame);
}

const createPath = () => new Path2D();

function createPicture(pixels: Uint8ClampedArray<ArrayBuffer>, size: number): OffscreenCanvas {
  const picture = new OffscreenCanvas(size, size);
  picture.getContext("2d")!.putImageData(new ImageData(pixels, size, size), 0, 0);
  return picture;
}

function paintCountry(canvas: Canvas2D, op: CountryOp, box: Box, frame: Frame): boolean {
  const country = shapes.get(op.country)?.d;
  return isCountryside(country) && paintCountryside(canvas, country, op, box, frame, { createPath, createPicture });
}

function paintCity(canvas: Canvas2D, op: CityOp, box: Box, frame: Frame): boolean {
  const city = shapes.get(op.city)?.d;
  return isCity(city) && paintPlan(canvas, city, op, box, frame, createPath);
}

const painter = {
  getOutlines,
  getLine,
  getLocalArea,
  getLocalLine,
  paintIcons,
  paintCountry,
  paintCity,
  createPath,
  createCanvas
};

async function paint(surface: string, tile: Tile, map: MapSize, hold: number): Promise<string | null> {
  const ops = surfaces.get(surface) ?? [];
  const painted = paintTile(ops, tile, map, painter, hold);
  if (!painted) return null;
  if (ops.some(op => "country" in op || "city" in op)) thinEdges(painted, TILE_PIXELS);
  return URL.createObjectURL(await (painted.canvas as OffscreenCanvas).convertToBlob({ type: "image/png" }));
}

addEventListener("message", async ({ data }: MessageEvent<TileMessage>) => {
  if (data.type === "shapes") {
    for (const [id, d] of data.shapes) d === null ? shapes.delete(id) : shapes.set(id, { d });
  } else if (data.type === "symbols") {
    for (const [id, drawing] of data.symbols) {
      symbols.set(id, drawing);
      icons.forget(id);
    }
  } else if (data.type === "surface") {
    data.ops ? surfaces.set(data.id, data.ops) : surfaces.delete(data.id);
  } else {
    const reply: TileReply = { job: data.job, url: null };
    try {
      reply.url = await paint(data.surface, data.tile, data.map, data.hold);
    } catch (error) {
      reply.error = String(error);
    }
    postMessage(reply);
  }
});
