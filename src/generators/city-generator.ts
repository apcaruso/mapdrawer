// The plan of a city: made from where it lies and what is known of it, the same each time for the same site.
// Everything is in metres from the middle of the city, x to the right and y down

import { Delaunay, polygonContains } from "d3";
import { cut, divide, getArea, getLongestSide, getMiddle, inset, type Point } from "@/utils/convexUtils";
import { getNoise, mix, seedOf, toShare } from "@/utils/noiseUtils";
import type { Burg } from "./burgs-generator";
import { type DrawnLandmark, getChurch, getLandmark, type LandmarkKind } from "./city-landmarks";
import { type CitySketch, type DrawnWardKind, getSketchReach } from "./city-sketch";

export interface CitySite {
  seed: number;
  people: number;
  hasPort?: boolean;
  hasCitadel?: boolean;
  hasPlaza?: boolean;
  hasShanty?: boolean;
  hasTemple?: boolean;
  hasWalls?: boolean;
  roads: Point[][]; // the ones that arrive, each from the middle outwards, the main ones first
  shores: Shore[]; // laid over the sea one by one; none for a city far from any water
  sketch?: CitySketch;
}

/** outlines of land in the water, or of water on the land */
export interface Shore {
  rings: Point[][];
  isWater?: boolean;
  isRiver?: boolean;
}

export type WardKind = "plaza" | "temple" | "citadel" | "harbour" | "rich" | "craft" | "poor" | "park" | "suburb";

export interface Block {
  ring: Point[];
  houses: Point[][];
}

export interface Ward {
  kind: WardKind;
  ring: Point[]; // up to the middle of the streets around it
  blocks: Block[];
}

export interface CityPlan {
  reach: number; // nothing lies farther from the middle
  wards: Ward[];
  streets: { points: Point[]; width: number }[]; // the main ones: the others are what the blocks leave
  walls: Point[][]; // of the city and the citadel; closed ones end where they start
  towers: Point[];
  gates: { place: Point; way: Point }[]; // the way the wall goes there
  bridges: { from: Point; to: Point; width: number }[];
  quays: Point[][]; // the ground between the city and its water, which it is laid under
  piers: Point[][];
  landmarks: { kind: LandmarkKind | "temple" | "keep"; rings: Point[][]; yard?: Point[] }[]; // a yard hides what it lies on
  trees: Point[];
}

const CROWD = 120; // people on a hectare
const WALL = 4; // width of a wall
const STREET = 5; // width of the streets between wards
const ALLEY = 2.6; // and of the ways between blocks
const [WARD_LEAST, WARD_MOST] = [58, 115]; // between the middles of wards
const LEAST_RADIUS = 60;
const ACROSS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]; // of the way between two wards, where a river may be
const AROUND = [-1, 0, 1].flatMap(x => [-1, 0, 1].map((y): Point => [x, y]));
const BERTH = 20; // left between piers
const STREAM = 0.2; // of a ward may be water

/** how far the houses of so many people reach, were the city round */
export const getCityRadius = (people: number): number => Math.sqrt(((people / CROWD) * 10000) / Math.PI);

/** how many live in a burg */
export function getCityPeople({ population = 0 }: Burg): number {
  const { scale, urbanization } = options.map.units.population;
  return population * scale * urbanization.rate;
}

/** the radius a city is laid out by */
export const getCityMeasure = (people: number, sketch?: CitySketch): number =>
  Math.max(sketch?.radius ?? getCityRadius(people), LEAST_RADIUS);

/** how large a city is to look at: by its people, or as far as it is drawn */
export const getCitySize = (people: number, sketch?: CitySketch): number =>
  Math.max(getCityRadius(people), sketch ? getSketchReach(sketch) : 0);

/** How far around its middle a plan needs to know the land. It grows in leaps, so that a drawn city keeps its ground */
export function getCityReach(people: number, sketch?: CitySketch): number {
  const measure = getCityMeasure(people, sketch);
  const least = getLeastReach(measure);
  const needed = Math.max(getCityRadius(people) * 1.5, sketch ? getSketchReach(sketch) : 0) + 2 * getSpacing(measure);
  const leap = 40 * getGrain(least);
  return least + Math.max(Math.ceil((needed - least) / leap), 0) * leap;
}

const getSpacing = (radius: number): number => clamp(radius * 0.24, WARD_LEAST, WARD_MOST);
const getLeastReach = (radius: number): number => radius * 1.7 + 2 * getSpacing(radius);
const getGrain = (reach: number): number => Math.max(3, reach / 180); // metres the water is told apart by

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);
const getLength = (x: number, y: number): number => Math.sqrt(x * x + y * y); // far quicker than Math.hypot
const getDistance = (a: Point, b: Point): number => getLength(a[0] - b[0], a[1] - b[1]);
const between = (a: Point, b: Point, share: number): Point => [
  a[0] + (b[0] - a[0]) * share,
  a[1] + (b[1] - a[1]) * share
];

function getDistanceToSide([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax;
  const dy = by - ay;
  const share = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return getLength(ax + dx * share - x, ay + dy * share - y);
}

function getDistanceToLine(point: Point, line: Point[]): number {
  let nearest = Infinity;
  for (let i = 1; i < line.length; i++) nearest = Math.min(nearest, getDistanceToSide(point, line[i - 1], line[i]));
  return nearest;
}

/** the points a step apart along a line, each with the way the line goes there */
function walk(line: Point[], start: number, step: number, see: (point: Point, way: Point) => void): void {
  let next = start;
  let passed = 0;
  for (let i = 1; i < line.length; i++) {
    const length = getDistance(line[i - 1], line[i]);
    if (!length) continue;
    const way: Point = [(line[i][0] - line[i - 1][0]) / length, (line[i][1] - line[i - 1][1]) / length];
    for (; next <= passed + length; next += step) see(between(line[i - 1], line[i], (next - passed) / length), way);
    passed += length;
  }
}

const [DRY, SEA, RIVER] = [0, 1, 2];

/** Where the water is, and how far from any place */
class Waters {
  private readonly size: number;
  private readonly kinds: Uint8Array;
  private readonly far: Float32Array; // below 0 in the water
  readonly isAny: boolean;

  constructor(
    private readonly reach: number,
    private readonly step: number,
    shores: Shore[]
  ) {
    this.size = Math.ceil((2 * reach) / this.step) + 1;
    this.kinds = new Uint8Array(this.size ** 2).fill(shores.length ? SEA : DRY);
    for (const { rings, isWater, isRiver } of shores) this.lay(rings, isRiver ? RIVER : isWater ? SEA : DRY);
    this.isAny = this.kinds.some(kind => kind !== DRY);
    this.far = new Float32Array(this.kinds.length).fill(reach);
    if (!this.isAny) return;
    const toWater = this.measure(kind => kind !== DRY);
    const toLand = this.measure(kind => kind === DRY);
    for (let i = 0; i < this.far.length; i++) this.far[i] = toWater[i] - toLand[i];
  }

  /** what lies inside the outlines, by the crossings of each row */
  private lay(rings: Point[][], kind: number): void {
    const rows: number[][] = Array.from({ length: this.size }, () => []);
    const toRow = (y: number) => (y + this.reach) / this.step;
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [a, b] = ring[j][1] < ring[i][1] ? [ring[j], ring[i]] : [ring[i], ring[j]];
        const last = Math.min(Math.ceil(toRow(b[1])) - 1, this.size - 1);
        for (let row = Math.max(Math.ceil(toRow(a[1])), 0); row <= last; row++) {
          const share = (row * this.step - this.reach - a[1]) / (b[1] - a[1]);
          rows[row].push(toRow(a[0] + (b[0] - a[0]) * share));
        }
      }
    }
    for (const [row, crossings] of rows.entries()) {
      crossings.sort((a, b) => a - b);
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        const [from, to] = [Math.max(Math.ceil(crossings[i]), 0), Math.min(crossings[i + 1], this.size - 1)];
        for (let column = from; column <= to; column++) this.kinds[row * this.size + column] = kind;
      }
    }
  }

  /** metres to the nearest place of a kind, passed on from neighbour to neighbour */
  private measure(isThere: (kind: number) => boolean): Float32Array {
    const { size, step } = this;
    const far = new Float32Array(size ** 2);
    for (let i = 0; i < far.length; i++) far[i] = isThere(this.kinds[i]) ? 0 : 1e6;
    const aslant = step * Math.SQRT2;
    for (const way of [1, -1]) {
      const [first, last] = way > 0 ? [0, size - 1] : [size - 1, 0];
      for (let y = first; y !== last + way; y += way) {
        const isFirst = y === first; // no row before it
        for (let x = first; x !== last + way; x += way) {
          const at = y * size + x;
          let least = far[at];
          if (least === 0) continue;
          const row = at - way * size;
          if (x !== first) least = Math.min(least, far[at - way] + step);
          if (!isFirst) least = Math.min(least, far[row] + step);
          if (!isFirst && x > 0) least = Math.min(least, far[row - 1] + aslant);
          if (!isFirst && x < size - 1) least = Math.min(least, far[row + 1] + aslant);
          far[at] = least;
        }
      }
    }
    return far;
  }

  private getIndex([x, y]: Point): number {
    const toCell = (value: number) => clamp(Math.round((value + this.reach) / this.step), 0, this.size - 1);
    return toCell(y) * this.size + toCell(x);
  }

  /** metres to the water, below 0 in it */
  getFar(point: Point): number {
    return this.isAny ? this.far[this.getIndex(point)] : this.reach;
  }

  isRiver(point: Point): boolean {
    return this.kinds[this.getIndex(point)] === RIVER;
  }

  /** the places on land with water next to them, and the way to it */
  getShoreline(): { place: Point; way: Point }[] {
    const { size, step, reach, far } = this;
    const found: { place: Point; way: Point }[] = [];
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const at = y * size + x;
        if (far[at] <= 0 || far[at] > step * 1.5) continue;
        const [dx, dy] = [far[at - 1] - far[at + 1], far[at - size] - far[at + size]];
        const length = Math.hypot(dx, dy);
        if (length) found.push({ place: [x * step - reach, y * step - reach], way: [dx / length, dy / length] });
      }
    }
    return found;
  }
}

type Ways = Map<number, Map<number, number>>;

interface Cell {
  id: number; // tells its chances: the same while the cell stays where it is
  seed: Point;
  ring: Point[];
  corners: number[]; // the crossings its ring passes
  beside: number[]; // the cell across the side from each corner to the next, none at the edge
  isShore?: boolean; // once it is known
}

const close = (ring: Point[]): Point[] => [...ring, ring[0]];
const getSideKey = (a: number, b: number): number => (a < b ? a * 65536 + b : b * 65536 + a);

export const planCity = (site: CitySite): CityPlan => new CityPlanner(site).plan();

/** a city without its houses, to draw on */
export interface CityOutline {
  wards: OutlinedWard[];
  streets: CityPlan["streets"];
  walls: Point[][];
  find: (x: number, y: number) => OutlinedWard;
  isWater: (x: number, y: number) => boolean;
}

export interface OutlinedWard {
  ring: Point[];
  place: Point; // in it
  kind: WardKind | null; // none outside the city
  isShore: boolean; // nothing can be built here
}

export const outlineCity = (site: CitySite): CityOutline => new CityPlanner(site).outline();

class CityPlanner {
  private readonly radius: number;
  private readonly spacing: number;
  private readonly leastReach: number;
  private readonly reach: number;
  private readonly waters: Waters;
  private readonly roads: Point[][];
  private readonly crossings: Point[] = []; // where streets meet
  private cells: Cell[] = [];
  private net!: Delaunay<Point>; // between their middles
  private order: number[] = []; // the cells the city stands on, the way it grew
  private readonly ranks = new Map<number, number>(); // from 0 to 1: how early it came to each
  private readonly inside = new Set<number>(); // and the ones within the walls
  private readonly crowded = new Set<number>(); // the ones that were, before other walls were drawn
  private readonly built = new Set<number>(); // the ones something stands on
  private readonly mainSides = new Set<number>(); // sides of cells a main street follows
  private readonly wallSides = new Set<number>();
  private readonly kinds = new Map<number, WardKind>();
  private readonly drawnKinds = new Map<number, DrawnWardKind>(); // told by hand
  private readonly sketch: Partial<CitySketch>;
  private readonly walls: Point[][]; // drawn by hand
  private readonly result: CityPlan;
  private chance = 0; // what the next numbers come from
  private drawn = 0;

  constructor(private readonly site: CitySite) {
    this.sketch = site.sketch ?? {};
    this.walls = (site.hasWalls && this.sketch.walls) || [];
    this.radius = getCityMeasure(site.people, site.sketch);
    this.spacing = getSpacing(this.radius);
    this.reach = getCityReach(site.people, site.sketch);
    this.leastReach = getLeastReach(this.radius);
    this.waters = new Waters(this.reach, getGrain(this.leastReach), site.shores);
    this.roads = site.roads.filter(road => road.length > 1);
    const empty = {
      quays: [],
      streets: [],
      walls: [],
      towers: [],
      gates: [],
      bridges: [],
      piers: [],
      landmarks: [],
      trees: []
    };
    this.result = { reach: this.reach, wards: [], ...empty };
  }

  plan(): CityPlan {
    this.layOut();
    for (const index of this.order) this.buildWard(index);
    this.layQuays();
    if (this.site.hasPort) this.buildPiers();
    for (const landmark of this.sketch.landmarks ?? []) this.buildLandmark(landmark);
    const points = [...this.result.wards.map(({ ring }) => ring), ...(this.sketch.streets ?? []), ...this.walls].flat();
    const yards = (this.sketch.landmarks ?? []).map(({ x, y }) => Math.hypot(x, y) + 80);
    this.result.reach = points.reduce((reach, [x, y]) => Math.max(reach, getLength(x, y)), Math.max(0, ...yards));
    return this.result;
  }

  /** the land in cells, and what the city does with each */
  outline(): CityOutline {
    this.layOut();
    const { cells, net, kinds, order } = this;
    const urban = new Set(order);
    const isWater = (x: number, y: number) => this.waters.getFar([x, y]) < 0;
    const wards = cells.map(({ ring, seed }, index) => ({
      ring,
      place: seed,
      kind: urban.has(index) ? kinds.get(index)! : null,
      isShore: this.isShore(index)
    }));
    return {
      wards,
      streets: this.result.streets,
      walls: this.result.walls,
      find: (x, y) => wards[net.find(x, y)],
      isWater
    };
  }

  private layOut(): void {
    this.cells = this.getCells();
    this.grow();
    this.fillGaps();
    for (const [rank, index] of this.order.entries()) this.ranks.set(index, rank / this.order.length);
    if (this.walls.length) this.enclose();
    else if (this.site.hasWalls) this.roundOff();
    this.takeDrawnWards();
    this.leadStreets();
    this.assignKinds();
    if (this.inside.size) this.raiseWalls();
  }

  private random = (): number => toShare(mix(this.chance, ++this.drawn));

  /** what follows hangs on this place alone: a change elsewhere leaves it as it is */
  private startChance(id: number): void {
    [this.chance, this.drawn] = [mix(this.site.seed, id), 0];
  }

  private getRoadDistance(place: Point): number {
    let nearest = Infinity;
    for (const road of this.roads) nearest = Math.min(nearest, getDistanceToLine(place, road));
    return nearest;
  }

  /**
   * The land in cells about as large as a ward. Two seeds as far from a road, one on either side, have a side of
   * their cells run along it
   */
  private getCells(): Cell[] {
    const { spacing, reach, leastReach } = this;
    let seeds: Point[] = [];
    let ids: number[] = [];
    const fields = new Map<number, Point[]>(); // squares as wide as a ward, with the seeds in them
    const getField = (x: number, y: number) => Math.floor(x / spacing) * 4096 + Math.floor(y / spacing);
    const sow = (seed: Point, id: number) => {
      const field = getField(...seed);
      seeds.push(seed);
      ids.push(id);
      fields.set(field, [...(fields.get(field) ?? []), seed]);
    };
    sow([0, 0], 0);
    // none in a river: the cells on its banks meet in the middle of it, and the city may go across
    const isFree = (point: Point, gap: number) =>
      !this.waters.isRiver(point) &&
      AROUND.every(([dx, dy]) => {
        const near = fields.get(getField(point[0] + dx * spacing, point[1] + dy * spacing)) ?? [];
        return near.every(seed => getDistance(seed, point) > gap);
      });
    const sowAlong = (line: Point[], start: number) =>
      walk(line, start, spacing * 0.8, ([x, y], [dx, dy]) => {
        const aside = spacing * 0.42;
        const pair: Point[] = [
          [x - dy * aside, y + dx * aside],
          [x + dy * aside, y - dx * aside]
        ];
        if (Math.hypot(x, y) > reach || !pair.every(point => isFree(point, spacing * 0.6))) return;
        for (const point of pair) sow(point, seedOf(1, Math.round(point[0] / 4), Math.round(point[1] / 4)));
      });
    const sowBetween = (from: number, to: number) => {
      const rows = Math.ceil(to / (spacing * 0.87));
      for (let row = -rows; row <= rows; row++) {
        for (let column = -rows; column <= rows; column++) {
          const id = seedOf(2, row, column);
          this.startChance(id);
          const [slipX, slipY] = [this.random() - 0.5, this.random() - 0.5];
          const x = (column + (row % 2 ? 0.5 : 0) + slipX * 0.6) * spacing;
          const y = (row * 0.87 + slipY * 0.6) * spacing;
          const far = Math.hypot(x, y);
          if (far >= from && far < to && isFree([x, y], spacing * 0.62)) sow([x, y], id);
        }
      }
    };
    for (const road of this.roads) sowAlong(road, spacing * 0.95);
    const fixed = seeds.length;
    sowBetween(0, leastReach);
    if (reach > leastReach) sowBetween(leastReach, reach);

    const edge = reach * 1.1;
    let voronoi = Delaunay.from(seeds).voronoi([-edge, -edge, edge, edge]);
    for (let i = fixed; i < seeds.length; i++) {
      const ring = voronoi.cellPolygon(i);
      if (ring) seeds[i] = between(seeds[i], getMiddle(ring.slice(1) as Point[]), 0.7);
    }

    const drawn = [...(this.sketch.streets ?? []), ...this.walls.map(close)];
    if (drawn.length) {
      // what is drawn takes the place of the seeds around it, and leaves the others where they are
      const [known, knownIds] = [seeds, ids];
      [seeds, ids] = [[], []];
      fields.clear();
      sow([0, 0], 0);
      for (const line of drawn) sowAlong(line, spacing * 0.4);
      const kept = known.flatMap((seed, i) => (i && isFree(seed, spacing * 0.6) ? [i] : []));
      seeds.push(...kept.map(i => known[i]));
      ids.push(...kept.map(i => knownIds[i]));
    }
    this.net = Delaunay.from(seeds);
    voronoi = this.net.voronoi([-edge, -edge, edge, edge]);

    const known = new Map<string, number>();
    const getCrossing = (point: Point): number => {
      const key = `${point[0].toFixed(1)} ${point[1].toFixed(1)}`;
      const index = known.get(key) ?? this.crossings.push(point) - 1;
      known.set(key, index);
      return index;
    };
    const cells = seeds.map((seed, index): Cell => {
      const ring = (voronoi.cellPolygon(index) ?? []).slice(1) as Point[];
      const corners = ring.map(getCrossing).filter((corner, i, all) => corner !== all[(i + 1) % all.length]);
      return { id: ids[index], seed, corners, ring: corners.map(corner => this.crossings[corner]), beside: [] };
    });
    const sides = new Map<number, number>();
    for (const [index, { corners }] of cells.entries())
      for (const [i, corner] of corners.entries()) {
        const key = getSideKey(corner, corners[(i + 1) % corners.length]);
        const other = sides.get(key);
        sides.set(key, index);
        if (other === undefined) continue;
        cells[index].beside[i] = other;
        const there = cells[other].corners;
        const j = there.findIndex((from, j) => getSideKey(from, there[(j + 1) % there.length]) === key);
        cells[other].beside[j] = index;
      }
    return cells;
  }

  /** The city takes the land nearest to its middle first, along the roads farther than off them, never over water */
  private grow(): void {
    const { site, spacing, waters } = this;
    const area = (site.people / CROWD) * 10000;
    const walled = site.hasWalls ? area * (site.hasShanty ? 0.75 : 0.88) : Infinity;
    // a river is crossed where a road does so already
    const isCrossed = this.roads.some(road => {
      let isWet = false;
      walk(road, 0, 10, point => (isWet ||= waters.isRiver(point)));
      return isWet;
    });
    const getCost = (index: number): number => {
      const { seed } = this.cells[index];
      const far = Math.hypot(...seed);
      const uneven = 1 + 0.5 * (getNoise(site.seed, seed[0] / (3 * spacing) + 50, seed[1] / (3 * spacing) + 50) - 0.5);
      const road = Math.min(this.getRoadDistance(seed), this.radius);
      return this.inside.size ? far + road * 1.6 : far * uneven * (road < spacing ? 0.88 : 1);
    };

    const taken = new Set<number>();
    let next = new Map<number, number>([[0, 0]]);
    let covered = 0;
    while (next.size && covered < area) {
      let [best, least] = [-1, Infinity];
      for (const [index, cost] of next) if (cost < least) [best, least] = [index, cost];
      next.delete(best);
      taken.add(best);
      this.order.push(best);
      const cell = this.cells[best];
      covered += getArea(cell.ring);
      for (const [i, other] of cell.beside.entries()) {
        if (other === undefined || taken.has(other) || next.has(other)) continue;
        const { seed } = this.cells[other];
        if (this.isShore(other) || Math.hypot(...seed) > this.reach - spacing) continue;
        const side = between(cell.ring[i], cell.ring[(i + 1) % cell.ring.length], 0.5);
        const isWet = waters.getFar(side) < 0 || ACROSS.some(share => waters.isRiver(between(cell.seed, seed, share)));
        if (isWet && !isCrossed) continue;
        next.set(other, getCost(other) * (isWet ? 1.3 : 1));
      }
      if (this.inside.size || covered < walled) continue;
      for (const index of this.order) this.inside.add(index);
      next = new Map(Array.from(next.keys(), index => [index, getCost(index)])); // past the walls houses line the roads
    }
    if (site.hasWalls && !this.inside.size) for (const index of this.order) this.inside.add(index);
  }

  /** no ground is left bare between the houses, or between them and the water */
  private fillGaps(): void {
    const urban = new Set(this.order);
    for (const index of this.order) {
      for (const gap of this.cells[index].beside) {
        if (gap === undefined || urban.has(gap) || this.isShore(gap) || this.getShare(gap, urban) < 0.75) continue;
        urban.add(gap);
        this.order.push(gap); // and what is beside it has its turn
        if (this.getShare(gap, this.inside) >= 0.5) this.inside.add(gap);
      }
    }
  }

  /** whether a cell is too near the water to build on. A stream leaves room on both of its banks */
  private isShore(index: number): boolean {
    const cell = this.cells[index];
    cell.isShore ??= this.isWet(cell);
    return cell.isShore;
  }

  private isWet({ seed, ring }: Cell): boolean {
    if (this.waters.getFar(seed) >= this.spacing * 0.12) return false;
    const places = ring.flatMap(corner => [0.3, 0.6, 0.9].map(share => between(seed, corner, share)));
    return places.filter(place => this.waters.getFar(place) < 0).length > places.length * STREAM;
  }

  private layQuays(): void {
    const urban = new Set(this.order);
    const beside = new Set([...this.built].flatMap(index => this.cells[index].beside));
    for (const index of beside) {
      if (index !== undefined && !urban.has(index) && this.isShore(index))
        this.result.quays.push(this.cells[index].ring);
    }
  }

  /** the share of the sides of a cell that lie next to one of a set, but for the ones along the water */
  private getShare(index: number, set: Set<number>): number {
    const beside = this.cells[index].beside.filter(other => !this.isShore(other));
    return beside.filter(other => set.has(other)).length / beside.length;
  }

  /** walls go the short way: wards that stick out stay without, and the ones in a notch come within */
  private roundOff(): void {
    for (let round = 0; round < 2; round++) {
      for (const index of this.order) {
        const share = this.getShare(index, this.inside);
        if (index && this.inside.has(index) && share < 0.45) this.inside.delete(index);
        else if (!this.inside.has(index) && share > 0.6) this.inside.add(index);
      }
    }
  }

  /** all that lies within walls drawn by hand is city, and nothing else is within */
  private enclose(): void {
    const urban = new Set(this.order);
    for (const index of this.inside) this.crowded.add(index);
    this.inside.clear();
    for (const [index, { seed }] of this.cells.entries()) {
      if (this.isShore(index) || !this.walls.some(ring => polygonContains(ring, seed))) continue;
      this.inside.add(index);
      if (!urban.has(index)) this.order.push(index);
    }
  }

  /** a ward drawn by hand is the one its place is in */
  private takeDrawnWards(): void {
    const { drawnKinds, inside } = this;
    for (const { x, y, kind } of this.sketch.wards ?? []) {
      const index = this.net.find(x, y);
      if (!this.isShore(index)) drawnKinds.set(index, kind);
    }
    if (!drawnKinds.size) return;
    const isField = (index: number) => drawnKinds.get(index) === "field";
    this.order = [...new Set([...this.order, ...drawnKinds.keys()])].filter(index => !isField(index));
    if (this.walls.length || !inside.size) return;
    // the walls the city raises leave out the fields at its edge
    const edge = [...inside].filter(isField);
    for (let index = edge.pop(); index !== undefined; index = edge.pop()) {
      if (this.getShare(index, inside) === 1 || !inside.delete(index)) continue;
      edge.push(...this.cells[index].beside.filter(other => inside.has(other) && isField(other)));
    }
  }

  /**
   * Each road goes on as a main street to the middle, along the sides of the wards that lie nearest to it.
   * The streets drawn by hand go the same way from end to end
   */
  private leadStreets(): void {
    const ways = this.getWays();
    const width = clamp(this.radius / 60, 7, 13);
    const urban = new Set(this.order);

    for (const road of this.roads) {
      let end: Point | null = null; // where the road leaves the city
      let beyond: Point[] = [];
      let cell = 0;
      walk(road, 0, 15, point => {
        cell = this.net.find(...point, cell);
        if (urban.has(cell)) [end, beyond] = [point, []];
        else beyond.push(point);
      });
      if (!end) continue;
      const points = this.lead(this.findWay(ways, road, this.cells[0].corners, this.getNearest(ways, end)), width);
      if (points) this.crossOut([points[points.length - 1], ...beyond], width);
    }
    for (const line of this.sketch.streets ?? []) {
      const stops: number[] = [];
      walk([...line, line[line.length - 1]], 0, this.spacing * 2, point => stops.push(this.getNearest(ways, point)));
      stops.push(this.getNearest(ways, line[line.length - 1]));
      const path = stops.slice(0, 1);
      for (let i = 1; i < stops.length; i++) path.push(...this.findWay(ways, line, [stops[i - 1]], stops[i]).slice(1));
      this.lead(path, width);
    }
  }

  /** from each crossing to the next ones, with the metres between */
  private getWays(): Ways {
    const ways: Ways = new Map();
    for (const { corners } of this.cells) {
      for (const [i, from] of corners.entries()) {
        const to = corners[(i + 1) % corners.length];
        const length = getDistance(this.crossings[from], this.crossings[to]);
        for (const [a, b] of [
          [from, to],
          [to, from]
        ])
          ways.set(a, (ways.get(a) ?? new Map()).set(b, length));
      }
    }
    return ways;
  }

  private getNearest(ways: Ways, place: Point): number {
    let [nearest, least] = [-1, Infinity];
    for (const crossing of ways.keys()) {
      const far = getDistance(this.crossings[crossing], place);
      if (far < least) [nearest, least] = [crossing, far];
    }
    return nearest;
  }

  /** a main street from crossing to crossing */
  private lead(path: number[], width: number): Point[] | null {
    if (path.length < 2) return null;
    const points = path.map(crossing => this.crossings[crossing]);
    this.result.streets.push({ points, width });
    for (let i = 1; i < path.length; i++) this.mainSides.add(getSideKey(path[i - 1], path[i]));
    this.bridge(points, width);
    return points;
  }

  /** a road that meets a river right outside the city goes on as a street to the other bank */
  private crossOut(road: Point[], width: number): void {
    const near = road.findIndex(point => this.waters.isRiver(point));
    if (near < 0 || near * 15 > this.spacing * 1.5) return;
    const far = road.findIndex((point, i) => i > near && this.waters.getFar(point) > 5);
    if (far < 0) return;
    const points = road.slice(0, far + 1);
    this.result.streets.push({ points, width });
    this.bridge(points, width);
  }

  /** the way from one of some crossings to another, the shorter the nearer to a line */
  private findWay(ways: Ways, line: Point[], starts: number[], goal: number): number[] {
    const costs = new Map<number, number>(starts.map(crossing => [crossing, 0]));
    const from = new Map<number, number>();
    const open = new Set(costs.keys());
    while (open.size) {
      let [here, cost] = [-1, Infinity];
      for (const crossing of open) if (costs.get(crossing)! < cost) [here, cost] = [crossing, costs.get(crossing)!];
      if (here === goal) break;
      open.delete(here);
      for (const [to, length] of ways.get(here) ?? []) {
        const middle = between(this.crossings[here], this.crossings[to], 0.5);
        const wet = this.waters.getFar(middle) < 0 ? 1.5 : 0;
        const total = cost + length * (1 + Math.min(getDistanceToLine(middle, line) / 25, 6) + wet);
        if (total >= (costs.get(to) ?? Infinity)) continue;
        costs.set(to, total);
        from.set(to, here);
        open.add(to);
      }
    }
    const path = costs.has(goal) ? [goal] : [];
    while (from.has(path[path.length - 1])) path.push(from.get(path[path.length - 1])!);
    return path.reverse();
  }

  /** where a street meets a river */
  private bridge(points: Point[], width: number): void {
    let from: Point | null = null;
    let last: Point = points[0];
    walk(points, 0, 2, point => {
      const isWet = this.waters.getFar(point) < 1;
      if (isWet && !from) from = last;
      if (!isWet && from) {
        if (getDistance(from, point) < 400) this.result.bridges.push({ from, to: point, width: width * 0.8 });
        from = null;
      }
      if (!isWet) last = point;
    });
  }

  /** The walls follow the outer sides of the wards within, but for the ones on the water. Streets pass through gates */
  private raiseWalls(): void {
    const next = new Map<number, number>(); // from a corner of the walls to the one after
    for (const index of this.inside) {
      const { corners, beside } = this.cells[index];
      for (const [i, corner] of corners.entries()) {
        const after = (i + 1) % corners.length;
        if (this.inside.has(beside[i]) || this.isWaterfront(index, i)) continue;
        next.set(corner, corners[after]);
        this.wallSides.add(getSideKey(corner, corners[after]));
      }
    }
    const onStreet = new Set<number>();
    for (const key of this.mainSides) for (const corner of [Math.floor(key / 65536), key % 65536]) onStreet.add(corner);
    for (let round = 0; round < 3; round++) {
      for (const [corner, after] of next) {
        const last = next.get(after);
        if (last === undefined || onStreet.has(after)) continue;
        const [point, middle] = [this.crossings[after], between(this.crossings[corner], this.crossings[last], 0.5)];
        [point[0], point[1]] = between(point, middle, 0.4); // the rings of the wards share their corners
      }
    }

    const starts = new Set(next.keys());
    for (const corner of next.values()) starts.delete(corner);
    for (const start of [...starts, ...next.keys()]) {
      const wall: number[] = [start];
      for (let to = next.get(start); to !== undefined; to = next.get(to)) {
        next.delete(wall[wall.length - 1]);
        wall.push(to);
      }
      if (wall.length < 2) continue;
      const points = wall.map(corner => this.crossings[corner]);
      this.result.walls.push(points);
      for (const [i, corner] of wall.entries()) {
        if (onStreet.has(corner)) {
          const [before, after] = [points[Math.max(i - 1, 0)], points[Math.min(i + 1, points.length - 1)]];
          const length = getDistance(before, after) || 1;
          const way: Point = [(after[0] - before[0]) / length, (after[1] - before[1]) / length];
          this.result.gates.push({ place: points[i], way });
        } else if (i || wall[wall.length - 1] !== start) this.result.towers.push(points[i]);
        if (i && getDistance(points[i - 1], points[i]) > 75)
          this.result.towers.push(between(points[i - 1], points[i], 0.5));
      }
    }
  }

  /** whether a side of a cell faces the water: the quays are open */
  private isWaterfront(index: number, side: number): boolean {
    const { beside, ring } = this.cells[index];
    const isWet = (point: Point, gap: number) => this.waters.getFar(point) < gap;
    const middle = between(ring[side], ring[(side + 1) % ring.length], 0.5);
    return (
      isWet(middle, 12) || (beside[side] !== undefined && isWet(this.cells[beside[side]].seed, this.spacing * 0.2))
    );
  }

  private assignKinds(): void {
    const { site, kinds, cells, spacing, waters } = this;
    kinds.set(0, "plaza");
    const isMain = (index: number) => {
      const { corners } = cells[index];
      return corners.some((corner, i) => this.mainSides.has(getSideKey(corner, corners[(i + 1) % corners.length])));
    };
    const largest = (list: number[]) =>
      list.reduce((best, index) => (getArea(cells[index].ring) > getArea(cells[best].ring) ? index : best), list[0]);

    const around = cells[0].beside.filter(
      index => this.order.includes(index) && waters.getFar(cells[index].seed) > spacing / 2
    );
    const getPlace = (kept: Point | undefined, list: number[]) => {
      const index = kept ? this.net.find(...kept) : 0;
      return index && this.order.includes(index) ? index : largest(list);
    };
    const room = this.inside.size || this.order.length;
    const isDrawn = (...some: LandmarkKind[]) => this.sketch.landmarks?.some(({ kind }) => some.includes(kind));
    if (site.hasTemple && around.length && room > 3 && !isDrawn("church", "cathedral"))
      kinds.set(getPlace(this.sketch.temple, around), "temple");
    if (site.hasCitadel && room > 8 && !isDrawn("castle")) {
      const isEdge = (index: number) =>
        cells[index].beside.some(other => !(this.inside.size ? this.inside : new Set(this.order)).has(other));
      const candidates = (this.inside.size ? [...this.inside] : this.order).filter(
        index => !kinds.has(index) && isEdge(index)
      );
      const quiet = candidates.filter(index => !isMain(index));
      const list = quiet.length ? quiet : candidates;
      if (list.length) kinds.set(getPlace(this.sketch.citadel, list), "citadel");
    }

    const seaside = spacing * 0.75;
    for (const index of this.order) {
      if (kinds.has(index)) continue;
      const share = this.ranks.get(index) ?? 0.75;
      const lot = toShare(mix(site.seed, cells[index].id));
      const far = waters.getFar(cells[index].seed);
      if (this.inside.size && !this.inside.has(index) && !this.crowded.has(index)) kinds.set(index, "suburb");
      else if (site.hasPort && far < seaside && share < 0.8) kinds.set(index, "harbour");
      else if (share < 0.2) kinds.set(index, lot < 0.65 ? "rich" : "craft");
      else if (!this.inside.size && share > 0.7) kinds.set(index, "suburb");
      else
        kinds.set(
          index,
          lot < 0.1 ? "rich" : lot < 0.14 && !isMain(index) ? "park" : lot < 0.35 + share * 0.3 ? "poor" : "craft"
        );
    }
    for (const [index, kind] of this.drawnKinds) if (kind !== "field") kinds.set(index, kind);
  }

  private buildWard(index: number): void {
    const { corners, ring, id } = this.cells[index];
    const kind = this.kinds.get(index)!;
    this.startChance(id);
    const isInside = this.inside.has(index);
    const mainWidth = clamp(this.radius / 60, 7, 13);
    const ground = inset(ring, i => {
      const after = (i + 1) % corners.length;
      const key = getSideKey(corners[i], corners[after]);
      if (this.wallSides.has(key)) return isInside ? WALL / 2 + 4 : 14;
      const bank = -this.waters.getFar(between(ring[i], ring[after], 0.5)); // the street runs along the water, not in it
      return Math.max(this.mainSides.has(key) ? mainWidth / 2 : STREET / 2, bank > 0 ? bank + 5 : 0);
    });
    const ward: Ward = { kind, ring, blocks: [] };
    if (!ground.length) return;

    if (kind === "park") this.plant(ground, 0.012);
    else if (kind === "temple") this.buildTemple(ward, ground);
    else if (kind === "citadel") this.buildCitadel(ward, ground);
    else if (kind !== "plaza") this.buildHouses(ward, ground, kind);
    const houses = ward.blocks.reduce((sum, block) => sum + block.houses.length, 0);
    if (kind === "suburb" && houses < 2 && !this.drawnKinds.has(index)) return;
    this.built.add(index);
    this.result.wards.push(ward);
  }

  private isDry = (ring: Point[]): boolean => ring.every(point => this.waters.getFar(point) > 3);

  private plant(ground: Point[], density: number): void {
    const [start, middle] = [getLongestSide(ground), getMiddle(ground)];
    const count = getArea(ground) * density;
    for (let i = 0; i < count; i++) {
      const corner = ground[(start + Math.floor(this.random() * ground.length)) % ground.length];
      const next = ground[(ground.indexOf(corner) + 1) % ground.length];
      const place = between(middle, between(corner, next, this.random()), Math.sqrt(this.random()) * 0.95);
      if (this.waters.getFar(place) > 3) this.result.trees.push(place);
    }
  }

  private buildHouses(ward: Ward, ground: Point[], kind: WardKind): void {
    const sizes: Partial<Record<WardKind, [block: number, lot: number, depth: number]>> = {
      harbour: [3600, 420, 17],
      rich: [3400, 330, 14],
      poor: [1300, 95, 9],
      suburb: [2600, 260, 10]
    };
    const [block, lot, depth] = sizes[kind] ?? [2200, 170, 11];
    const isSparse = kind === "suburb";
    for (const ring of divide(ground, block, ALLEY, this.random)) {
      const houses: Point[][] = [];
      for (const part of divide(ring, lot, 0, this.random)) {
        const middle = getMiddle(part);
        const isEmpty = this.random() < (isSparse ? 0.25 + this.getSolitude(middle) : 0.04);
        const house = isEmpty ? null : getHouse(part, ring, depth * (0.85 + 0.3 * this.random()));
        if (house && this.isDry(house)) houses.push(house);
        else if (this.random() < (kind === "poor" ? 0.15 : 0.5) && this.waters.getFar(middle) > 3)
          this.result.trees.push(middle);
      }
      if (houses.length) ward.blocks.push({ ring, houses });
    }
  }

  /** from 0 by a road to 0.75 far from all of them */
  private getSolitude(place: Point): number {
    return clamp((this.getRoadDistance(place) - 25) / 160, 0, 0.75);
  }

  /** a church that looks east, with its yard */
  private buildTemple(ward: Ward, ground: Point[]): void {
    const [x, y] = getMiddle(ground);
    const room = Math.min(
      ...ground.map((point, i) => getDistanceToSide([x, y], point, ground[(i + 1) % ground.length]))
    );
    const half = Math.min(room * 0.85, 45);
    const turn = (this.random() - 0.5) * 0.5;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const ring = getChurch(half).map(([u, v]): Point => [x + u * cos - v * sin, y + u * sin + v * cos]);
    this.result.landmarks.push({ kind: "temple", rings: [ring] });
    ward.blocks.push({ ring: ground, houses: [] });
    for (const point of ground) if (this.random() < 0.8) this.result.trees.push(between([x, y], point, 0.86));
  }

  /** a ring of walls of its own, a keep and a few halls */
  private buildCitadel(ward: Ward, ground: Point[]): void {
    const walls = inset(ground, () => 9);
    if (!walls.length || !this.isDry(walls)) {
      this.buildHouses(ward, ground, "rich");
      return;
    }
    this.result.walls.push([...walls, walls[0]]);
    this.result.towers.push(...walls);
    const court = inset(walls, () => 7);
    if (!court.length) return;
    const [x, y] = getMiddle(court);
    const turn = this.random() * Math.PI;
    const half = clamp(Math.sqrt(getArea(court)) * 0.13, 7, 16);
    const keep = [0, 1, 2, 3].map((i): Point => {
      const angle = turn + (i * Math.PI) / 2;
      return [x + Math.cos(angle) * half * Math.SQRT2, y + Math.sin(angle) * half * Math.SQRT2];
    });
    this.result.landmarks.push({ kind: "keep", rings: [keep] });
    const houses = divide(court, 420, 5, this.random)
      .map(part => getHouse(part, court, 11))
      .filter((house): house is Point[] => house?.every(point => getDistance(point, [x, y]) > half * 1.7) ?? false);
    ward.blocks.push({ ring: court, houses: houses.filter(() => this.random() < 0.7) });
  }

  /** a building drawn by hand stands where it is told to: houses and trees make room */
  private buildLandmark(landmark: DrawnLandmark): void {
    const { rings, yard, walls, towers } = getLandmark(landmark);
    const { result } = this;
    const far = Math.max(...yard.map(point => getDistance(point, [landmark.x, landmark.y])));
    const isAway = ([x, y]: Point, gap: number) => getLength(x - landmark.x, y - landmark.y) > far + gap;
    const isClear = (house: Point[]) =>
      isAway(house[0], 80) ||
      !(house.some(point => polygonContains(yard, point)) || yard.some(point => polygonContains(house, point)));
    for (const { blocks } of result.wards) for (const block of blocks) block.houses = block.houses.filter(isClear);
    result.trees = result.trees.filter(tree => isAway(tree, 0) || !polygonContains(yard, tree));
    result.landmarks.push({ kind: landmark.kind, rings, yard });
    result.walls.push(...walls);
    result.towers.push(...towers);
  }

  /** piers where the water is nearest to the middle, straight out */
  private buildPiers(): void {
    this.startChance(3);
    const { waters, radius, spacing } = this;
    const built = this.order.map(index => this.cells[index].seed);
    const places = waters
      .getShoreline()
      .filter(({ place }) => built.some(seed => getDistance(seed, place) < spacing))
      .sort((a, b) => Math.hypot(...a.place) - Math.hypot(...b.place));
    const isBridge = (place: Point) =>
      this.result.bridges.some(({ from, to }) => getDistanceToSide(place, from, to) < 30);
    const taken: Point[] = [];
    const lines: [from: Point, to: Point][] = [];
    const count = clamp(Math.round(2 + this.site.people / 6000), 2, 10);
    for (const { place, way } of places) {
      if (taken.length === count) break;
      if (taken.some(other => getDistance(other, place) < 42) || isBridge(place)) continue;
      const at = (far: number): Point => [place[0] + way[0] * far, place[1] + way[1] * far];
      const longest = clamp(24 + radius * 0.07, 28, 95) * (0.7 + 0.5 * this.random());
      let length = 0;
      // the water has to grow deeper all the way: across a river it grows shallow again
      for (let far = 8; far <= longest; far += 4) {
        if (waters.getFar(at(far)) > -far * 0.55 + 3) break;
        if (isBridge(at(far)) || lines.some(line => getDistanceToSide(at(far), ...line) < BERTH)) break;
        length = far;
      }
      if (length < 16) continue;
      taken.push(place);
      const half = 2.5;
      const [from, to] = [at(-5), at(length)];
      lines.push([from, to]);
      const [dx, dy] = [-way[1] * half, way[0] * half];
      this.result.piers.push([
        [from[0] - dx, from[1] - dy],
        [to[0] - dx, to[1] - dy],
        [to[0] + dx, to[1] + dy],
        [from[0] + dx, from[1] + dy]
      ]);
    }
  }
}

/** the house of a lot: what lies along the street the lot opens to. None for a lot with no street: that is a yard */
function getHouse(lot: Point[], block: Point[], depth: number): Point[] | null {
  let [front, longest] = [-1, 3];
  for (let i = 0; i < lot.length; i++) {
    const [a, b] = [lot[i], lot[(i + 1) % lot.length]];
    const length = getDistance(a, b);
    if (length <= longest) continue;
    const middle = between(a, b, 0.5);
    if (block.some((point, j) => getDistanceToSide(middle, point, block[(j + 1) % block.length]) < 0.05))
      [front, longest] = [i, length];
  }
  if (front < 0) return null;
  const [a, b] = [lot[front], lot[(front + 1) % lot.length]];
  const [mx, my] = getMiddle(lot);
  let [nx, ny] = [(a[1] - b[1]) / longest, (b[0] - a[0]) / longest];
  if ((mx - a[0]) * nx + (my - a[1]) * ny < 0) [nx, ny] = [-nx, -ny];
  const house = cut(lot, [a[0] + nx * depth, a[1] + ny * depth], -nx, -ny);
  return house.length > 2 && getArea(house) > 20 ? house : null;
}
