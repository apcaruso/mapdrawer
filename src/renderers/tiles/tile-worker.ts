// A worker of the tile engine: it keeps the shapes and surfaces it is sent and paints the tiles it is asked for
import { getRings } from "./path-geometry";
import type { MapSize, Tile } from "./tile-grid";
import { type Canvas2D, type Outline, type PaintOp, paintTile } from "./tile-painter";

export type TileMessage =
  | { type: "shapes"; shapes: [id: string, d: string | null][] } // null: the shape is gone
  | { type: "surface"; id: string; ops: PaintOp[] | null }
  | { type: "paint"; job: number; surface: string; tile: Tile; map: MapSize };

export interface TileReply {
  job: number;
  url: string | null; // of the image, made here: making it costs the page a pause. null: the tile is empty
  error?: string;
}

const shapes = new Map<string, { d: string; outlines?: Outline[] }>();
const surfaces = new Map<string, PaintOp[]>();

/** the outlines of a shape, made when a tile first needs them. A path that cannot be split is one outline everywhere */
function getOutlines(id: string): Outline[] {
  const shape = shapes.get(id);
  if (!shape) return [];
  shape.outlines ??= getRings(shape.d)?.map(({ d, box }) => ({ box, path: new Path2D(d) })) ?? [
    { box: { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity }, path: new Path2D(shape.d) }
  ];
  return shape.outlines;
}

// painted on the processor: the graphics card is left to the page, and the pixels are read back to make the image
const createCanvas = (size: number): Canvas2D =>
  new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true })!;

async function paint(surface: string, tile: Tile, map: MapSize): Promise<string | null> {
  const painted = paintTile(surfaces.get(surface) ?? [], tile, map, {
    getOutlines,
    createPath: () => new Path2D(),
    createCanvas
  });
  if (!painted) return null;
  return URL.createObjectURL(await (painted.canvas as OffscreenCanvas).convertToBlob({ type: "image/png" }));
}

addEventListener("message", async ({ data }: MessageEvent<TileMessage>) => {
  if (data.type === "shapes") {
    for (const [id, d] of data.shapes) d === null ? shapes.delete(id) : shapes.set(id, { d });
  } else if (data.type === "surface") {
    data.ops ? surfaces.set(data.id, data.ops) : surfaces.delete(data.id);
  } else {
    const reply: TileReply = { job: data.job, url: null };
    try {
      reply.url = await paint(data.surface, data.tile, data.map);
    } catch (error) {
      reply.error = String(error);
    }
    postMessage(reply);
  }
});
