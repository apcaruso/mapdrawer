// @vitest-environment jsdom
import { beforeEach, expect, test } from "vitest";
import { getDeepestZoom } from "./canvas";

const setMap = (scale: number, unit: string, width = 1440) => {
  const units = { distance: { scale, unit } };
  globalThis.options = { map: { graph: { width, height: 900 }, units } } as typeof options;
};

beforeEach(() => setMap(3, "mi"));

test("a map is zoomed in down to a metre a pixel", () => {
  expect(getDeepestZoom()).toBe(4828);
  setMap(2, "km");
  expect(getDeepestZoom()).toBe(2000);
  setMap(0.001, "km");
  expect(getDeepestZoom()).toBe(20); // the map of a village goes as deep as any did
});

test("and no deeper than a browser draws without trembling", () => {
  setMap(100, "km");
  expect(getDeepestZoom()).toBe(Math.floor(2 ** 23 / 1440));
  setMap(100, "km", 8192);
  expect(getDeepestZoom()).toBe(1024);
});
