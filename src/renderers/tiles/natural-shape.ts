// What a coast or a river shows up close and its path does not tell. Past the finest detail of the path the outline
// is bent again and again, a little less at each halving: every tile finds the same bends, and each zoom level only
// adds the ones too small to be seen before
import { curveCatmullRom, line } from "d3";
import { getNoise, mix, toShare } from "@/utils/noiseUtils";
import { type Curve, type Frame, getCurve, getSides, type Pen, split, type Walk } from "./local-path";
import { type Box, getTrack, PIECE, pad, type Track, union } from "./path-geometry";
import {
  FARTHEST,
  getCoastPull,
  getMost,
  getNear,
  getReach,
  getRiverPulls,
  lead,
  Nearest,
  type Port,
  type Pull,
  type RiverPull
} from "./waterfront";

export interface NaturalShape {
  d: string; // the outline as it is drawn from afar
  course?: Float64Array; // of a river, COURSE_STEP numbers a point: x, y, half its drawn width, half its real one
  ports?: Port[]; // the burgs a coast comes to
  pulls?: RiverPull[]; // what leads the rivers around to their burgs
}

export const COURSE_STEP = 4;

export const isNaturalShape = (shape: unknown): shape is NaturalShape =>
  typeof shape === "object" && shape !== null && "d" in shape;

/** the path of an outline, natural or not; undefined for icons */
export const getPath = (shape: unknown): string | undefined =>
  typeof shape === "string" ? shape : isNaturalShape(shape) ? shape.d : undefined;

export const BEND_REACH = 0.2; // map units an outline strays from its path at most, all of its bends together
const LONGEST = 1.6; // map units of the longest stretch that is bent: the path tells the longer ones apart itself
const FULL = 0.4; // and of the longest that is bent as much as its length asks for
const [CALM, ROUGH] = [0.03, 0.16]; // how far a stretch is bent, to its length
const FIELD = 2.5; // map units a calm or a rough stretch of coast goes on for
const FINEST = 5; // pixels of the shortest stretch that is bent

const getSeed = (...values: number[]): number =>
  values.reduce((seed, value) => mix(seed, Math.round(value * 1024)), values.length);

const FIELD_SEED = 7;
const getRoughness = (x: number, y: number): number => getNoise(FIELD_SEED, x / FIELD, y / FIELD);

interface View {
  box: Box;
  density: number;
  finest: number; // map units of the longest stretch that is drawn as it is
  calm?: number; // and of the longest that is not bent, if longer
  moved?: number; // map units the parts may be moved after they are bent
}

/** a stretch in parts short enough to be drawn as they are, bent, and the ones that stay clear of the box */
function bend(curve: Curve, seed: number, left: number, view: View, visit: (part: Curve, sides: number) => void): void {
  const sides = getSides(pad(view.box, left + (view.moved ?? 0)), curve, 0);
  const [ax, ay, , , , , dx, dy] = curve;
  const length = Math.max(Math.hypot(dx - ax, dy - ay), Math.hypot(curve[2] - ax, curve[3] - ay));
  if (sides || length <= view.finest) {
    visit(curve, sides);
    return;
  }

  const [before, after] = split(curve);
  let shift = 0;
  if (length <= LONGEST && length > (view.calm ?? 0)) {
    const [x, y] = [before[6], before[7]];
    const most = Math.min(length, FULL) * (length > FULL ? 0.5 : 1) * (CALM + (ROUGH - CALM) * getRoughness(x, y) ** 2);
    shift = (toShare(seed) * 2 - 1) * Math.min(most, left / 2);
    const [byX, byY] = [((ay - dy) / length) * shift, ((dx - ax) / length) * shift];
    // the ends of the halves move with the bends around them: the outline stays as smooth as it was
    for (const [half, from] of [[before, 4] as const, [after, 0] as const]) {
      for (let i = from; i < from + 4; i += 2) [half[i], half[i + 1]] = [half[i] + byX, half[i + 1] + byY];
    }
  }
  left -= Math.abs(shift);
  bend(before, mix(seed, 1), left, view, visit);
  bend(after, mix(seed, 2), left, view, visit);
}

function toCurve(pieces: Float64Array, at: number): Curve {
  const curve = getCurve(pieces, at);
  if (!Number.isNaN(curve[2])) return curve;
  const [ax, ay, , , , , dx, dy] = curve;
  return [ax, ay, ax + (dx - ax) / 3, ay + (dy - ay) / 3, dx - (dx - ax) / 3, dy - (dy - ay) / 3, dx, dy];
}

const FINE = 1024; // pixels to a map unit the outlines are followed at to find out where they pass a burg

// what leads a coast to each of its burgs: found once, by the pieces of its outline
const coastPulls = new WeakMap<Float64Array, Map<string, Pull | null>>();

function findCoastPull(pieces: Float64Array, port: Port, map: Frame["map"]): Pull | null {
  const known = coastPulls.get(pieces) ?? new Map<string, Pull | null>();
  coastPulls.set(pieces, known);
  const { x, y, gap, radius } = port;
  const key = `${x},${y},${gap},${radius}`;
  const found = known.get(key);
  if (found !== undefined) return found;

  const coast = new Nearest(port);
  const box = pad({ x0: x, y0: y, x1: x, y1: y }, FARTHEST);
  const { visit } = getCoastWalk({ density: FINE, map });
  for (let at = 0; at < pieces.length; at += PIECE) {
    visit(pieces, at, box, (part, at, sides) => {
      if (!sides) coast.see(part[at], part[at + 1], part[at + 6], part[at + 7]);
    });
  }
  const pull = getCoastPull(port, coast);
  const result = pull && isInside(pull, map) ? pull : null;
  known.set(key, result);
  return result;
}

/** the edge of the map stays where it is */
const isInside = ({ x, y, reach }: Pull, { width, height }: Frame["map"]): boolean =>
  x > reach && y > reach && x < width - reach && y < height - reach;

/**
 * Follows an outline the way local-path does, bent, and led to the burgs by the water. What runs along an edge of the
 * map is no coast: it stays
 */
export function getCoastWalk({ density, map }: Pick<Frame, "density" | "map">, ports: Port[] = []): Walk {
  const most = ports.length ? FARTHEST : 0;
  let around: { pieces: Float64Array; box: Box; pulls: Pull[]; moved: number } | null = null;
  const look = (pieces: Float64Array, box: Box) => {
    const near = ports.filter(({ x, y, radius }) => {
      const reach = FARTHEST + getReach(FARTHEST, radius);
      return x + reach > box.x0 && x - reach < box.x1 && y + reach > box.y0 && y - reach < box.y1;
    });
    const pulls = getNear(
      near.flatMap(port => findCoastPull(pieces, port, map) ?? []),
      pad(box, FARTHEST)
    );
    return { pieces, box, pulls, moved: getMost(pulls) };
  };
  const visit: Walk["visit"] = (pieces, at, box, add) => {
    const sides = getSides(pad(box, BEND_REACH + most), pieces, at);
    const [ax, ay, dx, dy] = [pieces[at], pieces[at + 1], pieces[at + 6], pieces[at + 7]];
    const isEdge = (ax === dx && (ax <= 0 || ax >= map.width)) || (ay === dy && (ay <= 0 || ay >= map.height));
    if (sides || isEdge) return add(pieces, at, isEdge ? getSides(box, pieces, at) : sides);
    if (around?.pieces !== pieces || around.box !== box) around = look(pieces, box);
    const { pulls, moved } = around;
    const view = { box, density, finest: FINEST / density, moved };
    bend(toCurve(pieces, at), getSeed(ax, ay, dx, dy), BEND_REACH, view, (part, sides) => {
      if (pulls.length) lead(part, pulls);
      add(part, 0, sides);
    });
  };
  return { reach: BEND_REACH + most, visit };
}

const [DRAWN, REAL] = [32, 512]; // pixels to a map unit up to which a river is as wide as drawn, and from where as it is
const NARROWEST = 1; // pixels of half a river, however narrow it is

const drawCourse = line().curve(curveCatmullRom.alpha(0.1)); // as the river generator draws the banks

/** the middle of a river as an outline of its own, a piece for each point but the last */
export function getCourseTrack(course: Float64Array): Track | undefined {
  const points: [number, number][] = [];
  for (let at = 0; at < course.length; at += COURSE_STEP) points.push([course[at], course[at + 1]]);
  return getTrack(drawCourse(points) ?? "");
}

/** half the width of a river, on the way from the drawn to the real one */
function getHalfAt(density: number): (drawn: number, real: number) => number {
  const share = Math.min(Math.max(Math.log2(density / DRAWN) / Math.log2(REAL / DRAWN), 0), 1);
  return (drawn, real) => Math.max(drawn ** (1 - share) * Math.min(real, drawn) ** share || 0, NARROWEST / density);
}

/** the stretches of the middle of a river that reach the box, bent, three numbers a point: x, y and half the width */
function getStretches(
  course: Float64Array,
  { pieces }: Track,
  box: Box,
  density: number,
  riverPulls: RiverPull[] = []
): number[][] {
  const getWidth = getHalfAt(density);
  const getHalf = (at: number): number => getWidth(course[at + 2], course[at + 3]);
  const pulls = getNear(getRiverPulls(riverPulls, getWidth), pad(box, FARTHEST));
  const moved = getMost(pulls);

  const stretches: number[][] = [];
  let stretch: number[] = [];
  const finish = () => {
    if (stretch.length > 3) stretches.push(stretch);
    stretch = [];
  };
  for (let at = 0, point = 0; at < pieces.length; at += PIECE, point += COURSE_STEP) {
    const [from, to] = [getHalf(point), getHalf(point + COURSE_STEP)];
    const reach = Math.max(from, to);
    const around = pad(box, reach);
    if (getSides(pad(around, BEND_REACH + moved), pieces, at)) {
      finish();
      continue;
    }
    const curve = toCurve(pieces, at);
    const [ax, ay, , , , , dx, dy] = curve;
    const length = Math.hypot(dx - ax, dy - ay) || 1;
    // no bend shorter than the river is wide: its banks have the shorter ones, each its own
    const view = { box: around, density, finest: Math.max(FINEST / density, reach / 2), calm: 4 * reach, moved };
    const add = (x: number, y: number) => {
      const along = Math.min(Math.hypot(x - ax, y - ay) / length, 1);
      const place = [x, y];
      lead(place, pulls);
      stretch.push(place[0], place[1], from + (to - from) * along);
    };
    bend(curve, getSeed(ax, ay, dx, dy), BEND_REACH, view, (part, sides) => {
      if (sides) return finish();
      if (!stretch.length) add(part[0], part[1]);
      add(part[6], part[7]);
    });
  }
  finish();
  return stretches;
}

/** A river in the pixels of the frame: its course bent and led to its burgs, as wide as it is that close */
export function traceRiver(
  course: Float64Array,
  track: Track,
  box: Box,
  frame: Frame,
  pen: Pen,
  pulls?: RiverPull[]
): boolean {
  const stretches = getStretches(course, track, box, frame.density, pulls);
  for (const stretch of stretches) drawStretch(stretch, box, frame, pen);
  return stretches.length > 0;
}

/** what leads a river to a burg, null when it is too far away */
export function getRiverPull(course: Float64Array, track: Track, port: Port): RiverPull | null {
  const { x, y, gap, radius } = port;
  const nearest = new Nearest(port);
  let real = 0;
  for (const stretch of getStretches(course, track, pad({ x0: x, y0: y, x1: x, y1: y }, FARTHEST), FINE)) {
    for (let i = 3; i < stretch.length; i += 3) {
      if (nearest.see(stretch[i - 3], stretch[i - 2], stretch[i], stretch[i + 1])) real = stretch[i + 2];
    }
  }
  const { far } = nearest;
  if (far > FARTHEST || !far) return null;

  let [drawn, least] = [0, Infinity];
  for (let at = 0; at < course.length; at += COURSE_STEP) {
    const distance = (course[at] - nearest.x) ** 2 + (course[at + 1] - nearest.y) ** 2;
    if (distance < least) [drawn, least] = [course[at + 2], distance];
  }
  const [toX, toY] = [(x - nearest.x) / far, (y - nearest.y) / far];
  return { x: nearest.x, y: nearest.y, toX, toY, far, gap, drawn, real, reach: getReach(far, radius) };
}

/** Whether a shape is drawn as another one is */
export function isSameNatural(a: NaturalShape, b: NaturalShape): boolean {
  const isSame = (a: ArrayLike<unknown> = [], b: ArrayLike<unknown> = []) =>
    a.length === b.length && Array.from(a).every((value, i) => value === b[i]);
  const toKeys = (list: (Port | RiverPull)[] = []) => list.map(item => Object.values(item).join());
  return (
    a.d === b.d &&
    isSame(a.course, b.course) &&
    isSame(toKeys(a.ports), toKeys(b.ports)) &&
    isSame(toKeys(a.pulls), toKeys(b.pulls))
  );
}

/** the box around what leads one of two shapes another way than the other, null for nothing */
export function getPullsChange(a: NaturalShape, b: NaturalShape): Box | null {
  let box: Box | null = null;
  const compare = (before: (Port | RiverPull)[] = [], after: (Port | RiverPull)[] = []) => {
    const toKey = (item: Port | RiverPull) => Object.values(item).join();
    const [old, now] = [new Set(before.map(toKey)), new Set(after.map(toKey))];
    for (const item of [
      ...before.filter(item => !now.has(toKey(item))),
      ...after.filter(item => !old.has(toKey(item)))
    ]) {
      const reach = FARTHEST + ("reach" in item ? item.reach : getReach(FARTHEST, item.radius));
      box = union(box, pad({ x0: item.x, y0: item.y, x1: item.x, y1: item.y }, reach));
    }
  };
  compare(a.ports, b.ports);
  compare(a.pulls, b.pulls);
  return box;
}

/** the banks of a stretch in sight, there and back */
function drawStretch(stretch: number[], box: Box, { x, y, density }: Frame, pen: Pen): void {
  const count = stretch.length / 3;
  const banks: [number, number][][] = [[], []];
  for (let i = 0; i < count; i++) {
    const [before, after] = [Math.max(i - 1, 0) * 3, Math.min(i + 1, count - 1) * 3];
    const [dx, dy] = [stretch[after] - stretch[before], stretch[after + 1] - stretch[before + 1]];
    const by = stretch[i * 3 + 2] / (Math.hypot(dx, dy) || 1);
    banks[0].push([stretch[i * 3] - dy * by, stretch[i * 3 + 1] + dx * by]);
    banks[1].push([stretch[i * 3] + dy * by, stretch[i * 3 + 1] - dx * by]);
  }
  const outline = [...banks[0], ...banks[1].reverse()];
  pen.moveTo((outline[0][0] - x) * density, (outline[0][1] - y) * density);
  const view = { box, density, finest: FINEST / density };
  for (let i = 1; i < outline.length; i++) {
    const [[ax, ay], [bx, by]] = [outline[i - 1], outline[i]];
    const curve = toCurve(Float64Array.of(ax, ay, Number.NaN, 0, 0, 0, bx, by), 0);
    const half = stretch[Math.min(i, 2 * count - 1 - i) * 3 + 2];
    bend(curve, getSeed(ax, ay, bx, by), Math.min(half / 2, BEND_REACH), view, part =>
      pen.lineTo((part[6] - x) * density, (part[7] - y) * density)
    );
  }
  pen.closePath();
}
