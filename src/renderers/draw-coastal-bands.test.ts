// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import defaults from "@/generators/default-styles.json";
import type { PaintOp } from "@/renderers/tiles/tile-painter";
import type { SurfaceParams } from "@/renderers/tiles/tiles";

const mocks = vi.hoisted(() => ({
  tiled: true, // whether the tile engine takes the layer
  shown: new Map<string, () => SurfaceParams | null>(),
  hidden: [] as string[],
  read: 0 // outlines of the land read
}));
vi.mock("@/renderers/tiles/tiles", () => ({
  Tiles: {
    show: (id: string, _layer: string, describe: () => SurfaceParams | null) => {
      mocks.shown.set(id, describe);
      return mocks.tiled && describe() !== null;
    },
    hide: (id: string) => {
      mocks.shown.delete(id);
      mocks.hidden.push(id);
    }
  }
}));
vi.mock("@/renderers/draw-landmass", () => ({
  getFeatureShapes: (features: { i: number }[]) => {
    mocks.read += features.length;
    return features.map(({ i }) => [`feature:${i}`, `M${i},0H9V9Z`]);
  }
}));

import { drawCoastalBands, hideBands } from "./draw-coastal-bands";

const LAND = ["feature:1", "feature:3", "feature:4"];
const COASTS = ["feature:1", "feature:4"]; // the island of a lake is cut out, not followed
const cutLand = LAND.map(shape => ({ shape, fill: "#000", rule: "nonzero", cut: true }));

const along = (stroke: string, width: number, cut = false): PaintOp[] =>
  COASTS.map(shape => ({ join: "round", cap: "round", shape, stroke, width, cut }));
const getShades = () => Array.from(document.querySelectorAll("#oceanBands > g[data-shade]"));
const describe = (id: string) => mocks.shown.get(id)!()!;

beforeEach(() => {
  document.body.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg">
    <defs id="deftemp"></defs><g id="oceanBands"></g>
  </svg>`;
  const styles = structuredClone(defaults);
  Object.assign(styles.ocean.options.bands, { render: true, count: 3, spacing: 2, width: 0.5, shade: 0.6 });
  vi.stubGlobal("styles", styles);
  vi.stubGlobal("options", { map: { graph: { width: 200, height: 100 } } });
  vi.stubGlobal("pack", {
    features: [
      { i: 0, type: "ocean", land: false },
      { i: 1, type: "island", land: true },
      { i: 2, type: "lake", land: false },
      { i: 3, type: "island", land: true, subtype: "lake_island" },
      { i: 4, type: "island", land: true }
    ]
  });
  Object.assign(mocks, { tiled: true, hidden: [], read: 0 });
  mocks.shown.clear();
});

afterEach(() => vi.unstubAllGlobals());

test("tiles the shade in a group for each band, solid in the tiles and as faint as the band", () => {
  drawCoastalBands();
  const shades = getShades();
  expect(shades.map(shade => shade.getAttribute("data-shade"))).toEqual(["3", "2", "1"]);
  expect(shades.map(shade => Number(shade.getAttribute("opacity")))).toEqual([
    expect.closeTo(0.2),
    expect.closeTo(0.4),
    expect.closeTo(0.6)
  ]);
  const { shore } = styles.ocean.options.bands;
  // a band reaches from its line in to the line of the band before: 2, 4.6 and 7.8 from the coast
  expect(describe("oceanBands-shade1")).toMatchObject({ group: shades[2], masked: true });
  expect(describe("oceanBands-shade1").ops).toEqual([...along(shore, 4), ...cutLand]);
  expect(describe("oceanBands-shade3").ops).toEqual([...along(shore, 15.6), ...along("#000", 9.2, true), ...cutLand]);
  expect(Array.from(describe("oceanBands-shade3").shapes, ([shape]) => shape)).toEqual(LAND);
});

test("draws the lines from the widest band in, each cut hollow again", () => {
  drawCoastalBands();
  const { color } = styles.ocean.options.bands;
  const { group, ops } = describe("oceanBands");
  expect(group.id).toBe("oceanBands");
  expect(ops).toEqual([
    ...along(color, 15.6),
    ...along("#000", 14.6, true),
    ...along(color, 9.2),
    ...along("#000", 8.2, true),
    ...along(color, 4),
    ...along("#000", 3, true),
    ...cutLand
  ]);
});

test("keeps the groups across redraws, after the rects", () => {
  drawCoastalBands();
  const first = document.getElementById("oceanBands")!.innerHTML;
  const shades = getShades();
  drawCoastalBands();
  expect(document.getElementById("oceanBands")!.innerHTML).toBe(first);
  expect(getShades()).toEqual(shades);
  expect(Array.from(document.getElementById("oceanBands")!.children, child => child.tagName)).toEqual([
    "rect",
    "rect",
    "g",
    "g",
    "g"
  ]);
});

test("drops the groups of the bands that are no more, with their tiles", () => {
  drawCoastalBands();
  styles.ocean.options.bands.count = 1;
  drawCoastalBands();
  expect(getShades().map(shade => shade.getAttribute("data-shade"))).toEqual(["1"]);
  expect(mocks.hidden).toEqual(["oceanBands-shade3", "oceanBands-shade2"]);

  styles.ocean.options.bands.shade = 0;
  drawCoastalBands();
  expect(getShades()).toHaveLength(0);
  expect(mocks.shown.has("oceanBands")).toBe(true);

  styles.ocean.options.bands.render = false;
  drawCoastalBands();
  expect(mocks.shown.size).toBe(0);
  hideBands();
  expect(document.getElementById("oceanBands")!.childElementCount).toBe(0);
});

test("reads the coast once for a draw, again at a later change of style, and not at all without tiles", () => {
  drawCoastalBands();
  expect(mocks.read).toBe(LAND.length);
  describe("oceanBands");
  expect(mocks.read).toBe(2 * LAND.length);

  mocks.tiled = false;
  mocks.read = 0;
  drawCoastalBands();
  expect(mocks.read).toBe(0);
});
