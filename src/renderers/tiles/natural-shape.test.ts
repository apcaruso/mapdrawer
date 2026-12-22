import { describe, expect, it } from "vitest";
import { traceArea, traceLine } from "./local-path";
import {
  BEND_REACH,
  COURSE_STEP,
  getCoastWalk,
  getCourseTrack,
  getPullsChange,
  getRiverPull,
  isSameNatural,
  traceRiver
} from "./natural-shape";
import { type Box, getTrack, pad } from "./path-geometry";
import type { Port } from "./waterfront";

const map = { width: 100, height: 100 };
const coast = getTrack("M10,10C30,14,50,6,70,10L90,40C70,60,60,80,50,90L12,70Z")!;

/** a pen that writes down where each step ends, in map units */
function createPen({ x0, y0 }: Box, density: number) {
  const rings: [number, number][][] = [];
  const add = (x: number, y: number) => void rings.at(-1)!.push([x0 + x / density, y0 + y / density]);
  const pen = {
    moveTo: (x: number, y: number) => {
      rings.push([]);
      add(x, y);
    },
    lineTo: add,
    bezierCurveTo: (_a: number, _b: number, _c: number, _d: number, x: number, y: number) => add(x, y),
    closePath: () => {}
  };
  return { rings, pen };
}

function followCoast(box: Box, density: number, track = coast, ports?: Port[]): [number, number][] {
  const { rings, pen } = createPen(box, density);
  const frame = { x: box.x0, y: box.y0, density, map };
  traceLine(track, box, frame, pen, getCoastWalk(frame, ports));
  return rings.flat();
}

const isIn = ({ x0, y0, x1, y1 }: Box, [x, y]: [number, number]): boolean => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const toKeys = (points: [number, number][]) => new Set(points.map(([x, y]) => `${x.toFixed(6)},${y.toFixed(6)}`));

/** points along the path as it is drawn from afar */
const path = Array.from({ length: coast.pieces.length / 8 }, (_, piece) => {
  const p = coast.pieces.subarray(piece * 8, piece * 8 + 8);
  return Array.from({ length: 4001 }, (_, i): [number, number] => {
    const t = i / 4000;
    if (Number.isNaN(p[2])) return [p[0] + (p[6] - p[0]) * t, p[1] + (p[7] - p[1]) * t];
    const [a, b, c, d] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
    return [a * p[0] + b * p[2] + c * p[4] + d * p[6], a * p[1] + b * p[3] + c * p[5] + d * p[7]];
  });
}).flat();
const getStray = ([x, y]: [number, number]) => path.reduce((m, [px, py]) => Math.min(m, Math.hypot(x - px, y - py)), 9);

describe("a coast up close", () => {
  const box = { x0: 48, y0: 6, x1: 52, y1: 10 };

  it("is bent, and never further from its path than it may", () => {
    const strays = followCoast({ x0: 30, y0: 0, x1: 70, y1: 15 }, 64).map(getStray);
    expect(strays.length).toBeGreaterThan(200);
    expect(Math.max(...strays)).toBeGreaterThan(0.02);
    expect(Math.max(...strays)).toBeLessThanOrEqual(BEND_REACH + 0.01); // the points of the path are that far apart
  });

  it("is the same on every tile that shows it", () => {
    const [left, right] = [followCoast({ ...box, x1: 50.5 }, 256), followCoast({ ...box, x0: 49.5 }, 256)];
    const shared = { ...box, x0: 49.6, x1: 50.4 };
    const seen = toKeys(left.filter(point => isIn(shared, point)));
    expect(seen.size).toBeGreaterThan(20);
    expect(toKeys(right.filter(point => isIn(shared, point)))).toEqual(seen);
  });

  it("only gains detail from one level to the next", () => {
    const finer = toKeys(followCoast(box, 512));
    const coarse = [...toKeys(followCoast(box, 256))];
    expect(finer.size).toBeGreaterThan(coarse.length * 1.5);
    expect(coarse.filter(key => !finer.has(key)).length).toBeLessThan(4); // at the edges of the box
  });

  it("shows what it does an hour later: nothing of it is drawn by lot", () => {
    expect(followCoast(box, 256)).toEqual(followCoast(box, 256));
  });

  it("fills a tile its bends reach, and stays straight along the edge of the map", () => {
    const corner = getTrack("M0,0L50,0L50,30L0,30Z")!;
    const along = followCoast({ x0: 10, y0: -1, x1: 14, y1: 1 }, 256, corner);
    expect(along.every(([, y]) => y === 0)).toBe(true);
    const bent = followCoast({ x0: 10, y0: 29, x1: 14, y1: 31 }, 256, corner);
    expect(new Set(bent.map(([, y]) => y)).size).toBeGreaterThan(20);

    const inside = { x0: 20, y0: 10, x1: 21, y1: 11 };
    const { rings, pen } = createPen(inside, 256);
    const frame = { x: 20, y: 10, density: 256, map };
    traceArea(corner, inside, frame, pen, getCoastWalk(frame));
    const [xs, ys] = [rings[0].map(([x]) => x), rings[0].map(([, y]) => y)];
    expect([Math.min(...xs) < 20, Math.max(...xs) > 21, Math.min(...ys) < 10, Math.max(...ys) > 11]).toEqual(
      Array(4).fill(true)
    );
  });
});

describe("a river up close", () => {
  const points = [
    [10, 50],
    [20, 52],
    [30, 50],
    [40, 49]
  ];
  const course = Float64Array.from(points.flatMap(([x, y]) => [x, y, 0.5, 0.05]));
  const track = getCourseTrack(course)!;
  const box = { x0: 24, y0: 48, x1: 26, y1: 54 };

  /** how much of a line across the river is water */
  function getWidth(density: number): number {
    const { rings, pen } = createPen(box, density);
    traceRiver(course, track, box, { x: box.x0, y: box.y0, density, map }, pen);
    const near = rings[0].filter(([x]) => Math.abs(x - 25) < 0.3).map(([, y]) => y);
    return Math.max(...near) - Math.min(...near);
  }

  it("goes from the width it is drawn with to the real one", () => {
    expect(getWidth(32)).toBeGreaterThan(0.85);
    const middle = getWidth(128);
    expect(middle).toBeLessThan(0.6);
    expect(middle).toBeGreaterThan(0.2);
    expect(getWidth(1024)).toBeLessThan(0.25); // a tenth of a unit, and how far it runs up or down along the stretch
  });

  it("has a piece of its course for each point but the last", () => {
    expect(track.pieces.length / 8).toBe(course.length / COURSE_STEP - 1);
  });

  it("is not on a tile it does not pass", () => {
    const away = { x0: 24, y0: 60, x1: 26, y1: 62 };
    const { rings, pen } = createPen(away, 256);
    expect(traceRiver(course, track, away, { x: 24, y: 60, density: 256, map }, pen)).toBe(false);
    expect(rings).toEqual([]);
  });
});

describe("the water by a burg", () => {
  const port: Port = { x: 50, y: 8.6, gap: 0.03, radius: 0.08 }; // the coast passes above it
  const around = pad({ x0: port.x, y0: port.y, x1: port.x, y1: port.y }, 1.5);
  const getFar = (points: [number, number][]) =>
    Math.min(...points.map(([x, y]) => Math.hypot(x - port.x, y - port.y)));

  it("comes as near as it is to be, and no nearer", () => {
    expect(getFar(followCoast(around, 1024))).toBeGreaterThan(0.2);
    for (const density of [64, 1024]) {
      const far = getFar(followCoast(around, density, coast, [port]));
      expect(far).toBeGreaterThan(port.gap - 0.02);
      expect(far).toBeLessThan(port.gap + 0.05);
    }
  });

  it("is led there alike on every tile, and stays where it was farther away", () => {
    const [left, right] = [
      followCoast({ ...around, x1: 50.1 }, 256, coast, [port]),
      followCoast({ ...around, x0: 49.9 }, 256, coast, [port])
    ];
    const shared = { ...around, x0: 49.92, x1: 50.08 };
    const seen = toKeys(left.filter(point => isIn(shared, point)));
    expect(seen.size).toBeGreaterThan(5);
    expect(toKeys(right.filter(point => isIn(shared, point)))).toEqual(seen);

    const away = { x0: 30, y0: 5, x1: 34, y1: 15 };
    expect(toKeys(followCoast(away, 256, coast, [port]))).toEqual(toKeys(followCoast(away, 256)));
  });

  it("stays where it is for a burg too far from it", () => {
    const inland = { ...port, y: 12 };
    expect(followCoast(around, 256, coast, [inland])).toEqual(followCoast(around, 256));
  });

  it("is a river whose near bank keeps to the burg, however wide it is drawn", () => {
    const course = Float64Array.from(
      [
        [40, 50],
        [50, 50],
        [60, 50]
      ].flatMap(([x, y]) => [x, y, 0.3, 0.02])
    );
    const track = getCourseTrack(course)!;
    const town: Port = { x: 50.5, y: 50.45, gap: 0.05, radius: 0.1 };
    const pull = getRiverPull(course, track, town)!;
    expect(pull.real).toBeCloseTo(0.02, 5);
    const box = pad({ x0: town.x, y0: town.y, x1: town.x, y1: town.y }, 1);
    for (const density of [128, 512, 2048]) {
      const { rings, pen } = createPen(box, density);
      traceRiver(course, track, box, { x: box.x0, y: box.y0, density, map }, pen, [pull]);
      const far = Math.min(...rings.flat().map(([x, y]) => Math.hypot(x - town.x, y - town.y)));
      expect(Math.abs(far - town.gap)).toBeLessThan(0.05);
    }
    expect(getRiverPull(course, track, { ...town, y: 53 })).toBeNull();
  });

  it("changes where a burg does", () => {
    const [before, after] = [
      { d: "M0,0", ports: [port] },
      { d: "M0,0", ports: [port, { ...port, x: 80 }] }
    ];
    expect(isSameNatural(before, { d: "M0,0", ports: [{ ...port }] })).toBe(true);
    expect(isSameNatural(before, after)).toBe(false);
    expect(getPullsChange(before, before)).toBeNull();
    const { x0, x1 } = getPullsChange(before, after)!;
    expect([x0 > 70, x0 < 80, x1 > 80]).toEqual([true, true, true]);
  });
});
