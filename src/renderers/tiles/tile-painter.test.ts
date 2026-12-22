import { describe, expect, it } from "vitest";
import type { CityOp } from "./city-painter";
import type { CountryOp } from "./countryside";
import type { Frame } from "./local-path";
import { type Box, intersects } from "./path-geometry";
import type { ShadeOp } from "./shade-painter";
import {
  type Canvas2D,
  type IconOp,
  type Outline,
  type PaintOp,
  paintSheets,
  paintTile,
  type Sheet,
  shrink,
  TILE_PIXELS
} from "./tile-painter";

const map = { width: 1024, height: 512 };
const tile = { level: 1, column: 1, row: 0 }; // 256..512 across, 0..256 down

interface FakePath {
  names: string[];
}

/** a painter that writes down what is asked of its canvases */
function createPainter(shapes: Record<string, Record<string, Box>>) {
  const log: string[] = [];
  let canvases = 0;
  const asPath = (path: FakePath) => path as unknown as Path2D;

  const createCanvas = (size: number): Canvas2D => {
    const id = ++canvases;
    const write = (text: string) => log.push(`${id}: ${text}`);
    const canvas = {
      canvas: { id } as unknown as CanvasImageSource,
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      lineCap: "butt",
      lineJoin: "miter",
      miterLimit: 10,
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
      shadowColor: "transparent",
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      beginPath: () => {},
      rect: () => {},
      clip: () => {},
      setTransform: (...matrix: number[]) => write(`aim ${matrix.join(" ")}`),
      translate: (x: number, y: number) => write(`move ${x} ${y}`),
      fillRect: (x: number, y: number, width: number, height: number) =>
        write(`rect ${x} ${y} ${width} ${height} ${canvas.fillStyle}`),
      fill: (path: FakePath, rule: CanvasFillRule) =>
        write(
          `fill ${path.names.join("+")} ${canvas.fillStyle} ${canvas.globalAlpha} ${canvas.globalCompositeOperation}${rule === "evenodd" ? "" : ` ${rule}`}`
        ),
      drawImage: (source: { id: number }, x: number, y: number) => {
        const { shadowColor, shadowBlur, shadowOffsetX, shadowOffsetY } = canvas;
        const shadow = shadowColor === "transparent" ? "" : ` shadow ${shadowBlur} ${shadowOffsetX} ${shadowOffsetY}`;
        write(`draw ${source.id} ${canvas.globalCompositeOperation}${shadow}${x || y ? ` at ${x} ${y}` : ""}`);
      },
      setLineDash: (dash: number[]) => write(`dash ${dash.join(" ")}`),
      stroke: (path: FakePath) =>
        write(
          `line ${path.names.join("+")} ${canvas.strokeStyle} ${canvas.lineWidth} ${canvas.lineCap} ${canvas.lineJoin} ` +
            `${canvas.miterLimit} ${canvas.globalAlpha} ${canvas.globalCompositeOperation}`
        )
    };
    write(`new ${size}`);
    return canvas as unknown as Canvas2D;
  };

  return {
    log,
    painter: {
      createCanvas,
      createPath: () => {
        const path: FakePath & { addPath: (other: FakePath) => void } = {
          names: [],
          addPath: other => path.names.push(...other.names)
        };
        return asPath(path);
      },
      getOutlines: (shape: string): Outline[] =>
        Object.entries(shapes[shape] ?? {}).map(([name, box]) => ({ box, path: asPath({ names: [name] }) })),
      getImage: () => undefined,
      paintIcons: (_: Canvas2D, { icons }: IconOp, box: Box, density: number) => {
        log.push(`icons of ${icons} in ${box.x0} ${box.y0} ${box.x1} ${box.y1} at ${density}`);
        return icons in shapes;
      },
      paintShade: (_: Canvas2D, { relief }: ShadeOp, __: Box, { density }: { density: number }) => {
        log.push(`${relief} at ${density}`);
        return relief in shapes;
      },
      paintCountry: (_: Canvas2D, { country }: CountryOp, __: Box, { density }: Frame) => {
        log.push(`${country} at ${density}`);
        return country in shapes;
      },
      paintCity: (_: Canvas2D, { city, part }: CityOp, __: Box, { density }: Frame) => {
        log.push(`${part} of ${city} at ${density}`);
        return city in shapes;
      },
      getLine: (shape: string, box: Box, isDashed: boolean) => {
        const names = Object.keys(shapes[shape] ?? {}).filter(name => intersects(shapes[shape][name], box));
        log.push(`line of ${shape} in ${box.x0} ${box.y0} ${box.x1} ${box.y1}${isDashed ? " dashed" : ""}`);
        return names.length ? asPath({ names }) : null;
      },
      getLocalArea: (shape: string, _: Box, { x, y, density }: Frame) =>
        shape in shapes ? asPath({ names: [`${shape} from ${x} ${y} at ${density}`] }) : null,
      getLocalLine: (shape: string, _: Box, { density }: Frame, dash: number[]) =>
        shape in shapes ? asPath({ names: [`${shape} at ${density} dashed ${dash.join(" ")}`] }) : null
    }
  };
}

const near = { x0: 300, y0: 10, x1: 400, y1: 90 };
const far = { x0: 600, y0: 300, x1: 700, y1: 400 };

describe("paintTile", () => {
  it("paints nothing when no fill reaches the tile", () => {
    const { painter, log } = createPainter({ land: { far } });
    expect(paintTile([{ shape: "land", fill: "#eee" }], tile, map, painter)).toBeNull();
    expect(log.filter(line => line.includes("fill"))).toEqual([]);
  });

  it("aims the map at the tile, the gutter around it", () => {
    const { painter, log } = createPainter({ land: { near } });
    expect(paintTile([{ shape: "land", fill: "#eee" }], tile, map, painter)).not.toBeNull();
    expect(log.slice(0, 2)).toEqual([`1: new ${TILE_PIXELS}`, "1: aim 2 0 0 2 -511 1"]);
  });

  it("fills in order, with the outlines that reach the tile only", () => {
    const { painter, log } = createPainter({ land: { near, far }, lake: { near } });
    const ops: PaintOp[] = [
      { shape: "land", fill: "#eee", alpha: 0.5 },
      { shape: "lake", fill: "#00f", cut: true }
    ];
    paintTile(ops, tile, map, painter);
    expect(log.slice(2)).toEqual(["1: fill near #eee 0.5 source-over", "1: fill near #000 1 destination-out"]);
  });

  it("fills an outline that crosses itself whole when told to", () => {
    const { painter, log } = createPainter({ river: { near } });
    paintTile([{ shape: "river", fill: "#00f", rule: "nonzero" }], tile, map, painter);
    expect(log.slice(2)).toEqual(["1: fill near #00f 1 source-over nonzero"]);
  });

  it("fills behind what is painted so far", () => {
    const { painter, log } = createPainter({ ripples: { near }, lake: { near } });
    const ripples: PaintOp = { shape: "ripples", stroke: "#333", width: 1 };
    paintTile([ripples, { shape: "lake", fill: "#cde", under: true }], tile, map, painter);
    expect(log.at(-1)).toBe("1: fill near #cde 1 destination-over");
  });

  it("fills the whole tile for a fill with no shape, and moves a shifted one", () => {
    const { painter, log } = createPainter({ land: { near } });
    paintTile([{ fill: "#abc" }, { shape: "land", fill: "#eee", dx: 1, dy: 2 }], tile, map, painter);
    expect(log.slice(2)).toEqual([
      "1: rect 255 -1 258 258 #abc",
      "1: move 1 2",
      "1: fill near #eee 1 source-over",
      "1: move -1 -2"
    ]);
  });

  it("covers the edge of a fill that has others beside it, a pixel wide", () => {
    const { painter, log } = createPainter({ realm: { near, far } });
    paintTile([{ shape: "realm", fill: "#c00", joined: true }], tile, map, painter);
    expect(log.slice(2)).toEqual([
      "1: fill near #c00 1 source-over",
      "line of realm in 255 -1 513 257",
      "1: dash ",
      "1: line near #c00 0.5 butt round 10 1 source-over"
    ]);
  });

  it("leaves the edge of a faint fill alone: the line would show over it", () => {
    const { painter, log } = createPainter({ realm: { near } });
    paintTile([{ shape: "realm", fill: "#c00", alpha: 0.5, joined: true }], tile, map, painter);
    expect(log.slice(2)).toEqual(["1: fill near #c00 0.5 source-over"]);
  });

  it("counts the shift when it tells whether an outline reaches the tile", () => {
    const { painter } = createPainter({ land: { edge: { x0: 100, y0: 10, x1: 250, y1: 90 } } });
    expect(paintTile([{ shape: "land", fill: "#eee" }], tile, map, painter)).toBeNull();
    expect(paintTile([{ shape: "land", fill: "#eee", dx: 10 }], tile, map, painter)).not.toBeNull();
  });

  it("draws a line along the outlines that reach the tile, the SVG way", () => {
    const { painter, log } = createPainter({ coast: { near, far } });
    const ops: PaintOp[] = [{ shape: "coast", stroke: "#123", width: 2, join: "round", alpha: 0.7 }];
    expect(paintTile(ops, tile, map, painter)).not.toBeNull();
    expect(log.slice(2)).toEqual([
      "line of coast in 254 -2 514 258", // the tile, its gutter and half the width of the line
      "1: dash ",
      "1: line near #123 2 butt round 4 0.7 source-over"
    ]);
  });

  it("looks for a mitred line as far as its corners reach, and tells a dashed one", () => {
    const { painter, log } = createPainter({ border: { near } });
    paintTile([{ shape: "border", stroke: "#123", width: 2, dash: [2, 1], cap: "round" }], tile, map, painter);
    expect(log.slice(2)).toEqual([
      "line of border in 251 -5 517 261 dashed",
      "1: dash 2 1",
      "1: line near #123 2 round miter 4 1 source-over"
    ]);
  });

  it("cuts a line out of what is painted so far", () => {
    const { painter, log } = createPainter({ sea: { near }, coast: { near } });
    const ops: PaintOp[] = [
      { shape: "sea", fill: "#168" },
      { shape: "coast", stroke: "#f00", width: 6, join: "round", cut: true }
    ];
    expect(paintTile(ops, tile, map, painter)).not.toBeNull();
    expect(log.at(-1)).toBe("1: line near #000 6 butt round 4 1 destination-out");
  });

  it("leaves the tile empty when all that reaches it is a cut", () => {
    const { painter } = createPainter({ waves: { far }, land: { near } });
    const ops: PaintOp[] = [
      { shape: "waves", stroke: "#333", width: 1 },
      { shape: "land", fill: "#000", cut: true },
      { shape: "land", stroke: "#000", width: 4, cut: true }
    ];
    expect(paintTile(ops, tile, map, painter)).toBeNull();
  });

  it("paints nothing when no line reaches the tile", () => {
    const { painter } = createPainter({ coast: { far } });
    expect(paintTile([{ shape: "coast", stroke: "#123", width: 2 }], tile, map, painter)).toBeNull();
  });

  it("has the icons of a list painted over what is there, at the density of the tile", () => {
    const { painter, log } = createPainter({ land: { near }, relief: {} });
    const ops: PaintOp[] = [{ shape: "land", fill: "#eee", alpha: 0.5 }, { icons: "relief" }];
    expect(paintTile(ops, tile, map, painter)).not.toBeNull();
    expect(log.slice(2)).toEqual(["1: fill near #eee 0.5 source-over", "icons of relief in 255 -1 513 257 at 2"]);
  });

  it("paints nothing when no icon reaches the tile", () => {
    const { painter } = createPainter({});
    expect(paintTile([{ icons: "relief" }], tile, map, painter)).toBeNull();
  });

  it("keeps what is painted only where the mask paints", () => {
    const { painter, log } = createPainter({ heights: { near }, land: { near } });
    const ops: PaintOp[] = [{ shape: "heights", fill: "#964" }, { mask: [{ shape: "land", fill: "#fff" }] }];
    expect(paintTile(ops, tile, map, painter)).not.toBeNull();
    expect(log.slice(2)).toEqual([
      "1: fill near #964 1 source-over",
      `2: new ${TILE_PIXELS}`,
      "2: aim 2 0 0 2 -511 1",
      "2: fill near #fff 1 source-over",
      "1: aim 1 0 0 1 0 0",
      "1: draw 2 destination-in",
      "1: aim 2 0 0 2 -511 1"
    ]);
  });

  it("leaves the tile empty when the mask paints nothing on it", () => {
    const { painter } = createPainter({ heights: { near }, land: { far } });
    const ops: PaintOp[] = [{ shape: "heights", fill: "#964" }, { mask: [{ shape: "land", fill: "#fff" }] }];
    expect(paintTile(ops, tile, map, painter)).toBeNull();
  });

  it("does not paint a mask over an empty tile", () => {
    const { painter, log } = createPainter({ heights: { far }, land: { near } });
    const ops: PaintOp[] = [{ shape: "heights", fill: "#964" }, { mask: [{ shape: "land", fill: "#fff" }] }];
    expect(paintTile(ops, tile, map, painter)).toBeNull();
    expect(log.filter(line => line.includes("new"))).toHaveLength(1);
  });

  it("drops a shadow under what is painted, on a canvas as much larger as the shadow reaches", () => {
    const { painter, log } = createPainter({ ice: { near } });
    const ops: PaintOp[] = [{ shape: "ice", fill: "#eef" }, { shadow: { blur: 1, dx: 2, dy: 3 } }];
    expect(paintTile(ops, tile, map, painter)).not.toBeNull();
    expect(log).toEqual([
      `1: new ${TILE_PIXELS + 24}`, // 3 of blur and 3 of offset, at 2 pixels a unit, on each side
      "1: aim 2 0 0 2 -499 13",
      "1: fill near #eef 1 source-over",
      `2: new ${TILE_PIXELS + 24}`,
      "2: aim 2 0 0 2 -499 13",
      "2: aim 1 0 0 1 0 0",
      "2: draw 1 source-over shadow 4 4 6",
      "2: aim 2 0 0 2 -499 13",
      `3: new ${TILE_PIXELS}`,
      "3: aim 2 0 0 2 -511 1",
      "3: aim 1 0 0 1 -12 -12",
      "3: draw 2 source-over",
      "3: aim 2 0 0 2 -511 1"
    ]);
  });

  it("paints what lies off the tile where its shadow reaches it", () => {
    const beside = { x0: 240, y0: 10, x1: 250, y1: 90 }; // the tile is painted from 255
    const { painter } = createPainter({ ice: { beside } });
    expect(paintTile([{ shape: "ice", fill: "#eef" }], tile, map, painter)).toBeNull();
    const ops: PaintOp[] = [{ shape: "ice", fill: "#eef" }, { shadow: { blur: 1, dx: 2, dy: 3 } }];
    expect(paintTile(ops, tile, map, painter)).not.toBeNull();
  });

  it("drops no shadow on an empty tile", () => {
    const { painter, log } = createPainter({ ice: { far } });
    const ops: PaintOp[] = [{ shape: "ice", fill: "#eef" }, { shadow: { blur: 1, dx: 2, dy: 3 } }];
    expect(paintTile(ops, tile, map, painter)).toBeNull();
    expect(log.filter(line => line.includes("new"))).toHaveLength(1);
  });
});

describe("paintSheets", () => {
  const land: Sheet = { ops: [{ shape: "land", fill: "#eee" }] };
  const states: Sheet = { ops: [{ shape: "state", fill: "#46a" }], opacity: 0.4, blend: "multiply" };

  it("paints plain sheets on one canvas, and lays a faint one on it whole", () => {
    const { painter, log } = createPainter({ land: { near }, state: { near } });
    expect(paintSheets([land, states, land], tile, map, painter)).not.toBeNull();
    expect(log).toEqual([
      `1: new ${TILE_PIXELS}`,
      "1: aim 2 0 0 2 -511 1",
      "1: fill near #eee 1 source-over",
      `2: new ${TILE_PIXELS}`,
      "2: aim 2 0 0 2 -511 1",
      "2: fill near #46a 1 source-over",
      "1: aim 1 0 0 1 0 0",
      "1: draw 2 multiply",
      "1: aim 2 0 0 2 -511 1",
      "1: fill near #eee 1 source-over"
    ]);
  });

  it("cuts out of a sheet what the sheet has painted, and nothing under it", () => {
    const { painter, log } = createPainter({ land: { near }, lake: { near } });
    paintSheets([land, { ops: [...land.ops, { shape: "lake", fill: "#000", cut: true }] }], tile, map, painter);
    expect(log.filter(line => line.includes("destination-out"))).toEqual(["2: fill near #000 1 destination-out"]);
  });

  it("paints a mask that several sheets have once", () => {
    const { painter, log } = createPainter({ land: { near }, state: { near } });
    const masked = { ops: [...states.ops, { mask: [{ shape: "land", fill: "#000" }], name: "land" }] };
    paintSheets([masked, masked], tile, map, painter);
    expect(log.filter(line => line.includes("fill near #000"))).toHaveLength(1);
    expect(log.filter(line => line.includes("destination-in"))).toHaveLength(2);
  });

  it("leaves out the sheets that show from a later level, and an empty tile", () => {
    const { painter } = createPainter({ land: { near }, state: { far } });
    expect(paintSheets([{ ...land, from: 2 }, states], tile, map, painter)).toBeNull();
  });
});

describe("a tile deep in the map", () => {
  const deep = { level: 7, column: 5, row: 2 }; // 20..24 across, 8..12 down

  it("is painted in its own pixels", () => {
    const { painter, log } = createPainter({ land: { near } });
    const ops: PaintOp[] = [
      { shape: "land", fill: "#eee", dx: 1 },
      { shape: "land", stroke: "#111", width: 2, dash: [1, 2] }
    ];
    expect(paintTile(ops, deep, map, painter)).not.toBeNull();
    const corner = `${20 - 1 / 128} ${8 - 1 / 128}`;
    expect(log).toEqual([
      `1: new ${TILE_PIXELS}`,
      "1: aim 1 0 0 1 0 0",
      "1: move 128 0",
      `1: fill land from ${corner} at 128 #eee 1 source-over`,
      "1: move -128 0",
      "1: dash ",
      "1: line land at 128 dashed 1 2 #111 256 butt miter 4 1 source-over"
    ]);
  });
});

describe("shrink", () => {
  it("makes smaller what has a size of its own, and leaves the land as it is", () => {
    const ops: PaintOp[] = [
      { shape: "land", fill: "#eee" },
      { shape: "land", fill: "#ddd", dx: 2, dy: 4 },
      { shape: "land", stroke: "#111", width: 2, dash: [4, 2] },
      { icons: "relief" },
      { shadow: { blur: 1, dx: 2, dy: 0 } },
      { mask: [{ shape: "land", fill: "#fff" }] }
    ];
    expect(shrink(ops, 0.5)).toEqual([
      ops[0],
      { shape: "land", fill: "#ddd", dx: 1, dy: 2 },
      { shape: "land", stroke: "#111", width: 1, dash: [2, 1] },
      { icons: "relief", hold: 0.5 },
      { shadow: { blur: 0.5, dx: 1, dy: 0 } },
      ops[5]
    ]);
    expect(shrink(ops, 1)).toBe(ops);
  });
});
