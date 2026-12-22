// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";
import type { Layer } from "@/components/layers";
import { setViewportSize, setViewportTransform } from "@/components/viewport";
import { ViewportLayers } from "@/renderers/viewport/viewport-renderer";

const mocks = vi.hoisted(() => ({ shown: [] as SurfaceParams[], hidden: 0, isShaded: false, areas: "" }));
vi.mock("@/components/layers", () => ({ Layers: { isOn: (id: string) => id === mocks.areas } }));
vi.mock("./draw-relief", () => ({ isReliefShaded: () => mocks.isShaded }));
vi.mock("@/renderers/draw-landmass", () => ({
  getLandShapes: () => [["feature:1", "M0,0H9V9Z"]],
  getLandCover: (fill: string) => [{ shape: "feature:1", fill }]
}));
vi.mock("@/renderers/tiles/tiles", () => ({
  Tiles: {
    show: (_id: string, _layer: string, describe: () => SurfaceParams) => mocks.shown.push(describe()),
    hide: () => mocks.hidden++
  }
}));

import "@/generators/styles";
import { getMetersInMapUnit } from "@/utils/unitUtils";
import { drawCountryside, removeCountryside } from "./draw-countryside";
import { CELL_STEP, type Countryside, TOWN_STEP, WATER } from "./tiles/countryside";
import type { SurfaceParams } from "./tiles/tiles";

const layer = { getEl: () => document.getElementById("countryside") } as unknown as Layer;
const zoom = (scale: number) => {
  setViewportTransform(scale, 0, 0);
  ViewportLayers.renderNow();
};
const readCountry = () => new Map(mocks.shown.at(-1)!.shapes).get("country") as Countryside;

beforeEach(() => {
  document.body.innerHTML = /* html */ `<svg><g id="viewbox"><g id="countryside"></g></g></svg>`;
  Object.assign(mocks, { shown: [], hidden: 0, isShaded: false, areas: "" });
  setViewportSize(1000, 500);
  removeCountryside();
  zoom(1);

  const cells = {
    i: [0, 1, 2, 3],
    p: [[0, 0], [10, 0], [0, 10], [10, 10]], // biome-ignore format: a grid
    h: [10, 30, 30, 90],
    biome: [0, 1, 2, 2],
    pop: [0, 10, 0, 0],
    area: [100, 100, 100, 100]
  };
  const biomes = [
    { icons: [], iconsDensity: 0 },
    { icons: ["grass"], iconsDensity: 100 },
    { icons: ["deciduous", "conifer"], iconsDensity: 150 }
  ];
  const burgs = [{}, { i: 1, x: 10, y: 0, population: 12 }, { i: 2, x: 5, y: 5, population: 5, removed: true }];
  Object.assign(globalThis, { TIME: false, pack: { cells, biomes, burgs }, grid: { points: { length: 4 } } });
});

test("reads the cells only once the view is close enough to show them, and once per draw", () => {
  drawCountryside(layer);
  zoom(4);
  expect(mocks.shown).toHaveLength(0);
  zoom(100);
  expect(mocks.shown).toHaveLength(1);
  zoom(200);
  expect(mocks.shown).toHaveLength(1);
  drawCountryside(layer);
  expect(mocks.shown).toHaveLength(2);
});

test("a layer turned off before the view came close is not drawn when it does", () => {
  drawCountryside(layer);
  removeCountryside();
  zoom(100);
  expect(mocks.shown).toHaveLength(0);
});

test("tells the woods of a biome, the fields of the people and the height of the land", () => {
  zoom(100);
  drawCountryside(layer);
  const { cells, towns } = readCountry();
  const [sea, farmed, wooded, peak] = [0, 1, 2, 3].map(index =>
    Array.from(cells.slice(index * CELL_STEP + 2, (index + 1) * CELL_STEP))
  );
  expect(sea).toEqual([0, 0, WATER]);
  expect(farmed[0]).toBe(0);
  expect(farmed[1]).toBeGreaterThan(0.4);
  expect(wooded).toEqual([1, 0, 0.125]);
  expect(peak[0]).toBeLessThan(0.5); // over the tree line

  expect(towns).toHaveLength(TOWN_STEP); // the removed burg has no houses
  const people = 12 * options.map.units.population.scale * options.map.units.population.urbanization.rate;
  const hectares = (Math.PI * (towns[2] * getMetersInMapUnit()) ** 2) / 10000;
  expect(people / hectares).toBeCloseTo(120);
});

test("is painted on the land and deep in the map alone", () => {
  zoom(100);
  drawCountryside(layer);
  const { ops, masked, from } = mocks.shown[0];
  expect(ops.map(op => "country" in op)).toEqual([true]);
  expect(masked).toBeFalsy(); // the group has the mask
  expect(from).toBeGreaterThan(5);
});

test("is faint where the map tells areas by their colors", () => {
  zoom(100);
  drawCountryside(layer);
  const { getOpacity } = mocks.shown[0];
  expect(getOpacity!()).toBe(1);
  for (const areas of ["states", "provinces", "cultures", "religions"]) {
    mocks.areas = areas;
    expect(getOpacity!()).toBeLessThan(0.6);
  }
});

test("leaves the shade of the hills to the relief where that shows it", () => {
  zoom(100);
  drawCountryside(layer);
  mocks.isShaded = true;
  drawCountryside(layer);
  const shades = mocks.shown.map(({ ops }) => (ops[0] as { shade: number }).shade);
  expect(shades).toEqual([styles.countryside.options.shade, 0]);
});
