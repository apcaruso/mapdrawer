// What a filled path covers and where two of them differ, read off the path text alone: no DOM, so a worker reads it too

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Ring {
  d: string; // one outline of a path, from its move command on
  box: Box;
  runs?: Runs | null; // made when a line is first drawn along the outline; null for one too short to cut
}

/** A stretch of an outline: where its text is, the command it starts with, the pen before it and the box it lies in */
interface Run {
  from: number;
  to: number;
  lead: string;
  x: number;
  y: number;
  box: Box;
}

interface Runs {
  list: Run[];
  isClosed: boolean;
}

export const intersects = (a: Box, b: Box): boolean => a.x0 <= b.x1 && a.y0 <= b.y1 && a.x1 >= b.x0 && a.y1 >= b.y0;

export const shift = ({ x0, y0, x1, y1 }: Box, dx = 0, dy = 0): Box =>
  dx || dy ? { x0: x0 + dx, y0: y0 + dy, x1: x1 + dx, y1: y1 + dy } : { x0, y0, x1, y1 };

export const pad = ({ x0, y0, x1, y1 }: Box, by: number): Box => ({
  x0: x0 - by,
  y0: y0 - by,
  x1: x1 + by,
  y1: y1 + by
});

export function union(a: Box | null, b: Box | null): Box | null {
  if (!a || !b) return a ?? b;
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

const [M, L, H, V, C, Q, T, Z] = [77, 76, 72, 86, 67, 81, 84, 90];
const ARITY: Record<number, number> = { [M]: 2, [L]: 2, [H]: 1, [V]: 1, [C]: 6, [Q]: 4, [T]: 2, [Z]: 0 };
const SMALL = 32; // from a capital letter to its small one, which counts from the pen

/** written with commands that count from the pen or mirror the curve before: an outline is not cut, nor read in part */
const isLoose = (d: string): boolean => /[a-df-y]|T/.test(d);

// a letter other than the e of an exponent: where a command starts
const isCommand = (code: number): boolean =>
  (code >= 65 && code <= 90 && code !== 69) || (code >= 97 && code <= 122 && code !== 101);

const isSeparator = (code: number): boolean => code === 32 || code === 44 || (code >= 9 && code <= 13);

let cursor = 0; // where the last read stopped

function skip(d: string, from: number, to: number): number {
  while (from < to && isSeparator(d.charCodeAt(from))) from++;
  return from;
}

const POWERS = Array.from({ length: 16 }, (_, digits) => 10 ** digits);

/** the number at d[from..), NaN when there is none; `cursor` is left after it */
function readNumber(d: string, from: number, to: number): number {
  let i = skip(d, from, to);
  const start = i;
  const negative = d.charCodeAt(i) === 45;
  if (negative || d.charCodeAt(i) === 43) i++;

  let [mantissa, digits, decimals] = [0, 0, -1];
  for (; i < to; i++) {
    const code = d.charCodeAt(i);
    if (code === 46 && decimals < 0) decimals = 0;
    else if (code >= 48 && code <= 57) {
      mantissa = mantissa * 10 + code - 48;
      digits++;
      if (decimals >= 0) decimals++;
    } else break;
  }
  cursor = i;
  if (!digits) return Number.NaN;

  const code = d.charCodeAt(i);
  if (code === 101 || code === 69 || digits > 15) {
    // rare: leave it to the number parser
    if (code === 101 || code === 69) i += d.charCodeAt(i + 1) === 45 || d.charCodeAt(i + 1) === 43 ? 2 : 1;
    while (i < to && d.charCodeAt(i) >= 48 && d.charCodeAt(i) <= 57) i++;
    cursor = i;
    return Number(d.slice(start, i));
  }
  const value = decimals > 0 ? mantissa / POWERS[decimals] : mantissa;
  return negative ? -value : value;
}

interface Pen {
  x: number;
  y: number;
  startX: number; // where the outline closes to
  startY: number;
}

const segment: Box = { x0: 0, y0: 0, x1: 0, y1: 0 }; // the box of the piece being visited: its ends and control points

function reach(x: number, y: number): void {
  if (x < segment.x0) segment.x0 = x;
  if (x > segment.x1) segment.x1 = x;
  if (y < segment.y0) segment.y0 = y;
  if (y > segment.y1) segment.y1 = y;
}

const knots = [0, 0, 0, 0]; // the control points of the curve being visited
const end = [0, 0]; // where the piece being visited ends

type Visit = (command: number, from: number, to: number, pen: Readonly<Pen>) => void;

/**
 * Follow d[from, to) piece by piece, moving the pen along. A visit gets the command, where its numbers are and the pen
 * before the piece; `segment`, `knots` and `end` hold its box and its points. False on a command it cannot follow: arcs, smooth
 * cubic curves and moves that count from the pen
 */
function walk(d: string, from: number, to: number, pen: Pen, visit?: Visit): boolean {
  let i = skip(d, from, to);
  let bendX = Number.NaN; // the control point of the Q or T before: a T mirrors it
  let bendY = Number.NaN;
  while (i < to) {
    const letter = d.charCodeAt(i);
    const isRelative = letter >= 97 && letter !== 122;
    let command = letter === 122 ? Z : isRelative ? letter - SMALL : letter;
    const arity = ARITY[command];
    if (arity === undefined || (isRelative && command === M)) return false;
    i++;

    do {
      const numbers = i;
      let { x, y } = pen;
      const fromX = isRelative ? x : 0;
      const fromY = isRelative ? y : 0;
      segment.x0 = segment.x1 = x;
      segment.y0 = segment.y1 = y;
      let nextX = Number.NaN;
      let nextY = Number.NaN;

      if (command === Z) [x, y] = [pen.startX, pen.startY];
      else if (command === H) x = fromX + readNumber(d, i, to);
      else if (command === V) y = fromY + readNumber(d, i, to);
      else {
        if (command === T) {
          nextX = Number.isNaN(bendX) ? x : 2 * x - bendX;
          nextY = Number.isNaN(bendX) ? y : 2 * y - bendY;
          reach(nextX, nextY);
          [knots[0], knots[1]] = [nextX, nextY];
        }
        const first = command === T ? 2 : 0;
        for (let n = 0; n < arity; n += 2) {
          x = fromX + readNumber(d, n ? cursor : i, to);
          y = fromY + readNumber(d, cursor, to);
          reach(x, y);
          if (first + n < 4) [knots[first + n], knots[first + n + 1]] = [x, y];
          if (command === Q && n === 0) {
            nextX = x;
            nextY = y;
          }
        }
      }
      if (Number.isNaN(x) || Number.isNaN(y)) return false;
      if (arity) i = cursor;
      reach(x, y);
      [end[0], end[1]] = [x, y];
      bendX = nextX;
      bendY = nextY;

      if (command === M) [pen.startX, pen.startY] = [x, y];
      else if (command !== Z || x !== pen.x || y !== pen.y) visit?.(command, numbers, i, pen); // not a close in place
      [pen.x, pen.y] = [x, y];

      if (command === M) command = L; // more pairs after a move are lines
      i = skip(d, i, to);
    } while (command !== Z && i < to && !isCommand(d.charCodeAt(i)));
  }
  return true;
}

const newPen = (): Pen => ({ x: 0, y: 0, startX: 0, startY: 0 });

/** where each outline of the path starts: at its move commands. Undefined for a path with relative moves */
function getRingStarts(d: string): number[] | undefined {
  if (d.includes("m")) return undefined;
  const starts: number[] = [];
  for (let i = d.indexOf("M"); i !== -1; i = d.indexOf("M", i + 1)) starts.push(i);
  return starts;
}

function splitRings(d: string): string[] | undefined {
  const starts = getRingStarts(d);
  return starts?.map((start, index) => d.slice(start, starts[index + 1] ?? d.length));
}

function getRingBox(ring: string): Box | undefined {
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow: Visit = () => {
    box.x0 = Math.min(box.x0, segment.x0);
    box.y0 = Math.min(box.y0, segment.y0);
    box.x1 = Math.max(box.x1, segment.x1);
    box.y1 = Math.max(box.y1, segment.y1);
  };
  return walk(ring, 0, ring.length, newPen(), grow) ? box : undefined;
}

/** The outlines of a path, each with the box it lies in. Undefined for a path this cannot follow */
export function getRings(d: string): Ring[] | undefined {
  const parts = splitRings(d);
  if (!parts || (!parts.length && d.trim())) return undefined;
  const rings: Ring[] = [];
  for (const ring of parts) {
    const box = getRingBox(ring);
    if (!box) return undefined;
    if (box.x0 <= box.x1) rings.push({ d: ring, box }); // a lone move draws nothing
  }
  return rings;
}

/** An outline as numbers, PIECE of them for each line or curve: its start, two control points and its end */
export interface Track {
  pieces: Float64Array;
  isClosed: boolean;
}

export const PIECE = 8;

/** What an outline is made of. A line has no control points: the first is not a number. Undefined for one not followed */
export function getTrack(ring: string): Track | undefined {
  const numbers: number[] = [];
  const third = (from: number, bend: number) => from + ((bend - from) * 2) / 3; // the same curve as a cubic one
  const add: Visit = (command, _from, _to, { x, y }) => {
    const [a, b, c, d] = knots;
    if (command === C) numbers.push(x, y, a, b, c, d, ...end);
    else if (command !== Q && command !== T) numbers.push(x, y, Number.NaN, 0, 0, 0, ...end);
    else numbers.push(x, y, third(x, a), third(y, b), third(end[0], a), third(end[1], b), ...end);
  };
  if (!walk(ring, 0, ring.length, newPen(), add)) return undefined;
  return { pieces: Float64Array.from(numbers), isClosed: /z\s*$/i.test(ring) };
}

/** The box a path lies in: null for an empty one, undefined for one this cannot follow */
export function getBox(d: string): Box | null | undefined {
  return getRings(d)?.reduce<Box | null>((box, ring) => union(box, ring.box), null);
}

const RUN_PIECES = 24; // pieces to a stretch: fewer cut closer to the box, more are quicker to tell apart

/** the stretches of a long outline. The line that closes it is a stretch of its own, written out */
function getRuns(d: string): Runs | null {
  const list: Run[] = [];
  let pieces = 0;
  const add: Visit = (command, from, to, pen) => {
    const last = list.at(-1);
    if (command === Z) {
      const lead = `L${pen.startX},${pen.startY}`;
      list.push({ from: last?.to ?? from, to: last?.to ?? from, lead, x: pen.x, y: pen.y, box: { ...segment } });
    } else if (!last || pieces % RUN_PIECES === 0) {
      list.push({ from, to, lead: String.fromCharCode(command), x: pen.x, y: pen.y, box: { ...segment } });
    } else {
      last.to = to;
      last.box = union(last.box, segment)!;
    }
    pieces++;
  };
  const close = d.search(/z/i);
  const isClosed = close !== -1;
  if (isLoose(d) || (isClosed && d.slice(close + 1).trim())) return null; // or goes on after it closes: left whole
  if (!walk(d, 0, d.length, newPen(), add) || pieces < 2 * RUN_PIECES) return null;
  return { list, isClosed };
}

/**
 * What a line drawn along an outline needs to look the same inside the box: the outline itself, the stretches of a
 * long one that reach the box, or null when none does. The ends of a stretch lie outside the box; pad it by the
 * reach of the line. Not for a dashed line, whose dashes are counted from the start of the outline
 */
export function getLineIn(ring: Ring, box: Box): string | null {
  if (!intersects(ring.box, box)) return null;
  if (ring.runs === undefined) ring.runs = getRuns(ring.d);
  if (!ring.runs) return ring.d;

  const { list, isClosed } = ring.runs;
  const reaching = list.map(run => intersects(run.box, box));
  if (!reaching.includes(false)) return ring.d;

  // stretches in a row are drawn in one go: the line turns the corner between them
  const write = (first: number, last: number, isOn: boolean): string => {
    const { lead, from, x, y } = list[first];
    const close = last > first && list[last].from === list[last].to ? list[last].lead : "";
    return `${isOn ? "" : `M${x},${y}`}${lead}${ring.d.slice(from, list[last].to)}${close}`;
  };
  const spans: [number, number][] = [];
  for (let i = 0; i < list.length; i++) {
    if (!reaching[i]) continue;
    if (spans.at(-1)?.[1] === i - 1) spans.at(-1)![1] = i;
    else spans.push([i, i]);
  }
  if (!spans.length) return null;

  // a closed outline goes on from its last stretch into its first
  const head = spans[0][0] === 0 && isClosed && spans.at(-1)![1] === list.length - 1 ? spans.shift()! : null;
  const text = spans.map(([first, last]) => write(first, last, false)).join("");
  return head ? text + write(head[0], head[1], true) : text;
}

const lastCommandBefore = (d: string, index: number): number => {
  for (let i = index - 1; i > 0; i--) if (isCommand(d.charCodeAt(i))) return i;
  return 0;
};

const nextCommandFrom = (d: string, index: number): number => {
  for (let i = Math.max(index, 0); i < d.length; i++) if (isCommand(d.charCodeAt(i))) return i;
  return d.length;
};

const BLOCK = 2048; // long texts are compared a block at a time, which the engine does far faster than a loop here

/** how many characters two texts start alike with */
function getCommonStart(a: string, b: string): number {
  const shortest = Math.min(a.length, b.length);
  let count = 0;
  while (count + BLOCK <= shortest && a.slice(count, count + BLOCK) === b.slice(count, count + BLOCK)) count += BLOCK;
  while (count < shortest && a.charCodeAt(count) === b.charCodeAt(count)) count++;
  return count;
}

/** how many characters two texts end alike with, up to a limit */
function getCommonEnd(a: string, b: string, limit: number): number {
  const isAlike = (count: number, size: number) =>
    a.slice(a.length - count - size, a.length - count) === b.slice(b.length - count - size, b.length - count);
  let count = 0;
  while (count + BLOCK <= limit && isAlike(count, BLOCK)) count += BLOCK;
  while (count < limit && isAlike(count, 1)) count++;
  return count;
}

/** the part of each of two outlines that starts alike holding everything they differ in, with the pen at its start */
function getChangedSpans(before: string, after: string): { from: number; pen: Pen; ends: [number, number] } {
  const prefix = getCommonStart(before, after);
  const suffix = getCommonEnd(before, after, Math.min(before.length, after.length) - prefix);

  // from the command the first difference is in: the pen there is where the command before it ends
  const pen = newPen();
  let from = lastCommandBefore(before, prefix);
  const previous = lastCommandBefore(before, from);
  const head = nextCommandFrom(before, 1);
  const endsAtPoint = ![H, V, Z, 122].includes(before.charCodeAt(previous));
  if (from && endsAtPoint && walk(before, 0, head, pen) && walk(before, previous, from, pen)) {
    // the pen stands where the outline was left
  } else {
    from = 0;
    Object.assign(pen, newPen());
  }

  // up to the second command of the common ending: the first one may start elsewhere, the ones after it cannot
  const end = nextCommandFrom(before, nextCommandFrom(before, before.length - suffix) + 1);
  return { from, pen, ends: [end, end - before.length + after.length] };
}

/**
 * The box outside which two filled paths paint the same: it holds every piece of outline only one of them has, and a
 * point outside it sees the same outline on its way out. Null when they paint the same everywhere, undefined when a
 * path cannot be followed. An outline changed in one place is read only around that place, unless it is asked for
 * whole, as a dashed line along it changes all the way, or its commands cannot be told apart on their own
 */
export function getChangedBox(before: string, after: string, isDashed = false): Box | null | undefined {
  if (before === after) return null;
  const isWhole = isDashed || isLoose(before) || isLoose(after);

  // the outlines the paths start and end alike with are left aside: a long path edited in one place is read there only
  const start = getCommonStart(before, after);
  const end = getCommonEnd(before, after, Math.min(before.length, after.length) - start);
  const from = Math.max(0, before.lastIndexOf("M", start - 1));
  const tail = before.indexOf("M", before.length - end);
  const to = tail === -1 ? before.length : tail;
  const beforeRings = splitRings(before.slice(from, to));
  const afterRings = splitRings(after.slice(from, to - before.length + after.length));
  if (!beforeRings || !afterRings) return undefined;

  // the outlines only one of the paths has
  const counts = new Map<string, number>();
  for (const ring of beforeRings) counts.set(ring, (counts.get(ring) ?? 0) + 1);
  const added = afterRings.filter(ring => {
    const count = counts.get(ring);
    if (count) counts.set(ring, count - 1);
    return !count;
  });
  const removed = beforeRings.filter(ring => {
    const count = counts.get(ring);
    if (count) counts.set(ring, count - 1);
    return count;
  });

  if (isWhole) {
    let changed: Box | null = null;
    for (const ring of [...added, ...removed]) {
      const box = getRingBox(ring);
      if (!box) return undefined;
      if (box.x0 <= box.x1) changed = union(changed, box);
    }
    return changed;
  }

  // their pieces, counted up for one path and down for the other: what stays is the change
  const pieces = new Map<string, { count: number; box: Box }>();
  let text = "";
  let sign = 1;
  const count: Visit = (command, from, to, pen) => {
    // a close is the line to the start: an outline started elsewhere has that line written out
    const piece = command === Z ? `L${pen.startX},${pen.startY}` : String.fromCharCode(command) + text.slice(from, to);
    const key = `${pen.x},${pen.y}${piece}`;
    const known = pieces.get(key);
    if (known) known.count += sign;
    else pieces.set(key, { count: sign, box: { ...segment } });
  };
  const read = (ring: string, direction: number, from = 0, to = ring.length, pen = newPen()): boolean => {
    [text, sign] = [ring, direction];
    return walk(ring, from, to, pen, count);
  };

  // an outline that starts where one of the other path does is most likely that one edited
  const getHead = (ring: string) => ring.slice(0, nextCommandFrom(ring, 1));
  const byHead = new Map<string, string | null>();
  for (const ring of removed) byHead.set(getHead(ring), byHead.has(getHead(ring)) ? null : ring);
  const heads = new Map<string, number>();
  for (const ring of added) heads.set(getHead(ring), (heads.get(getHead(ring)) ?? 0) + 1);

  const paired = new Set<string>();
  for (const ring of added) {
    const twin = heads.get(getHead(ring)) === 1 ? byHead.get(getHead(ring)) : null;
    if (!twin) {
      if (!read(ring, -1)) return undefined;
      continue;
    }
    paired.add(twin);
    const { from, pen, ends } = getChangedSpans(twin, ring);
    if (!read(twin, 1, from, ends[0], { ...pen }) || !read(ring, -1, from, ends[1], { ...pen })) return undefined;
  }
  for (const ring of removed) if (!paired.has(ring) && !read(ring, 1)) return undefined;

  let changed: Box | null = null;
  for (const { count, box } of pieces.values()) if (count) changed = union(changed, box);
  return changed;
}
