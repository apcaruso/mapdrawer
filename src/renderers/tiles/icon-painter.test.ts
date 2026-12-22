import { describe, expect, it } from "vitest";
import type { IconList } from "./icon-list";
import { createIconPainter, getPictureSize } from "./icon-painter";
import type { Drawing } from "./symbol-drawing";
import type { Canvas2D } from "./tile-painter";

const everywhere = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
const hill: Drawing = { view: [0, 0, 10, 10], parts: [{ d: "hill", fill: "#abc" }] };

/** canvases that write down what is asked of them, the tile's as 0 and the pictures from 1 */
function setup(drawings: Record<string, Drawing>) {
  const log: string[] = [];
  let canvases = 0;
  const createCanvas = (size?: number): Canvas2D => {
    const id = size === undefined ? 0 : ++canvases;
    const write = (text: string) => log.push(`${id}: ${text}`);
    const canvas = {
      canvas: { id },
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      lineCap: "butt",
      lineJoin: "miter",
      miterLimit: 10,
      globalAlpha: 1,
      save: () => write("save"),
      restore: () => write("restore"),
      beginPath: () => {},
      rect: (...box: number[]) => write(`rect ${box.join(" ")}`),
      clip: () => write("clip"),
      transform: (...matrix: number[]) => write(`move ${matrix.join(" ")}`),
      setLineDash: (dash: number[]) => write(`dash ${dash.join(" ")}`),
      fill: (path: string) => write(`fill ${path} ${canvas.fillStyle} ${canvas.globalAlpha}`),
      stroke: (path: string) =>
        write(
          `line ${path} ${canvas.strokeStyle} ${canvas.lineWidth} ${canvas.lineCap} ${canvas.lineJoin} ` +
            `${canvas.miterLimit} ${canvas.globalAlpha}`
        ),
      drawImage: (source: { id: number }, ...box: number[]) => write(`paste ${source.id} ${box.join(" ")}`)
    };
    if (size !== undefined) write(`new ${size}`);
    return canvas as unknown as Canvas2D;
  };
  const painter = createIconPainter({
    getDrawing: symbol => drawings[symbol],
    createPath: d => d as unknown as Path2D,
    createCanvas
  });
  return { log, painter, tile: createCanvas() };
}

const list = (...icons: [symbol: string, x: number, y: number, size: number][]): IconList => {
  const symbols = [...new Set(icons.map(([symbol]) => symbol))];
  return {
    symbols,
    places: Float64Array.from(icons.flatMap(([symbol, ...place]) => [symbols.indexOf(symbol), ...place]))
  };
};

describe("getPictureSize", () => {
  it("is the next of a few sizes, so a symbol is kept as a handful of pictures", () => {
    expect([1, 8, 9, 16, 17, 100, 256].map(getPictureSize)).toEqual([8, 8, 16, 16, 32, 128, 256]);
  });

  it("is none for an icon larger than the largest picture", () => {
    expect(getPictureSize(257)).toBe(0);
  });
});

describe("icon painter", () => {
  it("pastes a small icon from a picture of its symbol, drawn once", () => {
    const { log, painter, tile } = setup({ hill });
    expect(painter.paint(tile, list(["hill", 10, 20, 8], ["hill", 30, 40, 8]), everywhere, 2)).toBe(true);
    expect(log).toEqual([
      "1: new 16", // 8 map units at 2 pixels each
      "1: save",
      "1: rect 0 0 16 16",
      "1: clip",
      "1: move 1.6 0 0 1.6 0 0",
      "1: fill hill #abc 1",
      "1: restore",
      "0: paste 1 10 20 8 8",
      "0: paste 1 30 40 8 8"
    ]);
  });

  it("keeps a picture for each size the icons need", () => {
    const { log, painter, tile } = setup({ hill });
    painter.paint(tile, list(["hill", 0, 0, 8], ["hill", 0, 0, 20]), everywhere, 2);
    painter.paint(tile, list(["hill", 50, 50, 7]), everywhere, 2);
    expect(log.filter(line => line.includes("new") || line.includes("paste"))).toEqual([
      "1: new 16",
      "0: paste 1 0 0 8 8",
      "2: new 64",
      "0: paste 2 0 0 20 20",
      "0: paste 1 50 50 7 7"
    ]);
  });

  it("draws a large icon from its outlines on the tile, inside its square", () => {
    const { log, painter, tile } = setup({ hill });
    expect(painter.paint(tile, list(["hill", 10, 20, 40]), everywhere, 8)).toBe(true);
    expect(log).toEqual([
      "0: save",
      "0: rect 10 20 40 40",
      "0: clip",
      "0: move 4 0 0 4 10 20",
      "0: fill hill #abc 1",
      "0: restore"
    ]);
  });

  it("fits a view that is no square in the middle of the icon, whole", () => {
    const wide: Drawing = { view: [5, 5, 20, 10], parts: [{ d: "wide", fill: "#000" }] };
    const { log, painter, tile } = setup({ wide });
    painter.paint(tile, list(["wide", 0, 0, 40]), everywhere, 8);
    expect(log[3]).toBe("0: move 2 0 0 2 -10 0"); // 40 across, 20 down: 10 clear above and below
  });

  it("paints lines the SVG way, and moves and fades a part alone", () => {
    const peak: Drawing = {
      view: [0, 0, 10, 10],
      parts: [
        { d: "side", fill: "#eee", matrix: [1, 0, 0, 1, 2, 3], alpha: 0.5 },
        { d: "edge", stroke: "#123", width: 0.4, cap: "round", join: "bevel", dash: [1, 2] },
        { d: "crest", stroke: "#456", width: 1 }
      ]
    };
    const { log, painter, tile } = setup({ peak });
    painter.paint(tile, list(["peak", 0, 0, 40]), everywhere, 8);
    expect(log.slice(4, -1)).toEqual([
      "0: save",
      "0: move 1 0 0 1 2 3",
      "0: fill side #eee 0.5",
      "0: restore",
      "0: dash 1 2",
      "0: line edge #123 0.4 round bevel 4 1",
      "0: dash ",
      "0: line crest #456 1 butt miter 4 1"
    ]);
  });

  it("paints only the icons that reach the box, and tells when none does", () => {
    const { log, painter, tile } = setup({ hill });
    const icons = list(["hill", 10, 20, 8], ["hill", 500, 500, 8]);
    expect(painter.paint(tile, icons, { x0: 400, y0: 400, x1: 600, y1: 600 }, 2)).toBe(true);
    expect(log.filter(line => line.includes("paste"))).toEqual(["0: paste 1 500 500 8 8"]);
    expect(painter.paint(tile, icons, { x0: 100, y0: 100, x1: 200, y1: 200 }, 2)).toBe(false);
  });

  it("paints a smaller icon around the middle of the listed one", () => {
    const { log, painter, tile } = setup({ hill });
    painter.paint(tile, list(["hill", 100, 200, 16]), everywhere, 2, 0.5);
    painter.paint(tile, list(["hill", 100, 200, 16]), everywhere, 2, 0.5, {
      x: 90,
      y: 190,
      density: 2,
      map: { width: 500, height: 500 }
    });
    expect(log.filter(line => line.includes("paste"))).toEqual(["0: paste 1 104 204 8 8", "0: paste 1 28 28 16 16"]);
  });

  it("paints nothing for a symbol with no drawing, or with an empty one", () => {
    const { log, painter, tile } = setup({ blank: { view: [0, 0, 10, 10], parts: [] } });
    expect(painter.paint(tile, list(["gone", 0, 0, 8], ["blank", 0, 0, 8]), everywhere, 2)).toBe(false);
    expect(log).toEqual([]);
  });

  it("draws the pictures of a symbol again once its drawing changed", () => {
    const drawings = { hill };
    const { log, painter, tile } = setup(drawings);
    painter.paint(tile, list(["hill", 0, 0, 8]), everywhere, 2);
    drawings.hill = { view: [0, 0, 10, 10], parts: [{ d: "dune", fill: "#fed" }] };
    painter.forget("hill");
    painter.paint(tile, list(["hill", 0, 0, 8]), everywhere, 2);
    expect(log.filter(line => line.includes("fill"))).toEqual(["1: fill hill #abc 1", "2: fill dune #fed 1"]);
  });
});
