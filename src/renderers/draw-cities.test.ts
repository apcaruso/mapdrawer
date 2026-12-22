// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Layer } from "@/components/layers";
import { setViewportSize, setViewportTransform } from "@/components/viewport";
import { ViewportLayers } from "@/renderers/viewport/viewport-renderer";

const mocks = vi.hoisted(() => ({ shown: [] as SurfaceParams[], hidden: 0, read: [] as number[] }));
vi.mock("@/components/layers", () => ({ Layers: {} }));
vi.mock("./draw-landmass", () => ({ getLandShapes: () => [], getLandCover: () => [] }));
vi.mock("./draw-rivers", () => ({
  getRiverShapes: () => [],
  getRiverShape: (river: { id: string }) => [river.id, "M0,0"]
}));
vi.mock("./city-sites", () => ({
  getCityBox: ({ x, y }: { x: number; y: number }) => ({ x0: x - 1, y0: y - 1, x1: x + 1, y1: y + 1 }),
  createSiteReader:
    () =>
    ({ i, seed }: { i: number; seed: number }) => {
      mocks.read.push(i);
      return { site: { seed }, rivers: i === 1 ? [{ id: "river1" }] : [] };
    }
}));
vi.mock("@/renderers/tiles/tiles", () => ({
  Tiles: {
    show: (_id: string, _layer: string, describe: () => SurfaceParams) => mocks.shown.push(describe()),
    setShape: () => {},
    hide: () => mocks.hidden++
  }
}));

import "@/generators/styles";
import { getCityRadius, getCityReach } from "@/generators/city-generator";
import { drawCities, findCityAt, getShownCity, redrawCity, removeCities } from "./draw-cities";
import type { SurfaceParams } from "./tiles/tiles";

const layer = { getEl: () => document.getElementById("cities") } as unknown as Layer;
const view = (scale: number, x: number, y: number) => {
  setViewportTransform(scale, 500 - x * scale, 250 - y * scale);
  ViewportLayers.renderNow();
  vi.runAllTimers();
};
const getCities = () => [...mocks.shown.at(-1)!.shapes].map(([id]) => id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "requestIdleCallback"] });
  document.body.innerHTML = /* html */ `<svg><g id="icons"></g><g id="cities"></g></svg>`;
  setViewportSize(1000, 500);
  removeCities();
  Object.assign(mocks, { shown: [], hidden: 0, read: [] });
  options.map.units.population = { scale: 1000, urbanization: { rate: 1, density: 10 } } as never;
  Object.assign(options.map.units.distance, { unit: "km", scale: 5 });
  const burgs = [
    {},
    { i: 1, x: 50, y: 50, population: 30 },
    { i: 2, x: 52, y: 50, population: 0.2 },
    { i: 3, x: 90, y: 50, population: 30 },
    { i: 4, x: 51, y: 50, population: 30, removed: true }
  ];
  Object.assign(globalThis, { TIME: false, pack: { burgs } });
});
afterEach(() => vi.useRealTimers());

test("reads the cities in view, once they are large enough to be seen", () => {
  drawCities(layer);
  view(10, 50, 50);
  expect(mocks.shown).toHaveLength(0);
  view(100, 50, 50);
  expect(getCities()).toEqual(["city:1", "river1"]);
  view(1500, 52, 50);
  expect(getCities()).toEqual(["city:1", "city:2", "river1"]);
  view(100, 90, 50);
  expect(getCities()).toEqual(["city:1", "city:2", "city:3", "river1"]);
  view(100, 50, 50);
  expect(mocks.read).toEqual([1, 2, 3]);
});

test("reads them again after an edit, and lets the icons know who shows the city", () => {
  drawCities(layer);
  view(100, 50, 50);
  expect(document.getElementById("icons")!.hasAttribute("data-planned")).toBe(true);
  drawCities(layer);
  vi.runAllTimers();
  expect(mocks.read).toEqual([1, 1]);
  removeCities();
  expect(document.getElementById("icons")!.hasAttribute("data-planned")).toBe(false);
  view(200, 90, 50);
  expect(mocks.read).toEqual([1, 1]);
});

test("draws a city anew once something is drawn in it, and reads its land again only when it needs more", () => {
  drawCities(layer);
  view(100, 50, 50);
  const burg = pack.burgs[1];
  const { key, reach } = getShownCity(1)!;
  Object.assign(getShownCity(1)!, { reach: getCityReach(30000) / 5000 });
  mocks.read = [];

  burg.sketch = { radius: getCityRadius(30000), wards: [{ kind: "park", x: 90, y: 0 }] };
  redrawCity(burg);
  expect(mocks.read).toEqual([]);
  expect(getShownCity(1)!.site.sketch).toBe(burg.sketch);
  expect(getShownCity(1)!.key).not.toBe(key);
  expect([...mocks.shown.at(-1)!.shapes][0][1]).toBe(getShownCity(1));

  burg.sketch = { radius: getCityRadius(30000), wards: [{ kind: "park", x: 9000, y: 0 }] };
  redrawCity(burg);
  expect(mocks.read).toEqual([1]);
  expect(reach).toBe(1);
});

test("finds the city at a point of the map, while its houses are to be seen", () => {
  drawCities(layer);
  view(100, 50, 50);
  expect(findCityAt(50.1, 50)).toBe(1);
  expect(findCityAt(50.9, 50)).toBeUndefined();
  view(5, 50, 50);
  expect(findCityAt(50.1, 50)).toBeUndefined();
});
