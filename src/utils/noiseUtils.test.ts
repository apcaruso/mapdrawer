import { describe, expect, it } from "vitest";
import { getHills, getNoise, getRoughNoise, seedOf, toShare } from "./noiseUtils";

const places = Array.from({ length: 2000 }, (_, i) => [toShare(i) * 400 - 200, toShare(i + 5000) * 400 - 200]);
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

describe("place noise", () => {
  it("tells whoever asks the same about a place, and something else for another seed", () => {
    for (const noise of [getNoise, getHills]) {
      expect(noise(7, 12.3, -4.5)).toBe(noise(7, 12.3, -4.5));
      expect(noise(7, 12.3, -4.5)).not.toBe(noise(8, 12.3, -4.5));
    }
    expect(seedOf(1, 2, 3)).not.toBe(seedOf(1, 3, 2));
  });

  it("spreads over its range, evenly around the middle", () => {
    const rough = places.map(([x, y]) => getRoughNoise(3, x, y, [40, 20, 10]));
    expect(Math.min(...rough)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...rough)).toBeLessThanOrEqual(1);
    expect(mean(rough)).toBeCloseTo(0.5, 1);
    expect(rough.filter(value => value < 0.25).length).toBeGreaterThan(places.length / 20);

    const hills = places.map(([x, y]) => getHills(3, x / 10, y / 10));
    expect(Math.max(...hills.map(Math.abs))).toBeLessThan(1);
    expect(mean(hills)).toBeCloseTo(0, 1);
  });

  it("moves only a little when finer detail comes in", () => {
    const waves = [40, 20, 10, 5, 2];
    const moves = places.map(([x, y]) => Math.abs(getRoughNoise(3, x, y, waves, 8) - getRoughNoise(3, x, y, waves)));
    expect(getRoughNoise(3, 1, 2, waves, 1)).toBe(getRoughNoise(3, 1, 2, waves));
    expect(mean(moves)).toBeGreaterThan(0);
    expect(mean(moves)).toBeLessThan(0.1);
  });

  it("changes little from a place to the next one, across the lines of its grid too", () => {
    for (const noise of [getNoise, getHills]) {
      for (const [x, y] of [...places.slice(0, 200), [3, 3], [-1, 0]]) {
        expect(Math.abs(noise(5, x + 1e-4, y) - noise(5, x - 1e-4, y))).toBeLessThan(1e-3);
      }
    }
  });
});
