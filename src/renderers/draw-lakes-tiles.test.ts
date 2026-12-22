// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Layer } from "@/components/layers";
import defaults from "@/generators/default-styles.json";
import { stylesSchema } from "@/generators/styles-schema";
import type { SurfaceParams } from "@/renderers/tiles/tiles";

const mocks = vi.hoisted(() => ({ described: new Map<string, SurfaceParams | null>() }));
vi.mock("@/components/layers", () => ({ Layers: { isOn: () => true } }));
vi.mock("@/renderers/tiles/tiles", () => ({
  Tiles: {
    show: (_id: string, _layer: string, describe: () => SurfaceParams | null) => {
      const params = describe();
      if (params) mocks.described.set(params.group.id, params);
      return params !== null;
    },
    hide: () => {}
  }
}));
// jsdom does not compute the style attributes stand for
vi.mock("@/renderers/tiles/line-style", () => ({
  getLineStyle: (element: Element) => ({
    stroke: element.getAttribute("stroke"),
    width: Number(element.getAttribute("stroke-width"))
  })
}));
const square = (x: number, y: number, size: number) => `M${x},${y}h${size}v${size}h${-size}Z`;
vi.mock("@/renderers/draw-landmass", () => ({
  getFeatureShapes: (features: { i: number; vertices: number[] }[]) =>
    features.map(({ i, vertices }) => {
      const [[x, y], [right]] = [pack.vertices.p[vertices[0]], pack.vertices.p[vertices[1]]];
      return [`feature:${i}`, square(x, y, right - x)];
    }),
  getLandShapes: () => [["feature:9", square(0, 0, 200)]],
  getWaterCover: (fill: string) => [{ fill }]
}));

import { drawLakes } from "./draw-lakes";

const layer = { getEl: () => document.getElementById("lakes") } as unknown as Layer;

beforeEach(() => {
  mocks.described.clear();
  document.body.innerHTML = /* html */ `<svg xmlns="http://www.w3.org/2000/svg"><defs id="deftemp"></defs>
    <g id="lakes"><g id="freshwater" fill="#a6c1fd" stroke="#5f799d" stroke-width="0.7"></g><g id="salt"></g></g></svg>`;
  vi.stubGlobal("styles", stylesSchema.parse(defaults));
  vi.stubGlobal("grid", { spacing: 8 });
  vi.stubGlobal("options", { map: { seed: "lakes" } });
  const p: [number, number][] = [];
  const feature = (i: number, x: number, y: number, size: number, rest: object) => {
    const first = p.push([x, y], [x + size, y], [x + size, y + size], [x, y + size]) - 4;
    return { i, vertices: [first, first + 1, first + 2, first + 3], ...rest };
  };
  const [lake, island] = [
    { type: "lake", group: "freshwater" },
    { type: "island", land: true, subtype: "lake_island" }
  ];
  const features = [
    { i: 0, type: "ocean" },
    feature(1, 60, 60, 20, lake), // on the island of the lake after it
    feature(2, 0, 0, 120, lake),
    feature(3, 50, 50, 40, island),
    feature(4, 150, 150, 10, island) // of a lake in another group
  ];
  vi.stubGlobal("pack", { features, vertices: { p } });
});

afterEach(() => vi.unstubAllGlobals());

test("a plain group fills and outlines each lake in turn", () => {
  drawLakes(layer);
  const { ops } = mocks.described.get("freshwater")!;
  expect(ops.map(op => Object.keys(op)[1] ?? "mask")).toEqual(["fill", "stroke", "fill", "stroke", "mask"]);
  expect(ops.some(op => "under" in op || "cut" in op)).toBe(false);
});

test("the ripples of an outer lake come first, each cut by its shore and its islands, and the lakes go under them", () => {
  const { options } = styles.lakes.groups.freshwater;
  Object.assign(options, { embellishment: "ripples", color: "#123456", width: 0.4, opacity: 0.6, halo: 0.5 });
  drawLakes(layer);

  const { ops, shapes, hit } = mocks.described.get("freshwater")!;
  const gap = (shape: string, width: number) => ({ shape, stroke: "#000", width, join: "round", cut: true });
  expect(ops.slice(0, 6)).toEqual([
    expect.objectContaining({ shape: "ripples:2", stroke: "#123456", width: 0.4 }),
    gap("feature:2", 8),
    { shape: "feature:3", fill: "#000", rule: "nonzero", cut: true },
    gap("feature:3", 8),
    expect.objectContaining({ shape: "ripples:1", stroke: "#123456" }),
    gap("feature:1", 5)
  ]);
  expect(ops[6]).toMatchObject({ shape: "feature:1", under: true });
  expect(ops[8]).toMatchObject({ shape: "feature:2", under: true });
  expect(new Map(shapes).get("ripples:2")).toBe(document.querySelectorAll("#freshwater path")[1].getAttribute("d"));
  expect(hit).toBe("fill");
});
