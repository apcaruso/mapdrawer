// What a coast or a river shows up close and its path does not tell. Past the finest detail of the path the outline
// is bent again and again, a little less at each halving: every tile finds the same bends, and each zoom level only
// adds the ones too small to be seen before
import { curveCatmullRom, line } from "d3";
import { type Curve, type Frame, getCurve, getSides, type Pen, split, type Walk } from "./local-path";
import { type Box, getTrack, PIECE, pad, type Track } from "./path-geometry";

export interface NaturalShape {
  d: string; // the outline as it is drawn from afar
  course?: Float64Array; // of a river, COURSE_STEP numbers a point: x, y, half its drawn width, half its real one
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

function mix(seed: number, value: number): number {
  let h = Math.imul(seed ^ value, 0x5bd1e995);
  h = Math.imul(h ^ (h >>> 13), 0x85ebca6b);
  return h ^ (h >>> 16);
}

/** from 0 to 1 */
const toShare = (seed: number): number => (mix(seed, 0x9e3779b9) >>> 0) / 4294967296;

const getSeed = (...values: number[]): number =>
  values.reduce((seed, value) => mix(seed, Math.round(value * 1024)), values.length);

/** how rough the outlines are at a place, from 0 to 1: it changes slowly from one to the next */
function getRoughness(x: number, y: number): number {
  const [column, row] = [Math.floor(x / FIELD), Math.floor(y / FIELD)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [tx, ty] = [ease(x / FIELD - column), ease(y / FIELD - row)];
  const corner = (dx: number, dy: number) => toShare(getSeed(column + dx, row + dy));
  const top = corner(0, 0) * (1 - tx) + corner(1, 0) * tx;
  return top * (1 - ty) + (corner(0, 1) * (1 - tx) + corner(1, 1) * tx) * ty;
}

interface View {
  box: Box;
  density: number;
  finest: number; // map units of the longest stretch that is drawn as it is
  calm?: number; // and of the longest that is not bent, if longer
}

/** a stretch in parts short enough to be drawn as they are, bent, and the ones that stay clear of the box */
function bend(curve: Curve, seed: number, left: number, view: View, visit: (part: Curve, sides: number) => void): void {
  const sides = getSides(pad(view.box, left), curve, 0);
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

/** Follows an outline the way local-path does, bent. What runs along an edge of the map is no coast: it stays */
export function getCoastWalk({ density, map }: Pick<Frame, "density" | "map">): Walk {
  const visit: Walk["visit"] = (pieces, at, box, add) => {
    const sides = getSides(pad(box, BEND_REACH), pieces, at);
    const [ax, ay, dx, dy] = [pieces[at], pieces[at + 1], pieces[at + 6], pieces[at + 7]];
    const isEdge = (ax === dx && (ax <= 0 || ax >= map.width)) || (ay === dy && (ay <= 0 || ay >= map.height));
    if (sides || isEdge) return add(pieces, at, isEdge ? getSides(box, pieces, at) : sides);
    const view = { box, density, finest: FINEST / density };
    bend(toCurve(pieces, at), getSeed(ax, ay, dx, dy), BEND_REACH, view, (part, sides) => add(part, 0, sides));
  };
  return { reach: BEND_REACH, visit };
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

/** A river in the pixels of the frame: its course bent, its width on the way from the drawn to the real one */
export function traceRiver(course: Float64Array, { pieces }: Track, box: Box, frame: Frame, pen: Pen): boolean {
  const { density } = frame;
  const share = Math.min(Math.max(Math.log2(density / DRAWN) / Math.log2(REAL / DRAWN), 0), 1);
  const getHalf = (at: number): number => {
    const [drawn, real] = [course[at + 2], Math.min(course[at + 3], course[at + 2])];
    return Math.max(drawn ** (1 - share) * real ** share || 0, NARROWEST / density);
  };

  let stretch: number[] = []; // three numbers a point: x, y and half the width there
  let isDrawn = false;
  const finish = () => {
    if (stretch.length > 3) isDrawn = drawStretch(stretch, box, frame, pen) || isDrawn;
    stretch = [];
  };
  for (let at = 0, point = 0; at < pieces.length; at += PIECE, point += COURSE_STEP) {
    const [from, to] = [getHalf(point), getHalf(point + COURSE_STEP)];
    const reach = Math.max(from, to);
    const around = pad(box, reach);
    if (getSides(pad(around, BEND_REACH), pieces, at)) {
      finish();
      continue;
    }
    const curve = toCurve(pieces, at);
    const [ax, ay, , , , , dx, dy] = curve;
    const length = Math.hypot(dx - ax, dy - ay) || 1;
    // no bend shorter than the river is wide: its banks have the shorter ones, each its own
    const view = { box: around, density, finest: Math.max(FINEST / density, reach / 2), calm: 4 * reach };
    const add = (x: number, y: number) => {
      const along = Math.min(Math.hypot(x - ax, y - ay) / length, 1);
      stretch.push(x, y, from + (to - from) * along);
    };
    bend(curve, getSeed(ax, ay, dx, dy), BEND_REACH, view, (part, sides) => {
      if (sides) return finish();
      if (!stretch.length) add(part[0], part[1]);
      add(part[6], part[7]);
    });
  }
  finish();
  return isDrawn;
}

/** the banks of a stretch in sight, there and back */
function drawStretch(stretch: number[], box: Box, { x, y, density }: Frame, pen: Pen): boolean {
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
  return true;
}
