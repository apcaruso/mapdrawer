import { describe, expect, it, vi } from "vitest";
import type { ReliefField } from "./relief-field";
import { getLight, getShade, paintShade } from "./shade-painter";
import type { Canvas2D } from "./tile-painter";

const COLUMNS = 120;

/** a field of hills, with the sea to the left of the middle */
function makeField(): ReliefField {
  const [heights, rough] = [new Float32Array(COLUMNS * COLUMNS), new Uint8Array(COLUMNS * COLUMNS)];
  for (let i = 0; i < heights.length; i++) {
    const [c, r] = [i % COLUMNS, Math.floor(i / COLUMNS)];
    if (c < 60) continue;
    heights[i] = 4 * Math.sin(c / 5) * Math.cos(r / 7);
    rough[i] = 200;
  }
  return { heights, rough, columns: COLUMNS, rows: COLUMNS, step: 2, seed: 3 };
}

const field = makeField();

describe("getLight", () => {
  it("tells the slopes in the sun from the ones in the shade", () => {
    expect(getLight(0, 0)).toBeCloseTo(0, 10);
    expect(getLight(0.5, 0.5)).toBeGreaterThan(0.1); // rises to the lower right: it faces the sun
    expect(getLight(-0.5, -0.5)).toBeLessThan(-0.1);
  });
});

describe("getShade", () => {
  const points = { x0: 120, y0: 40, gap: 0.25, width: 40, height: 30 };
  const read = (pixels: Uint8ClampedArray, width: number, i: number, j: number) =>
    Array.from(pixels.slice((j * width + i) * 4, (j * width + i) * 4 + 4));

  it("is the same at a place whatever part of the map is asked for, so that tiles have no seams", () => {
    const [part, other] = [getShade(field, points, 1), getShade(field, { ...points, x0: 125, width: 20 }, 1)];
    for (const [i, j] of [
      [0, 0],
      [7, 12],
      [19, 29]
    ])
      expect(read(other, 20, i, j)).toEqual(read(part, 40, i + 20, j));
  });

  it("is fainter the weaker it is asked for", () => {
    const [full, half] = [getShade(field, points, 1), getShade(field, points, 0.5)];
    const sum = (pixels: Uint8ClampedArray) => pixels.reduce((all, value, i) => (i % 4 === 3 ? all + value : all), 0);
    expect(sum(full)).toBeGreaterThan(1000);
    expect(sum(half) / sum(full)).toBeCloseTo(0.5, 1);
  });

  it("has no edge where the ridges of rugged land begin", () => {
    const heights = new Float32Array(COLUMNS * COLUMNS);
    const rough = Uint8Array.from(heights, (_, i) => Math.max(0, (i % COLUMNS) - 60)); // from the middle on, slowly more
    // far up close: a step a hundredth of a unit high would be a cliff between two points
    const pixels = getShade({ ...field, heights, rough }, { x0: 100, y0: 40, gap: 0.002, width: 6000, height: 1 }, 1);
    const solid = pixels.filter((_, i) => i % 4 === 3);
    let steepest = 0;
    for (let i = 1; i < solid.length; i++) steepest = Math.max(steepest, Math.abs(solid[i] - solid[i - 1]));
    expect(steepest).toBeLessThan(8);
  });

  it("shows nothing at sea", () => {
    const pixels = getShade(field, { ...points, x0: 10 }, 1);
    expect(pixels.every((value, i) => i % 4 !== 3 || value === 0)).toBe(true);
  });
});

describe("paintShade", () => {
  const paint = (x0: number, strength = 1) => {
    const canvas = { drawImage: vi.fn() };
    const frame = { x: x0, y: 40, density: 4 };
    const box = { x0, y0: 40, x1: x0 + 20, y1: 60 };
    const op = { relief: "relief", strength };
    const isPainted = paintShade(canvas as unknown as Canvas2D, field, op, box, frame, () => ({}) as ImageBitmap);
    return { isPainted, calls: canvas.drawImage.mock.calls };
  };

  it("lays one picture that covers the part asked for", () => {
    const { isPainted, calls } = paint(150);
    expect(isPainted).toBe(true);
    expect(calls).toHaveLength(1);
    const [, x, y, width, height] = calls[0];
    expect(Math.max(x, y)).toBeLessThanOrEqual(0);
    expect(Math.min(x + width, y + height)).toBeGreaterThanOrEqual(80);
  });

  it("leaves the open sea and a shade of no strength alone", () => {
    expect(paint(20)).toEqual({ isPainted: false, calls: [] });
    expect(paint(150, 0)).toEqual({ isPainted: false, calls: [] });
  });
});
