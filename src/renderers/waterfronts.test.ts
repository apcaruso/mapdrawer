import { beforeEach, expect, test } from "vitest";
import { getPorts, getRiverPulls } from "./waterfronts";

beforeEach(() => {
  options.map.units.population = { scale: 1000, urbanization: { rate: 1, density: 10 } } as never;
  Object.assign(options.map.units.distance, { unit: "km", scale: 5 });
  // cells: 0 the sea, 1 and 2 on its shore, 3 by a lake (4), 5 inland
  const cells = { haven: [0, 6, 6, 4, 0, 0, 0], f: [1, 2, 2, 2, 3, 2, 1], burg: [], r: [0, 0, 0, 0, 0, 7, 0] };
  const features = [0, { i: 1, type: "ocean" }, { i: 2, type: "island" }, { i: 3, type: "lake" }];
  const burgs = [
    {},
    { i: 1, x: 10, y: 10, cell: 1, port: 1, population: 5 },
    { i: 2, x: 20, y: 10, cell: 2, port: 0, population: 5 },
    { i: 3, x: 30, y: 10, cell: 3, port: 1, population: 5 }, // trades by the sea its lake flows into
    { i: 4, x: 40, y: 10.3, cell: 5, port: 1, population: 5 }, // on a river
    { i: 5, x: 50, y: 10, cell: 1, port: 1, population: 5, removed: true }
  ];
  Object.assign(globalThis, { pack: { cells, features, burgs } });
});

test("a port has the outline of its own water led to it", () => {
  const ports = getPorts();
  expect([...ports.keys()].sort()).toEqual([2, 3]);
  expect(ports.get(2)!.map(({ x }) => x)).toEqual([10]);
  expect(ports.get(3)!.map(({ x }) => x)).toEqual([30]);
  const [{ gap, radius }] = ports.get(2)!;
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(radius);
});

test("a river is led to its burg, and the ones that pass there along with it", () => {
  const createRiver = (id: string, y: number) => {
    const points = [[36, y], [40, y], [44, y]]; // biome-ignore format: a line
    const course = Float64Array.from(points.flatMap(([x, y]) => [x, y, 0.2, 0.01]));
    return { id, course, x0: 36, y0: y - 0.2, x1: 44, y1: y + 0.2 };
  };
  const [river, tributary, far] = [createRiver("river7", 10), createRiver("river8", 9.8), createRiver("river9", 30)];
  const getPulls = getRiverPulls([river, tributary, far]);
  expect(getPulls(river)).toHaveLength(1);
  expect(getPulls(river)[0].toY).toBeGreaterThan(0.9);
  expect(getPulls(tributary)).toEqual(getPulls(river));
  expect(getPulls(far)).toEqual([]);
});
