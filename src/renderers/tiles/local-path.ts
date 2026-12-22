// Outlines drawn in the pixels of one tile. Deep in the map a whole outline is millions of pixels wide, past what a
// canvas counts exactly, and its dashes are millions too: only what passes by the tile is drawn, measured from it
import { type Box, PIECE, pad, type Track } from "./path-geometry";
import type { MapSize } from "./tile-grid";

/** Where the pixels of a canvas lie on the map: the point its corner shows and how many there are to a map unit */
export interface Frame {
  x: number;
  y: number;
  density: number;
  map: MapSize;
}

export type Pen = Pick<Path2D, "moveTo" | "lineTo" | "bezierCurveTo" | "closePath">;

const MAX_SPLITS = 16; // of a curve, in halves: each cuts it closer to the box

/** the sides of the box the points all lie beyond, a bit for each: none for what may reach it */
export function getSides({ x0, y0, x1, y1 }: Box, p: ArrayLike<number>, at: number): number {
  const isLine = Number.isNaN(p[at + 2]);
  let sides = 15;
  for (let i = at; i < at + PIECE && sides; i += 2) {
    if (isLine && (i === at + 2 || i === at + 4)) continue;
    const [x, y] = [p[i], p[i + 1]];
    sides &= (x < x0 ? 1 : 0) | (x > x1 ? 2 : 0) | (y < y0 ? 4 : 0) | (y > y1 ? 8 : 0);
  }
  return sides;
}

export type Curve = [number, number, number, number, number, number, number, number];

/** the two halves of a curve */
export function split([ax, ay, bx, by, cx, cy, dx, dy]: Curve): [Curve, Curve] {
  const [abx, aby, bcx, bcy] = [(ax + bx) / 2, (ay + by) / 2, (bx + cx) / 2, (by + cy) / 2];
  const [cdx, cdy] = [(cx + dx) / 2, (cy + dy) / 2];
  const [lx, ly, rx, ry] = [(abx + bcx) / 2, (aby + bcy) / 2, (bcx + cdx) / 2, (bcy + cdy) / 2];
  const [mx, my] = [(lx + rx) / 2, (ly + ry) / 2];
  return [
    [ax, ay, abx, aby, lx, ly, mx, my],
    [mx, my, rx, ry, cdx, cdy, dx, dy]
  ];
}

/** a curve in the parts that reach the box, whole ones small enough, and the ones that do not */
function visitCurve(curve: Curve, box: Box, visit: (part: Curve, sides: number) => void, splits = MAX_SPLITS): void {
  const sides = getSides(box, curve, 0);
  const [xs, ys] = [curve.filter((_, index) => index % 2 === 0), curve.filter((_, index) => index % 2 === 1)];
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (sides || !splits || size <= 2 * Math.max(box.x1 - box.x0, box.y1 - box.y0)) visit(curve, sides);
  else for (const half of split(curve)) visitCurve(half, box, visit, splits - 1);
}

export const getCurve = (pieces: Float64Array, at: number): Curve =>
  Array.from(pieces.subarray(at, at + PIECE)) as Curve;

type Add = (part: ArrayLike<number>, at: number, sides: number) => void;

/** How an outline is followed: a piece of it in the parts to draw, each with the sides of the box it lies beyond */
export interface Walk {
  reach: number; // how far from the outline they may stray
  visit: (pieces: Float64Array, at: number, box: Box, add: Add) => void;
}

const plain: Walk = {
  reach: 0,
  visit: (pieces, at, box, add) => {
    const sides = getSides(box, pieces, at);
    if (sides || Number.isNaN(pieces[at + 2])) add(pieces, at, sides);
    else visitCurve(getCurve(pieces, at), box, (part, sides) => add(part, 0, sides));
  }
};

/**
 * An outline that fills the box as the whole one does. What passes beyond a side of the box is drawn straight, however
 * winding: it goes around the box on the same side
 */
export function traceArea({ pieces }: Track, box: Box, { x, y, density }: Frame, pen: Pen, walk = plain): boolean {
  if (!pieces.length) return false;
  let beyond = 0; // the sides all that is left out so far lies beyond
  const left = [0, 0]; // where that ends
  const toLocal = (px: number, py: number): [number, number] => [(px - x) * density, (py - y) * density];
  const add: Add = (part, at, sides) => {
    if (beyond && !(beyond & sides)) pen.lineTo(...toLocal(left[0], left[1]));
    if (sides) {
      beyond = beyond & sides || sides;
      [left[0], left[1]] = [part[at + 6], part[at + 7]];
      return;
    }
    beyond = 0;
    draw(part, at, toLocal, pen);
  };

  pen.moveTo(...toLocal(pieces[0], pieces[1]));
  for (let at = 0; at < pieces.length; at += PIECE) walk.visit(pieces, at, box, add);
  if (beyond) pen.lineTo(...toLocal(left[0], left[1]));
  pen.closePath();
  return true;
}

function draw(p: ArrayLike<number>, at: number, toLocal: (x: number, y: number) => [number, number], pen: Pen): void {
  const end = toLocal(p[at + 6], p[at + 7]);
  if (Number.isNaN(p[at + 2])) pen.lineTo(...end);
  else pen.bezierCurveTo(...toLocal(p[at + 2], p[at + 3]), ...toLocal(p[at + 4], p[at + 5]), ...end);
}

/** The stretches of an outline that reach the box. False when none does */
export function traceLine(
  { pieces, isClosed }: Track,
  box: Box,
  { x, y, density }: Frame,
  pen: Pen,
  walk = plain
): boolean {
  const toLocal = (px: number, py: number): [number, number] => [(px - x) * density, (py - y) * density];
  const count = pieces.length / PIECE;
  // a closed outline is started where it is out of sight: the line turns the corner where it closes
  const around = pad(box, walk.reach);
  let first = 0;
  if (isClosed) while (first < count && !getSides(around, pieces, first * PIECE)) first++;
  const isWhole = isClosed && first === count && count > 0;

  let [isDrawn, isOn] = [false, false];
  const add: Add = (part, at, sides) => {
    if (sides) {
      isOn = false;
      return;
    }
    if (!isOn) pen.moveTo(...toLocal(part[at], part[at + 1]));
    [isDrawn, isOn] = [true, true];
    draw(part, at, toLocal, pen);
  };
  for (let index = 0; index < count; index++) {
    const at = ((first + index) % count) * PIECE;
    if (isWhole && walk === plain) add(pieces, at, 0);
    else walk.visit(pieces, at, box, add);
  }
  if (isWhole) pen.closePath();
  return isDrawn;
}

// where a length is measured along a curve, and what each place counts for (Gauss, five points)
const PLACES = [-0.906179845938664, -0.538469310105683, 0, 0.538469310105683, 0.906179845938664];
const WEIGHTS = [0.236926885056189, 0.478628670499366, 0.568888888888889, 0.478628670499366, 0.236926885056189];
const PARTS = 4;

function getLength(p: Float64Array, at: number): number {
  const [ax, ay, bx, by, cx, cy, dx, dy] = p.subarray(at, at + PIECE);
  if (Number.isNaN(bx)) return Math.hypot(dx - ax, dy - ay);
  let length = 0;
  for (let part = 0; part < PARTS; part++) {
    for (let i = 0; i < PLACES.length; i++) {
      const t = (part + (PLACES[i] + 1) / 2) / PARTS;
      const [a, b, c] = [3 * (1 - t) ** 2, 6 * (1 - t) * t, 3 * t * t];
      const speed = Math.hypot(
        a * (bx - ax) + b * (cx - bx) + c * (dx - cx),
        a * (by - ay) + b * (cy - by) + c * (dy - cy)
      );
      length += (speed * WEIGHTS[i]) / (2 * PARTS);
    }
  }
  return length;
}

/** how far along the outline each piece starts, and where the last one ends */
export function getStarts({ pieces }: Track): Float64Array {
  const starts = new Float64Array(pieces.length / PIECE + 1);
  for (let i = 1; i < starts.length; i++) starts[i] = starts[i - 1] + getLength(pieces, (i - 1) * PIECE);
  return starts;
}

const FLATNESS = 0.1; // pixels a curve may lie off the straight steps its dashes are laid along
const DOT = 0.01; // pixels of a dash of no length, which shows by its round ends

/**
 * The dashes of a line along the outline that reach the box, each a line of its own. They are counted from the start of
 * the whole outline, so that the tiles agree on where they lie
 */
export function traceDashes(
  { pieces }: Track,
  starts: Float64Array,
  dash: number[],
  box: Box,
  { x, y, density }: Frame,
  pen: Pen
): boolean {
  const pattern = dash.length % 2 ? [...dash, ...dash] : dash;
  const period = pattern.reduce((sum, length) => sum + length, 0);
  if (!(period > 0)) return false;
  let isDrawn = false;
  let reached = -1; // where the last dash was left, along the outline: it goes on into the next step

  /** the dashes of a straight step that goes from one place along the outline to another */
  const addStep = (ax: number, ay: number, bx: number, by: number, from: number, to: number): void => {
    const [enter, leave] = clip(ax, ay, bx, by, box);
    if (enter > leave || to <= from) return;
    // the ends of the step as they are: the next one is told to go on from there
    const first = enter > 0 ? from + enter * (to - from) : from;
    const last = leave < 1 ? from + leave * (to - from) : to;
    const place = (at: number): [number, number] => {
      const t = (at - from) / (to - from);
      return [(ax + t * (bx - ax) - x) * density, (ay + t * (by - ay) - y) * density];
    };
    for (let start = Math.floor(first / period) * period; start <= last; start += period) {
      let on = start;
      for (let i = 0; i < pattern.length; on += pattern[i] + pattern[i + 1], i += 2) {
        const off = Math.max(on + pattern[i], on + DOT / density);
        const [begin, end] = [Math.max(on, first), Math.min(off, last)];
        if (begin >= end) continue;
        if (begin !== reached) pen.moveTo(...place(begin));
        pen.lineTo(...place(end));
        reached = end < off ? end : -1;
        isDrawn = true;
      }
    }
  };

  for (let index = 0; index < starts.length - 1; index++) {
    const at = index * PIECE;
    if (getSides(box, pieces, at)) continue;
    const [ax, ay, bx, by, cx, cy, dx, dy] = getCurve(pieces, at);
    const [from, to] = [starts[index], starts[index + 1]];
    if (Number.isNaN(bx)) {
      addStep(ax, ay, dx, dy, from, to);
      continue;
    }
    // the same steps for every tile, spread over the length of the curve
    const bend = Math.max(
      Math.hypot(ax - 2 * bx + cx, ay - 2 * by + cy),
      Math.hypot(bx - 2 * cx + dx, by - 2 * cy + dy)
    );
    const count = Math.max(1, Math.ceil(Math.sqrt((0.75 * bend * density) / FLATNESS)));
    const points: [number, number][] = Array.from({ length: count + 1 }, (_, i) => {
      const t = i / count;
      const [a, b, c, d] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
      return [a * ax + b * bx + c * cx + d * dx, a * ay + b * by + c * cy + d * dy];
    });
    const lengths = points.map(([px, py], i) => (i ? Math.hypot(px - points[i - 1][0], py - points[i - 1][1]) : 0));
    const stretch = (to - from) / lengths.reduce((sum, length) => sum + length, 0);
    let along = from;
    for (let i = 1; i <= count; i++) {
      const next = i === count ? to : along + lengths[i] * stretch;
      addStep(...points[i - 1], ...points[i], along, next);
      along = next;
    }
  }
  return isDrawn;
}

/** the part of a line inside a box, from 0 to 1 along it: the first past the second when there is none */
function clip(ax: number, ay: number, bx: number, by: number, { x0, y0, x1, y1 }: Box): [number, number] {
  let [enter, leave] = [0, 1];
  for (const [from, by_, low, high] of [
    [ax, bx - ax, x0, x1],
    [ay, by - ay, y0, y1]
  ]) {
    if (!by_) {
      if (from < low || from > high) return [1, 0];
      continue;
    }
    const [a, b] = [(low - from) / by_, (high - from) / by_];
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return [enter, leave];
}
