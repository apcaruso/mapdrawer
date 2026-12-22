// Cities on the tiles: each level draws what has grown large enough to be seen, from a patch of roofs to single houses.
// The plans are made here, in the worker, when a tile first shows a city
import { type CityPlan, type CitySite, getCitySize, planCity, type Ward } from "@/generators/city-generator";
import { getMiddle, type Point } from "@/utils/convexUtils";
import { mix } from "@/utils/noiseUtils";
import type { Frame } from "./local-path";
import { type Box, intersects, pad } from "./path-geometry";
import type { Canvas2D } from "./tile-painter";

export interface City {
  x: number; // of its middle on the map
  y: number;
  reach: number; // map units around it that may show it
  meter: number; // map units in a metre
  key: string; // the same for the same site
  site: CitySite;
}

export interface CityOp {
  city: string; // its shape
  part: "ground" | "water"; // what stands on the land, or over the water
  ground: string;
  streets: string;
  yards: string;
  roofs: readonly string[];
  walls: string;
  landmarks: string;
  trees: string;
  wood: string; // of piers
}

export const isCity = (shape: unknown): shape is City => typeof shape === "object" && shape !== null && "site" in shape;

export const getCityBox = ({ x, y, reach }: City): Box => pad({ x0: x, y0: y, x1: x, y1: y }, reach);

const plans = new Map<string, CityPlan>();
const KNOWN_PLANS = 40;

function getPlan({ key, site }: City): CityPlan {
  const plan = plans.get(key) ?? planCity(site);
  plans.delete(key);
  plans.set(key, plan); // the last one asked for comes last
  if (plans.size > KNOWN_PLANS) plans.delete(plans.keys().next().value!);
  return plan;
}

const clamp = (value: number): number => Math.min(Math.max(value, 0), 1);

/** from 0 to 1 as something grows from too small to be seen to as large as it is clear, in pixels */
const fade = (pixels: number, from: number, to: number): number => clamp(Math.log(pixels / from) / Math.log(to / from));

/** how many pixels a city reaches when its plan starts to show in place of its icon, and when there is nothing else */
export const [PLAN_FROM, PLAN_FULL] = [9, 26];
export const getPlanShare = (pixels: number): number => fade(pixels, PLAN_FROM, PLAN_FULL);

/** Paint a part of a city on a tile. False when nothing of it is there */
export function paintCity(
  canvas: Canvas2D,
  city: City,
  op: CityOp,
  box: Box,
  frame: Frame,
  createPath: () => Path2D
): boolean {
  if (!intersects(getCityBox(city), box)) return false;
  const painter = new CityPainter(canvas, city, getPlan(city), op, box, frame, createPath);
  const isPainted = op.part === "ground" ? painter.paintGround() : painter.paintWater();
  canvas.globalAlpha = 1;
  return isPainted;
}

const boxes = new WeakMap<object, Box>();

/** the box around some points, in metres */
function getBoxOf(ring: Point[]): Box {
  const known = boxes.get(ring);
  if (known) return known;
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of ring) {
    [box.x0, box.y0] = [Math.min(box.x0, x), Math.min(box.y0, y)];
    [box.x1, box.y1] = [Math.max(box.x1, x), Math.max(box.y1, y)];
  }
  boxes.set(ring, box);
  return box;
}

class CityPainter {
  private readonly scale: number; // pixels in a metre
  private readonly x0: number; // the pixel its middle is at
  private readonly y0: number;
  private readonly box: Box; // the tile, in metres
  private readonly wards: Ward[]; // the ones that reach it
  private readonly shown: number;

  constructor(
    private readonly canvas: Canvas2D,
    { x, y, meter, site }: City,
    private readonly plan: CityPlan,
    private readonly op: CityOp,
    box: Box,
    frame: Frame,
    private readonly createPath: () => Path2D
  ) {
    this.scale = frame.density * meter;
    [this.x0, this.y0] = [(x - frame.x) * frame.density, (y - frame.y) * frame.density];
    const around = { x0: box.x0 - x, y0: box.y0 - y, x1: box.x1 - x, y1: box.y1 - y };
    this.box = pad(
      { x0: around.x0 / meter, y0: around.y0 / meter, x1: around.x1 / meter, y1: around.y1 / meter },
      12 // what walls, trees and shadows add to the outlines
    );
    this.wards = plan.wards.filter(({ ring }) => intersects(getBoxOf(ring), this.box));
    this.shown = getPlanShare(getPlanRadius(site) * this.scale);
  }

  paintGround(): boolean {
    if (!this.shown) return false;
    const { canvas, op, scale, wards } = this;
    canvas.globalCompositeOperation = "source-over";
    canvas.lineCap = "round";
    canvas.lineJoin = "round";
    canvas.setLineDash([]);

    const quays = this.plan.quays.filter(ring => intersects(getBoxOf(ring), this.box));
    const ground = this.trace([...wards.map(({ ring }) => ring), ...quays]);
    this.fill(ground, op.ground);
    this.stroke(ground, op.ground, 1.2);
    for (const { points, width } of this.plan.streets)
      this.stroke(this.traceLine(points), op.streets, Math.max(width * scale, 1));
    const parks = wards.filter(({ kind }) => kind === "park");
    this.fill(this.trace(parks.map(({ ring }) => ring)), op.trees, 0.35);

    if (scale < 0.09)
      this.paintRoofs(
        wards.filter(({ blocks }) => blocks.length).map(({ ring }) => ring),
        0.6
      );
    else this.paintBlocks();
    const yards = this.plan.landmarks.flatMap(({ yard }) =>
      yard && intersects(getBoxOf(yard), this.box) ? [yard] : []
    );
    if (yards.length) this.fill(this.trace(yards), op.yards);
    if (scale > 0.2) this.paintTrees();
    this.paintLandmarks();
    this.paintWalls();
    return true;
  }

  /** piers and bridges */
  paintWater(): boolean {
    const { op, scale, plan } = this;
    if (!this.shown || scale < 0.05) return false;
    const piers = plan.piers.filter(ring => intersects(getBoxOf(ring), this.box));
    const bridges = plan.bridges.filter(({ from, to }) => intersects(getBoxOf([from, to]), this.box));
    if (!piers.length && !bridges.length) return false;
    this.canvas.globalCompositeOperation = "source-over";
    this.canvas.setLineDash([]);
    const path = this.trace(piers);
    this.fill(path, op.wood);
    if (scale > 0.5) this.stroke(path, "#000", 0.6, 0.35);
    this.canvas.lineCap = "butt";
    for (const { from, to, width } of bridges) {
      const line = this.traceLine([from, to]);
      this.stroke(line, op.walls, Math.max(width * scale + 2, 2.4));
      this.stroke(line, op.streets, Math.max((width - 1.5) * scale, 1.2));
    }
    return true;
  }

  private paintRoofs(rings: Point[][], alpha: number): void {
    this.fill(this.trace(rings), this.op.roofs[0], alpha);
  }

  private paintBlocks(): void {
    const { op, scale, wards } = this;
    const blocks = wards.flatMap(ward => ward.blocks).filter(({ ring }) => intersects(getBoxOf(ring), this.box));
    this.fill(this.trace(blocks.map(({ ring }) => ring)), op.yards);
    if (scale < 0.18) {
      this.paintRoofs(
        blocks.filter(({ houses }) => houses.length).map(({ ring }) => ring),
        0.75
      );
      return;
    }

    const houses = blocks.flatMap(block => block.houses).filter(ring => intersects(getBoxOf(ring), this.box));
    if (scale > 0.7) this.fill(this.trace(houses, 1.6), "#000", 0.22);
    const tones = op.roofs.map((): Point[][] => []);
    for (const ring of houses) tones[getChance(ring) % tones.length].push(ring);
    for (const [index, rings] of tones.entries()) this.fill(this.trace(rings), op.roofs[index]);
    if (scale > 1.2) this.paintRidges(houses);
    if (scale > 0.35) this.stroke(this.trace(houses), "#000", Math.max(0.35 * scale, 0.5), 0.35);
  }

  /** a roof has a side in the light and one in the shade, with the ridge in between */
  private paintRidges(houses: Point[][]): void {
    const [shades, ridges] = [this.createPath(), this.createPath()];
    for (const ring of houses) {
      const ridge = getRidge(ring);
      if (!ridge) continue;
      const [from, to, dark] = ridge;
      this.addRing(shades, dark);
      ridges.moveTo(this.toX(from[0]), this.toY(from[1]));
      ridges.lineTo(this.toX(to[0]), this.toY(to[1]));
    }
    this.fill(shades, "#000", 0.13);
    this.stroke(ridges, "#fff", Math.max(0.3 * this.scale, 0.5), 0.3);
  }

  private paintTrees(): void {
    const { op, scale, plan } = this;
    const [shadows, crowns, light] = [this.createPath(), this.createPath(), this.createPath()];
    for (const tree of plan.trees) {
      const [x, y] = tree;
      if (x < this.box.x0 || x > this.box.x1 || y < this.box.y0 || y > this.box.y1) continue;
      const radius = 2.4 + (getChance([tree]) % 100) / 50;
      this.addDisc(shadows, x + 0.8, y + 1.1, radius);
      this.addDisc(crowns, x, y, radius);
      this.addDisc(light, x - radius * 0.25, y - radius * 0.3, radius * 0.5);
    }
    if (scale > 0.7) this.fill(shadows, "#000", 0.2);
    this.fill(crowns, op.trees);
    if (scale > 0.7) this.fill(light, "#fff", 0.12);
  }

  private paintLandmarks(): void {
    const { op, scale, plan } = this;
    if (scale < 0.05) return;
    const rings = plan.landmarks
      .flatMap(landmark => landmark.rings)
      .filter(ring => intersects(getBoxOf(ring), this.box));
    if (!rings.length) return;
    if (scale > 0.5) this.fill(this.trace(rings, 3), "#000", 0.25);
    const path = this.trace(rings);
    this.fill(path, op.landmarks);
    if (scale > 0.25) this.stroke(path, "#000", Math.max(0.5 * scale, 0.7), 0.5);
  }

  private paintWalls(): void {
    const { op, scale, plan } = this;
    const width = 4 * scale;
    const walls = plan.walls.filter(points => intersects(getBoxOf(points), this.box));
    for (const points of walls) {
      const line = this.traceLine(points);
      this.stroke(line, op.walls, Math.max(width, 1.1));
      if (width > 3) this.stroke(line, "#fff", width * 0.45, 0.22);
    }
    if (scale < 0.12) return;

    const towers = this.createPath();
    const isIn = ([x, y]: Point) => x > this.box.x0 && x < this.box.x1 && y > this.box.y0 && y < this.box.y1;
    for (const [x, y] of plan.towers.filter(isIn)) this.addDisc(towers, x, y, Math.max(4.2, 1.2 / scale));
    for (const { place, way } of plan.gates.filter(({ place }) => isIn(place))) {
      const [x, y] = place;
      const gap = this.traceLine([
        [x - way[0] * 4.5, y - way[1] * 4.5],
        [x + way[0] * 4.5, y + way[1] * 4.5]
      ]);
      this.canvas.lineCap = "butt";
      this.stroke(gap, op.streets, width + 1.5);
      for (const side of [-7.5, 7.5]) this.addDisc(towers, x + way[0] * side, y + way[1] * side, 5);
    }
    this.fill(towers, op.walls);
    if (scale > 1) this.stroke(towers, "#000", 0.4 * scale, 0.35);
  }

  private toX = (x: number): number => this.x0 + x * this.scale;
  private toY = (y: number): number => this.y0 + y * this.scale;

  private fill(path: Path2D, color: string, alpha = 1): void {
    this.canvas.globalAlpha = alpha * this.shown;
    this.canvas.fillStyle = color;
    this.canvas.fill(path, "nonzero");
  }

  private stroke(path: Path2D, color: string, width: number, alpha = 1): void {
    this.canvas.globalAlpha = alpha * this.shown;
    this.canvas.strokeStyle = color;
    this.canvas.lineWidth = width;
    this.canvas.stroke(path);
  }

  /** outlines as one path, moved aside by some metres */
  private trace(rings: Point[][], aside = 0): Path2D {
    const path = this.createPath();
    for (const ring of rings) this.addRing(path, ring, aside);
    return path;
  }

  private addRing(path: Path2D, ring: Point[], aside = 0): void {
    const last = ring[ring.length - 1];
    path.moveTo(this.toX(last[0] + aside), this.toY(last[1] + aside));
    for (const [x, y] of ring) path.lineTo(this.toX(x + aside), this.toY(y + aside)); // closed without a closePath: that takes long
  }

  private traceLine(points: Point[]): Path2D {
    const path = this.createPath();
    for (const [index, [x, y]] of points.entries())
      index ? path.lineTo(this.toX(x), this.toY(y)) : path.moveTo(this.toX(x), this.toY(y));
    return path;
  }

  private addDisc(path: Path2D, x: number, y: number, radius: number): void {
    const sides = radius * this.scale > 8 ? 16 : 8;
    for (let i = 0; i < sides; i++) {
      const angle = ((i + 0.5) / sides) * 2 * Math.PI;
      const [px, py] = [this.toX(x + radius * Math.cos(angle)), this.toY(y + radius * Math.sin(angle))];
      i ? path.lineTo(px, py) : path.moveTo(px, py);
    }
  }
}

const getPlanRadius = ({ people, sketch }: CitySite): number => getCitySize(people, sketch);

/** a number that hangs on where something stands alone: all tiles tell the same */
const getChance = ([[x, y]]: Point[]): number => mix(Math.round(x * 8), Math.round(y * 8)) >>> 0;

/** the ridge of a roof, along its longer way, and the half that lies in the shade; null for one with no clear way */
function getRidge(ring: Point[]): [from: Point, to: Point, dark: Point[]] | null {
  if (ring.length !== 4) return null;
  const middles = ring.map((point, i): Point => getMiddle([point, ring[(i + 1) % 4]]));
  const isAlong =
    Math.hypot(middles[0][0] - middles[2][0], middles[0][1] - middles[2][1]) >
    Math.hypot(middles[1][0] - middles[3][0], middles[1][1] - middles[3][1]);
  const start = isAlong ? 0 : 1;
  const [from, to] = [middles[start], middles[start + 2]];
  const halves = [
    [from, ring[start + 1], ring[start + 2], to],
    [to, ring[(start + 3) % 4], ring[start], from]
  ];
  const [one, other] = halves.map(getMiddle);
  return [from, to, one[0] + one[1] > other[0] + other[1] ? halves[0] : halves[1]];
}
