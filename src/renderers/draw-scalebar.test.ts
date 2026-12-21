import { beforeEach, expect, test } from "vitest";
import { getScaleBar } from "./draw-scalebar";

const setUnits = (scale: number, unit: string) => {
  globalThis.options = { map: { units: { distance: { scale, unit } } } } as typeof options;
};

beforeEach(() => setUnits(3, "mi"));

test("the bar is about as long at every scale and reads a round number", () => {
  for (const scale of [1, 3, 20, 150, 1200, 4828]) {
    const { length, total } = getScaleBar(scale, 2);
    expect(length).toBeGreaterThan(130);
    expect(length).toBeLessThan(300);
    expect(Number(String(total).replace(/0+$/, ""))).toBeLessThan(100);
  }
});

test("it counts in the small unit where the large one is longer than the bar", () => {
  expect(getScaleBar(1, 2)).toEqual({ length: 200, total: 600, unit: "mi" });
  expect(getScaleBar(4828, 1)).toMatchObject({ total: 300, unit: "ft" });
  setUnits(5, "km");
  expect(getScaleBar(5000, 1)).toEqual({ length: 100, total: 100, unit: "m" });
});
