// Paints the icons of a list on a tile. A small icon is a picture of its symbol, kept at a few sizes and pasted where
// the icon goes; a large one is drawn from the outlines of the symbol, so it stays sharp however deep the zoom
import { getIconsIn, type IconList } from "./icon-list";
import type { Frame } from "./local-path";
import type { Box } from "./path-geometry";
import type { Drawing } from "./symbol-drawing";
import type { Canvas2D } from "./tile-painter";

const PICTURE_PIXELS = 256; // the largest picture kept of a symbol
const MIN_PIXELS = 8;

export interface IconTools {
  getDrawing: (symbol: string) => Drawing | undefined;
  createPath: (d: string) => Path2D;
  createCanvas: (size: number) => Canvas2D; // a clear square canvas
}

export interface IconPainter {
  // false: no icon is in the box. For hold, see shrink in tile-painter; with a frame the canvas is drawn on in pixels
  paint: (canvas: Canvas2D, list: IconList, box: Box, density: number, hold?: number, frame?: Frame) => boolean;
  forget: (symbol: string) => void; // its drawing changed
}

/** the side of the picture an icon this large on the tile is pasted from, 0 when it is drawn from its outlines */
export function getPictureSize(pixels: number): number {
  const size = 2 ** Math.ceil(Math.log2(Math.max(pixels, MIN_PIXELS)));
  return size <= PICTURE_PIXELS ? size : 0;
}

export function createIconPainter({ getDrawing, createPath, createCanvas }: IconTools): IconPainter {
  const paths = new Map<string, Path2D[]>(); // of the parts of each symbol
  const pictures = new Map<string, Map<number, Canvas2D>>(); // of each symbol, by side

  /** the symbol in a square: its view scaled to fit, in the middle, the way SVG places it */
  function draw(canvas: Canvas2D, symbol: string, { view, parts }: Drawing, x: number, y: number, size: number): void {
    const [left, top, width, height] = view;
    const scale = size / Math.max(width, height);
    canvas.save();
    canvas.beginPath();
    canvas.rect(x, y, size, size);
    canvas.clip();
    canvas.transform(
      scale,
      0,
      0,
      scale,
      x + (size - width * scale) / 2 - left * scale,
      y + (size - height * scale) / 2 - top * scale
    );

    if (!paths.has(symbol))
      paths.set(
        symbol,
        parts.map(part => createPath(part.d))
      );
    for (const [index, part] of parts.entries()) {
      const path = paths.get(symbol)![index];
      if (part.matrix) {
        canvas.save();
        canvas.transform(...part.matrix);
      }
      canvas.globalAlpha = part.alpha ?? 1;
      if ("stroke" in part) {
        canvas.strokeStyle = part.stroke;
        canvas.lineWidth = part.width;
        canvas.lineCap = part.cap ?? "butt";
        canvas.lineJoin = part.join ?? "miter";
        canvas.miterLimit = 4; // of SVG
        canvas.setLineDash(part.dash ?? []);
        canvas.stroke(path);
      } else {
        canvas.fillStyle = part.fill;
        canvas.fill(path);
      }
      if (part.matrix) canvas.restore();
    }
    canvas.restore();
  }

  function getPicture(symbol: string, drawing: Drawing, size: number): Canvas2D {
    if (!pictures.has(symbol)) pictures.set(symbol, new Map());
    const sizes = pictures.get(symbol)!;
    if (!sizes.has(size)) {
      const picture = createCanvas(size);
      draw(picture, symbol, drawing, 0, 0, size);
      sizes.set(size, picture);
    }
    return sizes.get(size)!;
  }

  function paint(canvas: Canvas2D, list: IconList, box: Box, density: number, hold = 1, frame?: Frame): boolean {
    const origin = frame ?? { x: 0, y: 0, density: 1 };
    let painted = false;
    for (const at of getIconsIn(list, box)) {
      const symbol = list.symbols[list.places[at]];
      const drawing = getDrawing(symbol);
      if (!drawing?.parts.length) continue;
      const listed = list.places[at + 3];
      const side = getPictureSize(listed * hold * density);
      const size = listed * hold * origin.density;
      const inset = (listed * origin.density - size) / 2; // an icon is placed by its middle, and a smaller one too
      const x = (list.places[at + 1] - origin.x) * origin.density + inset;
      const y = (list.places[at + 2] - origin.y) * origin.density + inset;
      if (side) canvas.drawImage(getPicture(symbol, drawing, side).canvas, x, y, size, size);
      else draw(canvas, symbol, drawing, x, y, size);
      painted = true;
    }
    return painted;
  }

  function forget(symbol: string): void {
    paths.delete(symbol);
    pictures.delete(symbol);
  }

  return { paint, forget };
}
