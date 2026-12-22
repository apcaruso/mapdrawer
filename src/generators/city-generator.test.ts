import { polygonContains } from "d3";
import { describe, expect, it } from "vitest";
import { getArea, getMiddle, type Point } from "@/utils/convexUtils";
import {
  type CityPlan,
  type CitySite,
  getCityRadius,
  getCityReach,
  getCitySize,
  outlineCity,
  planCity
} from "./city-generator";
import type { CitySketch } from "./city-sketch";

const land: Point[] = [
  [-5000, -5000],
  [5000, -5000],
  [5000, 5000],
  [-5000, 5000]
];
const [NORTH, SOUTH] = [200, 260]; // banks of a river that flows from west to east
const river: Point[] = [
  [-5000, NORTH],
  [5000, NORTH],
  [5000, SOUTH],
  [-5000, SOUTH]
];
const COAST = 300; // the sea lies east of it
const shore: Point[] = [
  [-5000, -5000],
  [COAST, -5000],
  [COAST, 5000],
  [-5000, 5000]
];

const inland: CitySite = {
  seed: 7,
  people: 9000,
  hasPlaza: true,
  hasTemple: true,
  hasWalls: true,
  hasCitadel: true,
  roads: [
    [
      [0, 0],
      [3000, 200]
    ],
    [
      [0, 0],
      [-3000, 400]
    ],
    [
      [0, 0],
      [100, 3000]
    ]
  ],
  shores: []
};
const byRiver: CitySite = { ...inland, shores: [{ rings: [land] }, { rings: [river], isWater: true, isRiver: true }] };
const bySea: CitySite = { ...inland, hasPort: true, roads: [inland.roads[1]], shores: [{ rings: [shore] }] };

const getHouses = ({ wards }: CityPlan): Point[][] => wards.flatMap(({ blocks }) => blocks.flatMap(b => b.houses));
const getFar = ([x, y]: Point): number => Math.hypot(x, y);

function isIn([x, y]: Point, ring: Point[]): boolean {
  let isInside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[ax, ay], [bx, by]] = [ring[i], ring[j]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) isInside = !isInside;
  }
  return isInside;
}

describe("planCity", () => {
  it("lays a city out the same way every time, and another one another way", () => {
    expect(planCity(inland)).toEqual(planCity(inland));
    expect(planCity({ ...inland, seed: 8 })).not.toEqual(planCity(inland));
  });

  it("houses its people on about the land they take", () => {
    for (const people of [400, 2000, 9000, 30000]) {
      const plan = planCity({ ...inland, people });
      const houses = getHouses(plan);
      expect(people / houses.length).toBeGreaterThan(2);
      expect(people / houses.length).toBeLessThan(8);
      expect(houses.every(house => getArea(house) > 5)).toBe(true);
      const radius = getCityRadius(people);
      expect(houses.filter(house => getFar(getMiddle(house)) < radius * 1.3).length).toBeGreaterThan(
        houses.length * 0.7
      );
    }
  });

  it("keeps each house in its ward, whose blocks do not overlap", () => {
    for (const { ring, blocks } of planCity(inland).wards) {
      for (const block of blocks) for (const house of block.houses) expect(isIn(getMiddle(house), ring)).toBe(true);
      expect(blocks.reduce((sum, block) => sum + getArea(block.ring), 0)).toBeLessThan(getArea(ring));
    }
  });

  it("leads each road to the middle through a gate", () => {
    const { streets, gates, walls } = planCity(inland);
    expect(streets.length).toBe(3);
    expect(walls.length).toBeGreaterThan(0);
    expect(gates.length).toBe(3);
    for (const { place } of gates) {
      const nearest = streets.map(({ points }) =>
        Math.min(...points.map(([x, y]) => getFar([x - place[0], y - place[1]])))
      );
      expect(Math.min(...nearest)).toBeLessThan(1);
    }
    expect(planCity({ ...inland, hasWalls: false, hasCitadel: false }).walls).toEqual([]);
  });

  it("builds what a burg is told to have", () => {
    const getKinds = (site: CitySite) => planCity(site).landmarks.map(({ kind }) => kind);
    expect(new Set(getKinds(inland))).toEqual(new Set(["temple", "keep"]));
    expect(getKinds({ ...inland, hasTemple: false, hasCitadel: false })).toEqual([]);
  });

  it("stands on both banks of a river, dry, with bridges where the streets cross it", () => {
    const plan = planCity(byRiver);
    const corners = getHouses(plan).flat();
    expect(corners.some(([, y]) => y > SOUTH)).toBe(true);
    expect(corners.some(([, y]) => y < NORTH)).toBe(true);
    expect(corners.filter(([, y]) => y > NORTH && y < SOUTH)).toEqual([]);
    expect(plan.bridges.length).toBeGreaterThan(0);
    for (const { from, to } of plan.bridges) expect(isIn(getMiddle([from, to]), river)).toBe(true);
  });

  it("keeps to one bank when no road crosses the river", () => {
    const plan = planCity({
      ...byRiver,
      roads: [
        [
          [0, 0],
          [100, -3000]
        ]
      ]
    });
    expect(getHouses(plan).some(house => house[0][1] > SOUTH)).toBe(false);
    expect(plan.bridges).toEqual([]);
  });

  it("has a port on the sea: piers in the water, houses out of it, no wall between them", () => {
    const plan = planCity(bySea);
    expect(plan.piers.length).toBeGreaterThan(0);
    for (const pier of plan.piers) expect(Math.max(...pier.map(([x]) => x))).toBeGreaterThan(COAST + 10);
    expect(
      getHouses(plan)
        .flat()
        .every(([x]) => x < COAST)
    ).toBe(true);
    expect(plan.quays.length).toBeGreaterThan(0);
    const ends = plan.piers.map(([from, to]) => [from, to]);
    for (const [i, one] of ends.entries())
      for (const other of ends.slice(i + 1))
        for (const [x, y] of one) for (const [u, v] of other) expect(Math.hypot(x - u, y - v)).toBeGreaterThan(15);
    expect(plan.walls.flat().filter(([x]) => x > COAST)).toEqual([]);
  });

  it("is built with no road that leads there, and on an island smaller than it", () => {
    expect(getHouses(planCity({ ...inland, roads: [] })).length).toBeGreaterThan(500);
    const island: Point[] = [
      [-150, -150],
      [150, -150],
      [150, 150],
      [-150, 150]
    ];
    const houses = getHouses(planCity({ ...inland, shores: [{ rings: [island] }] }));
    expect(houses.length).toBeGreaterThan(50);
    expect(houses.flat().every(point => isIn(point, island))).toBe(true);
  });
});

describe("a city drawn by hand", () => {
  const radius = getCityRadius(inland.people);
  const draw = (sketch: Partial<CitySketch>, site = inland): CitySite => ({ ...site, sketch: { radius, ...sketch } });
  const getWard = ({ wards }: CityPlan, x: number, y: number) => wards.find(({ ring }) => isIn([x, y], ring));
  const getKept = (plan: CityPlan, other: CityPlan) => {
    const name = (house: Point[]) => house.map(point => point.map(value => value.toFixed(1))).join();
    const houses = new Set(getHouses(other).map(name));
    return getHouses(plan).filter(house => houses.has(name(house))).length / getHouses(plan).length;
  };
  const [left, right] = [-radius * 0.5, radius * 0.5];

  it("stays as it was where nothing is drawn", () => {
    expect(planCity(draw({}))).toEqual(planCity(inland));
    expect(getKept(planCity(inland), planCity(draw({ wards: [{ kind: "park", x: right, y: left }] })))).toBeGreaterThan(
      0.9
    );
    const people = Math.round(inland.people * 1.05);
    expect(getKept(planCity(inland), planCity({ ...draw({}), people }))).toBeGreaterThan(0.6);
  });

  it("has the wards that are painted, in it or past its edge, and none where there is a field", () => {
    const far = radius * 1.6;
    const [x, y] = outlineCity(inland).find(left, 0).place;
    const plan = planCity(
      draw({
        wards: [
          { kind: "park", x: right, y: left },
          { kind: "field", x, y },
          { kind: "rich", x: -far, y: -far }
        ]
      })
    );
    expect(getWard(plan, right, left)?.kind).toBe("park");
    expect(getWard(planCity(inland), x, y)).toBeDefined();
    expect(getWard(plan, x, y)).toBeUndefined();
    expect(getWard(plan, -far, -far)?.blocks.length).toBeGreaterThan(0);
    expect(plan.reach).toBeGreaterThan(far * Math.SQRT2 - 1);
  });

  it("leads a main street along the line that is drawn", () => {
    const line: Point[] = [
      [left, left],
      [right, left]
    ];
    const { streets } = planCity(draw({ streets: [line] }));
    const points = streets.at(-1)!.points;
    expect(points.length).toBeGreaterThan(3);
    expect(points.slice(1, -1).every(([, y]) => Math.abs(y - left) < 1)).toBe(true); // the ends reach a crossing
    expect(Math.abs(points[0][0] - points.at(-1)![0])).toBeGreaterThan(radius * 0.7);
  });

  it("raises the walls that are drawn, and is crowded on both sides of them", () => {
    const ring: Point[] = [
      [left, left],
      [right, left],
      [right, right],
      [left, right]
    ];
    const plan = planCity(draw({ walls: [ring] }, { ...inland, hasCitadel: false }));
    const wall = plan.walls.reduce((longest, line) => (line.length > longest.length ? line : longest));
    expect(wall.every(([x, y]) => Math.max(Math.abs(x), Math.abs(y)) < radius * 0.5 + 60)).toBe(true);
    expect(wall.every(([x, y]) => Math.max(Math.abs(x), Math.abs(y)) > radius * 0.5 - 60)).toBe(true);
    const outside = getHouses(plan).filter(([place]) => !polygonContains(wall, place));
    expect(outside.length).toBeGreaterThan(getHouses(plan).length * 0.5);
    expect(planCity(draw({ walls: [ring] }, { ...inland, hasCitadel: false, hasWalls: false })).walls).toEqual([]);
  });

  it("makes room for the buildings that are placed: a church takes the place of its own temple", () => {
    const plan = planCity(draw({ landmarks: [{ kind: "cathedral", x: left, y: right, turn: 0.5 }] }));
    expect(plan.landmarks.map(({ kind }) => kind)).toEqual(["keep", "cathedral"]);
    const yard = plan.landmarks[1].yard!;
    expect(getHouses(plan).some(house => house.some(point => polygonContains(yard, point)))).toBe(false);
    expect(plan.trees.some(tree => polygonContains(yard, tree))).toBe(false);
  });

  it("keeps its citadel in place, whatever is drawn after", () => {
    const { place } = outlineCity(inland).wards.find(({ kind }) => kind === "citadel")!;
    for (const y of [left, 0.3 * left, 0.3 * right, right]) {
      const street: Point[] = [
        [left, y],
        [right, y]
      ];
      const { find } = outlineCity(draw({ citadel: place, streets: [street] }));
      if (Math.hypot(...find(...place).place.map((value, i) => value - place[i])) < 1)
        expect(find(...place).kind).toBe("citadel");
    }
  });

  it("never stands on the water, whatever is painted there", () => {
    const wards = [{ kind: "craft" as const, x: COAST + 200, y: 0 }];
    expect(planCity(draw({ wards }, bySea)).wards).toEqual(planCity(draw({}, bySea)).wards);
    expect(outlineCity(bySea).find(COAST + 200, 0).isShore).toBe(true);
  });

  it("reads the land as far as it is drawn, by leaps", () => {
    const { people } = inland;
    expect(getCityReach(people, { radius })).toBe(getCityReach(people));
    expect(getCityReach(people * 1.05, { radius })).toBe(getCityReach(people));
    const far = { radius, wards: [{ kind: "craft" as const, x: 3 * radius, y: 0 }] };
    expect(getCityReach(people, far)).toBeGreaterThan(3 * radius);
    expect(getCitySize(people, far)).toBe(3 * radius);
    expect(getCitySize(people, { radius })).toBe(getCityRadius(people));
  });
});
