// The land between the cities seen from close by: woods, fields, villages and the lanes between them, the shade of the
// hills. None of it is kept anywhere. A tile finds it from what the cells tell of a place and from chance that hangs on
// the place alone, so that all tiles agree; each level draws what has grown large enough to be seen, faint at first

import { contours } from "d3";
import { getHills, getNoise, getRoughNoise, mix, seedOf, toShare } from "@/utils/noiseUtils";
import type { Frame } from "./local-path";
import type { Box } from "./path-geometry";
import type { Canvas2D } from "./tile-painter";

export interface Countryside {
  cells: Float64Array; // CELL_STEP numbers a cell: x, y, the share of woods, the share of fields, the height, all 0 to 1
  towns: Float64Array; // TOWN_STEP numbers a burg: x, y and how far its houses reach
  spacing: number; // map units between cells
  meter: number; // map units in a metre
  seed: number;
}

export const CELL_STEP = 5;
export const TOWN_STEP = 3;
export const WATER = -1; // the height of a cell of water

export interface CountryOp {
  country: string; // the shape that tells the land
  woods: string;
  fields: readonly string[]; // the first one also stands for all of them seen from afar
  lanes: string;
  roofs: string;
  shade: number; // how dark the shade of the hills is, up to 1
}

export interface CountryTools {
  createPath: () => Path2D;
  createPicture: (pixels: Uint8ClampedArray<ArrayBuffer>, size: number) => CanvasImageSource; // a square one
}

export const isCountryside = (shape: unknown): shape is Countryside =>
  typeof shape === "object" && shape !== null && "towns" in shape;

/**
 * Where two of them look different: the box around the cells and the burgs that changed, as far as those count. null
 * when they are the same, undefined when that can be anywhere
 */
export function getCountryChange(before: Countryside, after: Countryside): Box | null | undefined {
  const isAlike = before.spacing === after.spacing && before.meter === after.meter && before.seed === after.seed;
  if (!isAlike || before.cells.length !== after.cells.length) return undefined;
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const add = (x: number, y: number, reach: number) => {
    [box.x0, box.y0] = [Math.min(box.x0, x - reach), Math.min(box.y0, y - reach)];
    [box.x1, box.y1] = [Math.max(box.x1, x + reach), Math.max(box.y1, y + reach)];
  };
  const reach = REACH * after.spacing + 2 * VILLAGES * after.meter; // a village that goes takes its lanes with it
  for (let at = 0; at < after.cells.length; at += CELL_STEP) {
    let isSame = true;
    for (let i = at; i < at + CELL_STEP; i++) if (before.cells[i] !== after.cells[i]) isSame = false;
    if (isSame) continue;
    add(before.cells[at], before.cells[at + 1], reach);
    add(after.cells[at], after.cells[at + 1], reach);
  }
  // burgs keep their order: a new one comes last
  for (let at = 0; at < Math.max(before.towns.length, after.towns.length); at += TOWN_STEP) {
    const [old, now] = [before.towns, after.towns];
    if (old[at] === now[at] && old[at + 1] === now[at + 1] && old[at + 2] === now[at + 2]) continue;
    if (at < old.length) add(old[at], old[at + 1], reach + old[at + 2]);
    if (at < now.length) add(now[at], now[at + 1], reach + now[at + 2]);
  }
  return box.x0 <= box.x1 ? box : null;
}

// all sizes from here on are in metres, all distances on a tile in pixels
const TREE = 14; // between trees
const TREE_PIXELS = 7; // from here on they are drawn one by one: from farther off a wood is one soft patch
const LEAF_PIXELS = 4; // between the points the light on such a patch is worked out at
const DENSEST = 0.92; // share of the land: no wood is without a clearing
const EDGE_PIXELS = 6; // between the points the edge of woods and farmland is read off
const WOOD_WAVES = [9000, 4200, 2000, 900, 400, 160];
const FIELD_WAVES = [6000, 2500, 1000, 400];
const FIELD = { length: 170, width: 105 };
const FIELD_PIXELS = 5; // of a field at least: from farther off all of them are one
const [WARP, WARP_WAVE] = [550, 2600]; // how far and how often the rows of fields turn
const VILLAGES = 4200; // between villages, where they are densest
const HOUSE = 21; // between houses
const SHADE_PIXELS = 8; // between the points the shade is worked out at

const clamp = (value: number, low = 0, high = 1): number => Math.min(Math.max(value, low), high);

/** from 0 to 1 as something grows from too small to be seen to as large as it is clear, in pixels */
const fade = (pixels: number, from: number, to: number): number => clamp(Math.log(pixels / from) / Math.log(to / from));

/** a number for a place on a grid of up to 2^25 rows */
const getKey = (column: number, row: number): number => column * 2 ** 26 + row;

/** what is found for a place on a grid, looked for once */
function remember<T>(known: Map<number, T>, column: number, row: number, find: (column: number, row: number) => T): T {
  const key = getKey(column, row);
  const found = known.get(key);
  if (found !== undefined) return found;
  const made = find(column, row);
  known.set(key, made);
  return made;
}

const REACH = 2.1; // cells told around a place count toward it, in spacings
const lands = new WeakMap<Countryside, Land>();

function getLand(country: Countryside): Land {
  const known = lands.get(country) ?? new Land(country);
  lands.set(country, known);
  return known;
}

/** lists the numbers of a list that lie near a place, by the square they are in */
class Squares {
  private readonly squares = new Map<number, number[]>();

  constructor(
    list: Float64Array,
    step: number,
    private readonly size: number
  ) {
    for (let at = 0; at < list.length; at += step) {
      const key = getKey(Math.floor(list[at] / size), Math.floor(list[at + 1] / size));
      const square = this.squares.get(key);
      square ? square.push(at) : this.squares.set(key, [at]);
    }
  }

  visit(x: number, y: number, reach: number, see: (at: number) => void): void {
    const toSquare = (place: number) => Math.floor(place / this.size);
    for (let column = toSquare(x - reach); column <= toSquare(x + reach); column++) {
      for (let row = toSquare(y - reach); row <= toSquare(y + reach); row++) {
        const square = this.squares.get(getKey(column, row));
        if (square) for (let i = 0; i < square.length; i++) see(square[i]);
      }
    }
  }
}

interface Village {
  x: number;
  y: number;
  radius: number;
  seed: number;
  isTown?: boolean;
}

type Sample = [woods: number, fields: number, height: number];

/** a value at points all over a tile and a little around it, the same points for all tiles of a level */
interface Grid {
  values: Float64Array;
  size: number; // points in a row
  gap: number; // meters between them
  x: number; // the first one
  y: number;
}

/** What the cells tell of any place, smoothly from one to the next, and where people live. Places are in metres */
class Land {
  private readonly size: number;
  private readonly cells: Squares;
  private readonly towns: Squares;
  private readonly villages = new Map<number, Village | null>();
  private readonly samples = new Map<number, Sample>();

  constructor(private country: Countryside) {
    this.size = country.spacing * REACH;
    this.cells = new Squares(country.cells, CELL_STEP, this.size);
    this.towns = new Squares(country.towns, TOWN_STEP, this.size);
  }

  isLand(x: number, y: number): boolean {
    const { cells, meter } = this.country;
    [x, y] = [x * meter, y * meter];
    let [nearest, height] = [Infinity, WATER];
    this.cells.visit(x, y, this.size / 2, at => {
      const distance = (cells[at] - x) ** 2 + (cells[at + 1] - y) ** 2;
      if (distance >= nearest) return;
      nearest = distance;
      height = cells[at + 4];
    });
    return height !== WATER;
  }

  read(x: number, y: number): Sample {
    const { cells, meter } = this.country;
    [x, y] = [x * meter, y * meter];
    let [woods, fields, height, total] = [0, 0, 0, 0];
    this.cells.visit(x, y, this.size, at => {
      if (cells[at + 4] === WATER) return;
      const near = 1 - ((cells[at] - x) ** 2 + (cells[at + 1] - y) ** 2) / (this.size * this.size);
      if (near <= 0) return;
      const weight = near * near * near;
      woods += cells[at + 2] * weight;
      fields += cells[at + 3] * weight;
      height += cells[at + 4] * weight;
      total += weight;
    });
    return total ? [woods / total, fields / total, height / total] : [0, 0, 0];
  }

  /** a share there, read off points that are the same for all who ask: between them it changes evenly */
  getShare(x: number, y: number, what: 0 | 1): number {
    const step = (this.country.spacing / this.country.meter) * 0.25;
    const [column, row] = [Math.floor(x / step), Math.floor(y / step)];
    const [tx, ty] = [x / step - column, y / step - row];
    const sample = (column: number, row: number): Sample => this.read(column * step, row * step);
    const readPoint = (column: number, row: number): number => remember(this.samples, column, row, sample)[what];
    const top = readPoint(column, row) * (1 - tx) + readPoint(column + 1, row) * tx;
    const bottom = readPoint(column, row + 1) * (1 - tx) + readPoint(column + 1, row + 1) * tx;
    return top * (1 - ty) + bottom * ty;
  }

  getTowns(x: number, y: number, reach: number): Village[] {
    const { towns, meter, seed } = this.country;
    const found: Village[] = [];
    this.towns.visit(x * meter, y * meter, reach * meter + this.size, at => {
      const town = { x: towns[at] / meter, y: towns[at + 1] / meter, radius: towns[at + 2] / meter };
      if (Math.hypot(town.x - x, town.y - y) > reach + town.radius) return;
      found.push({ ...town, isTown: true, seed: seedOf(seed + 12, Math.round(town.x), Math.round(town.y)) });
    });
    return found;
  }

  /** the village of a square of land, or a burg in its place */
  getVillage(column: number, row: number): Village | null {
    return remember(this.villages, column, row, (column, row) => this.findVillage(column, row));
  }

  private findVillage(column: number, row: number): Village | null {
    const seed = seedOf(this.country.seed + 11, column, row);
    const isHere = ({ x, y }: Village) => Math.floor(x / VILLAGES) === column && Math.floor(y / VILLAGES) === row;
    const town = this.getTowns((column + 0.5) * VILLAGES, (row + 0.5) * VILLAGES, VILLAGES).find(isHere);
    if (town) return town;

    const x = (column + 0.2 + 0.6 * toShare(mix(seed, 1))) * VILLAGES;
    const y = (row + 0.2 + 0.6 * toShare(mix(seed, 2))) * VILLAGES;
    const fields = this.read(x, y)[1];
    if (fields < 0.06 || toShare(mix(seed, 3)) > Math.min(fields * 1.8, 0.95)) return null;
    const isDry = [-1, 0, 1].every(dx => [-1, 0, 1].every(dy => this.isLand(x + dx * 400, y + dy * 400)));
    if (!isDry || this.getTowns(x, y, 1500).length) return null;
    return { x, y, radius: 70 + 130 * toShare(mix(seed, 4)) * (0.5 + fields / 2), seed };
  }

  /** the villages a village has a lane to: the next ones to the right, below and sometimes across */
  getLanes(column: number, row: number): { to: Village; seed: number }[] {
    const from = this.getVillage(column, row);
    if (!from) return [];
    const across = toShare(mix(from.seed, 6));
    const steps = [[1, 0], [0, 1], ...(across < 0.35 ? [[1, across < 0.17 ? 1 : -1]] : [])];
    return steps.flatMap(([dx, dy]) => {
      const to = this.getVillage(column + dx, row + dy);
      const isDry = (t: number) => this.isLand(from.x + (to!.x - from.x) * t, from.y + (to!.y - from.y) * t);
      return to && [0.15, 0.3, 0.45, 0.6, 0.75, 0.9].every(isDry) ? { to, seed: mix(from.seed, 10 + dx * 3 + dy) } : [];
    });
  }
}

/** Paint what the land between the cities looks like on a tile. False when nothing of it is there */
export function paintCountryside(
  canvas: Canvas2D,
  country: Countryside,
  op: CountryOp,
  box: Box,
  frame: Frame,
  tools: CountryTools
): boolean {
  return new CountryPainter(canvas, country, op, box, frame, tools).paint();
}

class CountryPainter {
  private readonly land: Land;
  private readonly scale: number; // pixels in a metre
  private readonly x0: number; // the tile in metres
  private readonly y0: number;
  private readonly x1: number;
  private readonly y1: number;
  private readonly settled: Village[]; // whose houses reach the tile
  private readonly clearings: Village[]; // the ones that show: a smaller one is but a speck
  private isPainted = false;

  constructor(
    private canvas: Canvas2D,
    private country: Countryside,
    private op: CountryOp,
    box: Box,
    private frame: Frame,
    private tools: CountryTools
  ) {
    const { meter } = country;
    this.land = getLand(country);
    this.scale = frame.density * meter;
    [this.x0, this.y0, this.x1, this.y1] = [box.x0 / meter, box.y0 / meter, box.x1 / meter, box.y1 / meter];

    const [x, y, half] = [(this.x0 + this.x1) / 2, (this.y0 + this.y1) / 2, (this.x1 - this.x0) / 2];
    const villages = this.listSquares(1).flatMap(([column, row]) => this.land.getVillage(column, row) ?? []);
    const isTown = new Set(this.land.getTowns(x, y, half * 1.5).map(town => town.seed));
    this.settled = [
      ...this.land.getTowns(x, y, half * 1.5),
      ...villages.filter(({ seed }) => !isTown.has(seed))
    ].filter(({ x, y, radius }) => this.isNear(x, y, radius * 1.2 + (3 * EDGE_PIXELS) / this.scale));
    this.clearings = this.settled.filter(({ radius }) => radius * 1.2 * this.scale >= EDGE_PIXELS);
  }

  paint(): boolean {
    const { canvas } = this;
    canvas.globalCompositeOperation = "source-over";
    canvas.lineCap = "round";
    canvas.lineJoin = "round";
    canvas.setLineDash([]);
    this.paintFields();
    this.paintLanes();
    this.paintWoods();
    this.paintHouses();
    if (this.op.shade > 0) this.paintShade();
    canvas.globalAlpha = 1;
    return this.isPainted;
  }

  private toX = (x: number): number => (x * this.country.meter - this.frame.x) * this.frame.density;
  private toY = (y: number): number => (y * this.country.meter - this.frame.y) * this.frame.density;

  private isNear = (x: number, y: number, reach: number): boolean =>
    x + reach > this.x0 && x - reach < this.x1 && y + reach > this.y0 && y - reach < this.y1;

  /** the squares of land of the villages on the tile, and so many around them */
  private listSquares(around: number): [number, number][] {
    const list: [number, number][] = [];
    const [column0, column1] = [Math.floor(this.x0 / VILLAGES) - around, Math.floor(this.x1 / VILLAGES) + around];
    const [row0, row1] = [Math.floor(this.y0 / VILLAGES) - around, Math.floor(this.y1 / VILLAGES) + around];
    for (let column = column0; column <= column1; column++)
      for (let row = row0; row <= row1; row++) list.push([column, row]);
    return list;
  }

  private fill(path: Path2D, color: string, alpha: number): void {
    if (!alpha) return;
    this.canvas.globalAlpha = alpha;
    this.canvas.fillStyle = color;
    this.canvas.fill(path, "nonzero");
    this.isPainted = true;
  }

  private stroke(path: Path2D, color: string, alpha: number, width: number): void {
    this.canvas.globalAlpha = alpha;
    this.canvas.strokeStyle = color;
    this.canvas.lineWidth = width;
    this.canvas.stroke(path);
    this.isPainted = true;
  }

  /** below 0 where a place belongs to a village or a burg: their edge is no circle */
  private getClearance(x: number, y: number): number {
    let clearance = Infinity;
    for (const { x: placeX, y: placeY, radius, seed } of this.clearings) {
      const [dx, dy, reach] = [placeX - x, placeY - y, radius * 1.2];
      const distance = dx * dx + dy * dy;
      if (distance >= reach * reach) continue;
      const edge = reach * (0.75 + 0.25 * getNoise(seed, x / 90, y / 90));
      clearance = Math.min(clearance, Math.sqrt(distance) / edge - 1);
    }
    return clearance;
  }

  /** over 0 where a kind of land is: where its share of the land is more than what chance asks for */
  private getCover(x: number, y: number, what: 0 | 1): number {
    const share = Math.min(this.land.getShare(x, y, what), DENSEST);
    if (share < 0.02) return -1;
    const finest = (4 * EDGE_PIXELS) / this.scale; // no detail finer than what is drawn
    const chance = getRoughNoise(this.country.seed + 21 + what * 20, x, y, what ? FIELD_WAVES : WOOD_WAVES, finest);
    return chance < share ? Math.min(share - chance, this.getClearance(x, y)) : share - chance;
  }

  private getWoods = (x: number, y: number): number => this.getCover(x, y, 0);
  private getFields = (x: number, y: number): number => this.getCover(x, y, 1);

  private readGrid(pixels: number, getValue: (x: number, y: number) => number): Grid {
    const gap = pixels / this.scale;
    const [column, row] = [Math.floor(this.x0 / gap) - 2, Math.floor(this.y0 / gap) - 2];
    const size = Math.ceil((this.x1 - this.x0) / gap) + 6;
    const values = new Float64Array(size * size);
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) values[j * size + i] = getValue((column + i) * gap, (row + j) * gap);
    return { values, size, gap, x: column * gap, y: row * gap };
  }

  /** the land where a value is over 0, with smooth edges */
  private traceLand(getValue: (x: number, y: number) => number): Path2D | null {
    const { values, size, gap, x, y } = this.readGrid(EDGE_PIXELS, getValue);
    if (!values.some(value => value > 0)) return null;
    const path = this.tools.createPath();
    const place = ([column, row]: number[]): [number, number] => [
      this.toX(x + (column - 0.5) * gap),
      this.toY(y + (row - 0.5) * gap)
    ];
    for (const ring of contours().size([size, size]).contour(Array.from(values), 0).coordinates.flat()) {
      const points = ring.slice(1).map(place); // the last one is the first again
      let [fromX, fromY] = points[points.length - 1];
      path.moveTo((fromX + points[0][0]) / 2, (fromY + points[0][1]) / 2);
      for (let i = 0; i < points.length; i++) {
        [fromX, fromY] = points[i];
        const [toX, toY] = points[(i + 1) % points.length];
        path.quadraticCurveTo(fromX, fromY, (fromX + toX) / 2, (fromY + toY) / 2);
      }
    }
    return path;
  }

  /** as round as a circle that small has to be: a path of thousands of true ones takes long to fill */
  private addDisc(path: Path2D, x: number, y: number, radius: number): void {
    const sides = clamp(Math.round(radius * 0.8), 6, 24);
    for (let i = 0; i < sides; i++) {
      const angle = ((i + 0.5) / sides) * 2 * Math.PI;
      const [px, py] = [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
      i ? path.lineTo(px, py) : path.moveTo(px, py);
    } // not closed: a fill does without, and a browser takes long over it
  }

  private paintFields(): void {
    const { op, scale } = this;
    const ground = this.traceLand(this.getFields);
    if (!ground) return;
    const shown = fade(scale * 600, 5, 45);
    this.fill(ground, op.fields[0], 0.5 * shown);
    const single = fade(FIELD.width * scale, FIELD_PIXELS, 2 * FIELD_PIXELS);
    if (!single) return;

    const { length, width } = FIELD;
    const tones = op.fields.map(() => this.tools.createPath());
    const [hedges, furrows, farms] = [this.tools.createPath(), this.tools.createPath(), this.tools.createPath()];
    const corners = new Map<number, [number, number]>();
    const findCorner = (column: number, row: number) => this.getFieldCorner(column, row);
    const getCorner = (column: number, row: number) => remember(corners, column, row, findCorner);

    for (let column = Math.floor((this.x0 - WARP) / length) - 1; column <= (this.x1 + WARP) / length; column++) {
      for (let row = Math.floor((this.y0 - WARP) / width) - 1; row <= (this.y1 + WARP) / width; row++) {
        const [a, b] = [getCorner(column, row), getCorner(column + 1, row)];
        const [c, d] = [getCorner(column + 1, row + 1), getCorner(column, row + 1)];
        const [x, y] = [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4];
        if (!this.isNear(x, y, length)) continue;
        const own = seedOf(this.country.seed + 4, column, row);
        if (toShare(own) > 0.94 || this.getFields(x, y) <= 0 || this.getWoods(x, y) > 0) continue;
        const ring = [a, b, c, d].map(([x, y]): [number, number] => [this.toX(x), this.toY(y)]);
        for (const path of [tones[Math.floor(toShare(mix(own, 1)) * tones.length)], hedges]) addRing(path, ring);
        if (width * scale > 50) addFurrows(furrows, ring, mix(own, 2));
        if (toShare(mix(own, 3)) < 0.05) this.addHouse(farms, a[0], a[1], toShare(mix(own, 4)) * Math.PI, 1.2);
      }
    }
    for (const [index, path] of tones.entries()) this.fill(path, op.fields[index], 0.75 * single);
    const isClose = fade(width * scale, 14, 40);
    if (isClose) this.stroke(hedges, op.woods, 0.4 * isClose, Math.max(1, 2.5 * scale));
    if (width * scale > 50) this.stroke(furrows, "#000", 0.08, Math.max(0.7, 1.5 * scale));
    if (HOUSE * scale > 6) this.fill(farms, op.roofs, 1);
  }

  /** the rows of fields bend this way and that, and no corner is where it was meant to be */
  private getFieldCorner(column: number, row: number): [number, number] {
    const { seed } = this.country;
    const own = seedOf(seed + 3, column, row);
    const [x, y] = [column * FIELD.length, row * FIELD.width];
    const bend = (chance: number) => (getNoise(seed + chance, x / WARP_WAVE, y / WARP_WAVE) - 0.5) * 2 * WARP;
    return [
      x + bend(5) + (toShare(own) - 0.5) * 0.3 * FIELD.length,
      y + bend(6) + (toShare(mix(own, 1)) - 0.5) * 0.3 * FIELD.width
    ];
  }

  /** a wood is a patch with the light on its crowns, and trees of all sizes once they are large enough */
  private paintWoods(): void {
    const { canvas, scale, op } = this;
    const patch = this.traceLand(this.getWoods);
    if (!patch) return;
    const shown = fade(scale * 600, 5, 45);
    canvas.save();
    canvas.translate(1.2, 1.8);
    this.fill(patch, "#000", 0.16 * shown);
    canvas.restore();
    this.fill(patch, op.woods, 0.05 + 0.8 * shown); // faint at first: the map is about something else there

    const single = fade(TREE * scale, TREE_PIXELS, 2 * TREE_PIXELS);
    canvas.save();
    canvas.clip(patch);
    this.paintCrowns(shown * (1 - 0.6 * single));
    canvas.restore();
    if (TREE * scale >= TREE_PIXELS) this.paintTrees();
  }

  /** the light on a wood from above: it is as uneven as its trees, or as many of them as a few pixels are wide */
  private paintCrowns(strength: number): void {
    const { seed } = this.country;
    const wave = 2 ** Math.ceil(Math.log2((3 * LEAF_PIXELS) / this.scale));
    const grid = this.readGrid(
      LEAF_PIXELS,
      (x, y) => getHills(seed + 51, x / wave, y / wave) + 2.2 * getHills(seed + 52, x / wave / 5, y / wave / 5)
    );
    this.layLight(grid, wave / grid.gap / 3, [0.12 * strength, 0.24 * strength]);
  }

  private paintTrees(): void {
    const { tools, scale } = this;
    const { seed } = this.country;
    const [shadows, light] = [tools.createPath(), tools.createPath()];
    const tones = [0, 0.1, 0.2].map(dark => ({ dark, path: tools.createPath() }));
    const size = TREE * scale;
    for (let column = Math.floor(this.x0 / TREE) - 1; column <= Math.floor(this.x1 / TREE) + 1; column++) {
      for (let row = Math.floor(this.y0 / TREE) - 1; row <= Math.floor(this.y1 / TREE) + 1; row++) {
        const own = seedOf(seed + 2, column, row);
        const [x, y] = [(column + toShare(own)) * TREE, (row + toShare(mix(own, 1))) * TREE];
        if (this.getWoods(x, y) <= 0) continue;
        const large = toShare(mix(own, 2));
        const [px, py, radius] = [this.toX(x), this.toY(y), size * (0.26 + 0.44 * large * large)];
        this.addCrown(shadows, px + size * 0.09, py + size * 0.14, radius, own);
        this.addCrown(tones[Math.floor(toShare(mix(own, 3)) * tones.length)].path, px, py, radius, own);
        this.addCrown(light, px - radius * 0.22, py - radius * 0.28, radius * 0.55, mix(own, 4));
      }
    }
    const shown = 0.4 + 0.6 * fade(size, TREE_PIXELS, 2 * TREE_PIXELS);
    this.fill(shadows, "#000", 0.22 * shown);
    for (const { dark, path } of tones) {
      this.fill(path, this.op.woods, shown);
      this.fill(path, "#000", dark * shown);
    }
    this.fill(light, "#fff", 0.1 * shown);
  }

  /** round, with bulges */
  private addCrown(path: Path2D, x: number, y: number, radius: number, own: number): void {
    const sides = clamp(Math.round(radius * 1.2), 6, 28);
    const [turn, bulge] = [toShare(mix(own, 7)) * 6, 0.06 + 0.1 * toShare(mix(own, 8))];
    for (let i = 0; i < sides; i++) {
      const angle = ((i + 0.5) / sides) * 2 * Math.PI;
      const reach = radius * (1 + bulge * (Math.sin(3 * angle + turn) + Math.sin(5 * angle + 2 * turn)));
      const [px, py] = [x + reach * Math.cos(angle), y + reach * Math.sin(angle)];
      i ? path.lineTo(px, py) : path.moveTo(px, py);
    } // not closed: a fill does without, and a browser takes long over it
  }

  private paintLanes(): void {
    const { scale } = this;
    const shown = fade(VILLAGES * scale, 40, 300);
    if (!shown) return;
    const path = this.tools.createPath();
    let isAny = false;
    for (const [column, row] of this.listSquares(2)) {
      for (const { to, seed } of this.land.getLanes(column, row)) {
        const from = this.land.getVillage(column, row)!;
        path.moveTo(this.toX(from.x), this.toY(from.y));
        this.wander(path, from.x, from.y, to.x, to.y, seed);
        isAny = true;
      }
    }
    if (!isAny) return;
    const width = Math.max(1, 5 * scale);
    if (width > 2.5) this.stroke(path, "#000", 0.18 * shown, width + 1.6);
    this.stroke(path, this.op.lanes, 0.9 * shown, width);
  }

  /** a lane goes where it can: off to a side at every half of the way, the less the shorter it gets */
  private wander(path: Path2D, ax: number, ay: number, bx: number, by: number, own: number): void {
    const [dx, dy] = [bx - ax, by - ay];
    const length = Math.hypot(dx, dy);
    if (length < 20 || length * this.scale < 6 || !this.isNear((ax + bx) / 2, (ay + by) / 2, length)) {
      path.lineTo(this.toX(bx), this.toY(by));
      return;
    }
    const aside = (toShare(own) - 0.5) * 0.3 * Math.min(1, length / 400);
    const [x, y] = [(ax + bx) / 2 - dy * aside, (ay + by) / 2 + dx * aside];
    this.wander(path, ax, ay, x, y, mix(own, 1));
    this.wander(path, x, y, bx, by, mix(own, 2));
  }

  /** a house of about ten metres by eight, turned */
  private addHouse(path: Path2D, x: number, y: number, turn: number, size: number): void {
    const [long, wide] = [Math.max(5.5 * size * this.scale, 0.9), Math.max(4 * size * this.scale, 0.8)];
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const [px, py] = [this.toX(x), this.toY(y)];
    const [ux, uy, vx, vy] = [long * cos, long * sin, -wide * sin, wide * cos];
    path.moveTo(px - ux - vx, py - uy - vy);
    path.lineTo(px + ux - vx, py + uy - vy);
    path.lineTo(px + ux + vx, py + uy + vy);
    path.lineTo(px - ux + vx, py - uy + vy);
  }

  /** the houses of the villages, and of the burgs until they have a plan of their own, along their streets */
  private paintHouses(): void {
    const { scale, op } = this;
    const shown = fade(VILLAGES * scale, 40, 200);
    if (!shown || !this.settled.length) return;
    const [ground, shadows, houses] = [this.tools.createPath(), this.tools.createPath(), this.tools.createPath()];
    const areHouses = HOUSE * scale > 2;
    for (const place of this.settled) {
      if (place.isTown) continue; // the cities have a painter of their own
      if (place.radius * scale > 4) this.addGround(ground, place);
      if (areHouses) this.addHouses(houses, HOUSE * scale > 8 ? shadows : null, place);
      else this.addDisc(houses, this.toX(place.x), this.toY(place.y), Math.max(place.radius * 0.6 * scale, 1.6));
    }
    this.fill(ground, op.lanes, 0.6 * shown);
    this.fill(shadows, "#000", 0.2);
    this.fill(houses, op.roofs, shown * (areHouses ? 1 : 0.7));
  }

  /** the ground a place is built on */
  private addGround(path: Path2D, { x, y, radius, seed }: Village): void {
    const sides = 60;
    const ring = Array.from({ length: sides }, (_, i): [number, number] => {
      const angle = (i / sides) * 2 * Math.PI;
      const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
      const reach = radius * (0.8 + 0.35 * getNoise(seed, dx * 3 + 9, dy * 3 + 9));
      return [this.toX(x + dx * reach), this.toY(y + dy * reach)];
    });
    addRing(path, ring);
  }

  private addHouses(path: Path2D, shadows: Path2D | null, { x, y, radius, seed }: Village): void {
    const turn = toShare(mix(seed, 7)) * Math.PI;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const count = Math.ceil(radius / HOUSE);
    const bend = radius / 3; // of the streets: none in the middle, so that the place stays where it is
    const wave = 2 * radius + 200;
    const sway = (chance: number, atX: number, atY: number) => getNoise(seed + chance, atX / wave, atY / wave);
    const [stillX, stillY] = [sway(1, x, y), sway(2, x, y)];
    for (let u = -count; u <= count; u++) {
      for (let v = -count; v <= count; v++) {
        if (v % 5 === 0 || u % 7 === 0) continue; // the streets
        const [flatX, flatY] = [x + (u * cos - v * sin) * HOUSE, y + (u * sin + v * cos) * HOUSE];
        if (!this.isNear(flatX, flatY, HOUSE + bend)) continue;
        const own = seedOf(seed, u, v);
        const far = (u * u + v * v) / (count * count);
        if (toShare(own) > 1.1 - far * (0.7 + 0.7 * getNoise(seed, flatX / 120, flatY / 120))) continue;
        const hx = flatX + (sway(1, flatX, flatY) - stillX) * bend + toShare(mix(own, 1)) * 5;
        const hy = flatY + (sway(2, flatX, flatY) - stillY) * bend + toShare(mix(own, 2)) * 5;
        const lean = turn + (toShare(mix(own, 3)) - 0.5) * 0.25;
        const size = 1 + 0.6 * toShare(mix(own, 4));
        if (shadows) this.addHouse(shadows, hx + 1.5, hy + 2, lean, size);
        this.addHouse(path, hx, hy, lean, size);
      }
    }
  }

  /** the hills of the land, the higher the rougher */
  private paintShade(): void {
    const { scale, land } = this;
    const { seed, spacing, meter } = this.country;
    const spread = spacing / meter;
    const waves: number[] = [];
    for (let wave = spread / 2; wave > (3 * SHADE_PIXELS) / scale && waves.length < 12; wave /= 2) waves.push(wave);

    let top = 0;
    const grid = this.readGrid(SHADE_PIXELS, (x, y) => {
      const height = land.read(x, y)[2];
      top = Math.max(top, height);
      const rough = clamp((height - 0.08) * 2.2);
      let ridges = 0;
      for (let k = 0; rough && k < waves.length; k++) {
        const [cos, sin] = [Math.cos(k) / waves[k], Math.sin(k) / waves[k]]; // each lies its own way
        ridges += (0.5 - Math.abs(getHills(seed + 60 + k, x * cos - y * sin, x * sin + y * cos))) * waves[k];
      }
      return height * spread * 0.9 + ridges * rough * 0.5;
    });
    if (top < 0.03) return;
    const strength = fade(scale * 600, 5, 45) * this.op.shade;
    this.layLight(grid, 0.9 / grid.gap, [0.4 * strength, 0.55 * strength]);
  }

  /** the light comes from the upper left: a picture of a point every few pixels, laid over the tile */
  private layLight({ values, size, gap, x, y }: Grid, steepness: number, [light, dark]: [number, number]): void {
    const side = size - 1; // a slope takes the next point too
    const pixels = new Uint8ClampedArray(side * side * 4);
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const at = j * size + i;
        const rise = values[at + 1] + values[at + size] - 2 * values[at];
        const lit = clamp(rise * steepness, -1, 1); // a slope that rises away from the light faces it
        const pixel = (j * side + i) * 4;
        pixels.fill(lit > 0 ? 255 : 0, pixel, pixel + 3);
        pixels[pixel + 3] = Math.abs(lit) * 255 * (lit > 0 ? light : dark);
      }
    }
    this.canvas.globalAlpha = 1;
    const wide = side * gap * this.scale;
    this.canvas.drawImage(this.tools.createPicture(pixels, side), this.toX(x), this.toY(y), wide, wide);
    this.isPainted = true;
  }
}

function addRing(path: Path2D, ring: [number, number][]): void {
  path.moveTo(...ring[3]);
  for (const [x, y] of ring) path.lineTo(x, y);
}

function addFurrows(path: Path2D, [a, b, c, d]: [number, number][], own: number): void {
  const count = 8 + Math.floor(toShare(own) * 6);
  for (let i = 1; i < count; i++) {
    const t = i / count;
    path.moveTo(a[0] + (d[0] - a[0]) * t, a[1] + (d[1] - a[1]) * t);
    path.lineTo(b[0] + (c[0] - b[0]) * t, b[1] + (c[1] - b[1]) * t);
  }
}
