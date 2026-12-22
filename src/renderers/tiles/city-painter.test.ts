import { describe, expect, it } from "vitest";
import type { CitySite } from "@/generators/city-generator";
import { type City, type CityOp, getPlanShare, paintCity } from "./city-painter";
import type { Canvas2D } from "./tile-painter";

const look = {
  ground: "ground",
  streets: "streets",
  yards: "yards",
  roofs: ["roof 1", "roof 2"],
  walls: "walls",
  landmarks: "landmarks",
  trees: "trees",
  wood: "wood"
};
const site: CitySite = {
  seed: 3,
  people: 6000,
  hasPort: true,
  hasTemple: true,
  hasWalls: true,
  roads: [[[0, 0], [-2000, 0]]], // biome-ignore format: a line
  shores: [{ rings: [[[-5000, -5000], [250, -5000], [250, 5000], [-5000, 5000]]] }] // biome-ignore format: a ring
};
const METER = 1 / 5000;
const city: City = { x: 100, y: 100, reach: 0.25, meter: METER, key: "city", site };

/** the colours painted on a tile, and where on the map */
function paint(level: number, column: number, row: number, part: CityOp["part"] = "ground") {
  const density = 2 ** level;
  const span = 512 / density;
  const frame = { x: column * span, y: row * span, density, map: { width: 200, height: 200 } };
  const points = new Map<string, string[]>();
  const alphas: number[] = [];
  const write = (path: unknown, color: string, alpha: number) => {
    alphas.push(alpha);
    const list = points.get(color) ?? [];
    points.set(color, list);
    for (const [x, y] of (path as { points: [number, number][] }).points)
      list.push(`${(frame.x + x / density).toFixed(6)} ${(frame.y + y / density).toFixed(6)}`);
  };
  const canvas = {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    setLineDash: () => {},
    fill: (path: unknown) => write(path, canvas.fillStyle, canvas.globalAlpha),
    stroke: (path: unknown) => write(path, canvas.strokeStyle, canvas.globalAlpha)
  };
  const createPath = () => {
    const points: [number, number][] = [];
    const add = (x: number, y: number) => void points.push([x, y]);
    return { points, moveTo: add, lineTo: add } as unknown as Path2D;
  };
  const box = { x0: frame.x, y0: frame.y, x1: frame.x + span, y1: frame.y + span };
  const isPainted = paintCity(
    canvas as unknown as Canvas2D,
    city,
    { city: "city", part, ...look },
    box,
    frame,
    createPath
  );
  const count = (color: string) => points.get(color)?.length ?? 0;
  return { isPainted, points, count, alphas };
}
const at = (level: number, place: number) => Math.floor((place * 2 ** level) / 512);
const paintMiddle = (level: number, part?: CityOp["part"]) => paint(level, at(level, 99.99), at(level, 99.99), part);

describe("paintCity", () => {
  it("shows nothing of a city too small to be seen, nor of one that is not there", () => {
    expect(paintMiddle(6).isPainted).toBe(false);
    expect(paint(9, at(9, 100) + 1, at(9, 100)).isPainted).toBe(false);
  });

  it("comes in slowly, in place of the icon", () => {
    expect([getPlanShare(5), getPlanShare(40)]).toEqual([0, 1]);
    expect(Math.max(...paintMiddle(8).alphas)).toBeLessThan(1);
    expect(Math.max(...paintMiddle(10).alphas)).toBe(1);
  });

  it("tells single houses apart only once they are large enough", () => {
    expect(paintMiddle(9).count("roof 2")).toBe(0);
    expect(paintMiddle(9).count("roof 1")).toBeGreaterThan(0);
    expect(paintMiddle(11).count("roof 2")).toBeGreaterThan(50);
  });

  it("paints piers over the water apart from the rest", () => {
    const level = 10;
    const { count } = paint(level, at(level, 100), at(level, 99.99), "water");
    expect(count("wood")).toBeGreaterThan(0);
    expect(count("yards")).toBe(0);
    expect(paint(level, at(level, 100), at(level, 99.99)).count("wood")).toBe(0);
  });

  it("paints what lies across an edge the same on both of its tiles", () => {
    for (const level of [10, 12]) {
      const [column, row] = [at(level, 100), at(level, 99.99)];
      const [left, right] = [paint(level, column - 1, row).points, paint(level, column, row).points];
      const edge = (column * 512) / 2 ** level;
      for (const color of ["roof 1", "roof 2", "yards"]) {
        const near = (points: string[] = []) =>
          points.filter(point => Math.abs(Number(point.split(" ")[0]) - edge) < 2 * METER);
        const seen = near(left.get(color)).filter(point => Math.abs(Number(point.split(" ")[1]) - 99.99) < 0.05);
        expect(seen.filter(point => !right.get(color)?.includes(point))).toEqual([]);
      }
    }
  });
});
