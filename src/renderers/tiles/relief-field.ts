// The lie of the land, finer than its cells tell: water wears the heights down along the rivers of the map, as it does
// real land, and leaves valleys and ridges between. No DOM: a worker makes it
import { getHills, mix, toShare } from "@/utils/noiseUtils";
import type { Box } from "./path-geometry";

export interface Land {
  width: number;
  height: number;
  cells: Float64Array; // CELL_NUMBERS a cell: x, y and the height, from 0 to 100
  rivers: Float64Array[]; // x and y of their courses, from the source down, the largest river first
  seed: number;
}

export interface ReliefField {
  heights: Float32Array; // in steps of the lattice, around what the land is like far and wide
  rough: Uint8Array; // how rugged the land is
  columns: number;
  rows: number;
  step: number; // map units between two nodes
  seed: number;
}

export const isReliefField = (shape: unknown): shape is ReliefField =>
  typeof shape === "object" && shape !== null && "rough" in shape;

export const MARGIN = 12; // nodes around the map: what the edge does to the land stays out of sight
const CELL_NUMBERS = 3;
const SEA_LEVEL = 20;
const NODES = 420_000; // of a whole map
const REACH = 1.6; // of a cell, in the space between two
const TURNS = 12; // after which the valleys stay where they are
const AGE = 60; // of the land, a turn: long enough for the water to win
const WEAR = 0.45; // the share of the size of a stream in what it wears off
const COLUMNS = [-1, 1, 0, 0, -1, 1, -1, 1]; // to the neighbours of a node, the straight ones first
const ROWS = [0, 0, -1, 1, -1, -1, 1, 1];
const HIGHEST = 44; // map units the highest land stands over the sea, its valleys aside
const STEEPER = 5.5; // than real, as on any map: the valleys
const SEEN = 0.02; // the least change of a height that shows
const LEVELS = 2048; // of heights told apart when the land is flooded

/** where the land lies otherwise than before: null for nowhere, undefined for another land */
export function getReliefChange(before: ReliefField, after: ReliefField): Box | null | undefined {
  const { heights, rough, columns, rows, step } = after;
  if (before.columns !== columns || before.rows !== rows || before.step !== step || before.seed !== after.seed)
    return undefined;
  let [c0, r0, c1, r1] = [columns, rows, -1, -1];
  for (let node = 0; node < heights.length; node++) {
    if (Math.abs(heights[node] - before.heights[node]) < SEEN && rough[node] === before.rough[node]) continue;
    const c = node % columns;
    const r = (node - c) / columns;
    [c0, r0, c1, r1] = [Math.min(c0, c), Math.min(r0, r), Math.max(c1, c), Math.max(r1, r)];
  }
  if (c1 < 0) return null;
  const [x0, y0, x1, y1] = [c0 - 2, r0 - 2, c1 + 2, r1 + 2].map(node => (node - MARGIN) * step);
  return { x0, y0, x1, y1 };
}

/** the numbers of a river's course as nodes, each next to the one before */
function getNodes(course: Float64Array, { columns, rows, step }: Pick<ReliefField, "columns" | "rows" | "step">) {
  const nodes: number[] = [];
  const toNode = (place: number) => Math.round(place / step) + MARGIN;
  for (let k = 2; k < course.length; k += 2) {
    const [c0, r0, c1, r1] = [toNode(course[k - 2]), toNode(course[k - 1]), toNode(course[k]), toNode(course[k + 1])];
    const steps = Math.max(Math.abs(c1 - c0), Math.abs(r1 - r0), 1);
    for (let i = 0; i <= steps; i++) {
      const [c, r] = [Math.round(c0 + ((c1 - c0) * i) / steps), Math.round(r0 + ((r1 - r0) * i) / steps)];
      const node = r * columns + c;
      if (c >= 0 && r >= 0 && c < columns && r < rows && node !== nodes[nodes.length - 1]) nodes.push(node);
    }
  }
  return nodes;
}

/** the heights of the cells spread over the lattice, from 0 at sea level to 1, and -1 for water */
function spreadHeights({ cells, width, height }: Land, columns: number, rows: number, step: number): Float32Array {
  const count = columns * rows;
  const [sums, weights, shares] = [new Float32Array(count), new Float32Array(count), new Float32Array(count)];
  const spacing = Math.sqrt((width * height * CELL_NUMBERS) / Math.max(cells.length, 1));
  const cellSpacing = Math.min(spacing, 40 * step);
  const reach = (REACH * cellSpacing) / step;
  const fall = 1 / (2 * ((0.62 * cellSpacing) / step) ** 2);
  for (let at = 0; at < cells.length; at += CELL_NUMBERS) {
    const [x, y] = [cells[at] / step + MARGIN, cells[at + 1] / step + MARGIN];
    const elevation = cells[at + 2];
    const isLand = elevation >= SEA_LEVEL;
    const [c0, c1] = [Math.max(0, Math.ceil(x - reach)), Math.min(columns - 1, Math.floor(x + reach))];
    const [r0, r1] = [Math.max(0, Math.ceil(y - reach)), Math.min(rows - 1, Math.floor(y + reach))];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const weight = Math.exp(-((c - x) ** 2 + (r - y) ** 2) * fall);
        const node = r * columns + c;
        weights[node] += weight;
        if (!isLand) continue;
        shares[node] += weight;
        sums[node] += (weight * (elevation - SEA_LEVEL)) / (100 - SEA_LEVEL);
      }
    }
  }
  const spread = new Float32Array(count);
  const inside = (at: number, length: number) => Math.min(Math.max(at, MARGIN), length - 1 - MARGIN);
  for (let r = 0, i = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++, i++) {
      const node = inside(r, rows) * columns + inside(c, columns); // past the edge the land goes on as it is there
      spread[i] = shares[node] * 2 > weights[node] ? sums[node] / weights[node] : -1;
    }
  }
  return spread;
}

/** the mean around each node, taken twice: a smooth land */
function blur(from: Float32Array, columns: number, rows: number, radius: number): Float32Array {
  let [source, target] = [from.slice(), new Float32Array(from.length)];
  const pass = (lines: number, length: number, line: number, next: number) => {
    for (let i = 0; i < lines; i++) {
      const start = i * line;
      const read = (k: number) => source[start + Math.min(Math.max(k, 0), length - 1) * next];
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += read(k);
      for (let k = 0; k < length; k++) {
        target[start + k * next] = sum / (2 * radius + 1);
        sum += read(k + radius + 1) - read(k - radius);
      }
    }
    [source, target] = [target, source];
  };
  for (let i = 0; i < 2; i++) {
    pass(rows, columns, columns, 1);
    pass(columns, rows, 1, columns);
  }
  return source;
}

export function buildReliefField(land: Land): ReliefField {
  const { width, height, rivers, seed } = land;
  const step = Math.sqrt((width * height) / NODES);
  const [columns, rows] = [width, height].map(side => Math.ceil(side / step) + 1 + 2 * MARGIN);
  const count = columns * rows;
  const base = spreadHeights(land, columns, rows, step);

  // where the water goes to: the sea, the lakes and off the map
  const isOutlet = new Uint8Array(count);
  for (let i = 0; i < count; i++) if (base[i] < 0) isOutlet[i] = 1;
  for (let c = 0; c < columns; c++) isOutlet[c] = isOutlet[count - 1 - c] = 1;
  for (let r = 0; r < rows; r++) isOutlet[r * columns] = isOutlet[(r + 1) * columns - 1] = 1;

  // the way of the rivers, from the mouth up, so that none runs in a circle
  const course = new Int32Array(count).fill(-1);
  const getMouth = (node: number) => {
    let mouth = node;
    while (course[mouth] >= 0) mouth = course[mouth];
    return mouth;
  };
  for (const river of rivers) {
    const nodes = getNodes(river, { columns, rows, step });
    for (let k = nodes.length - 2; k >= 0; k--) {
      const [node, next] = [nodes[k], nodes[k + 1]];
      if (!isOutlet[node] && course[node] < 0 && getMouth(next) !== node) course[node] = next;
    }
    if (nodes.length) isOutlet[getMouth(nodes[nodes.length - 1])] = 1;
  }

  const heights = new Float32Array(count); // a start for the first streams, soon forgotten
  const uplift = new Float32Array(count);
  const rough = new Uint8Array(count);
  for (let r = 0, i = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++, i++) {
      const high = Math.max(base[i], 0);
      const [x, y] = [c * step, r * step];
      const hills = getHills(seed, x / 30, y / 30) + 0.6 * getHills(seed + 1, x / 13, y / 13);
      uplift[i] = Math.max(0.02, high ** 1.1 * (1 + 1.1 * (hills + 0.4 * getHills(seed + 2, x / 6, y / 6))));
      rough[i] = Math.min(high * 1.7, 1) * 255;
      if (!isOutlet[i]) heights[i] = 1 + high * 30 + toShare(mix(mix(seed, c), r)) * 0.5;
    }
  }

  const to = new Int32Array(count); // the node the water of a node flows to
  flood(heights, isOutlet, course, to, columns, rows);
  wearDown(heights, uplift, isOutlet, course, to, columns);

  const wide = blur(heights, columns, rows, Math.max(1, Math.round(14 / step)));
  for (let i = 0; i < count; i++)
    heights[i] = Math.max(base[i], 0) * (HIGHEST / step) + STEEPER * (heights[i] - wide[i]);
  return { heights: soften(heights, columns, rows), rough, columns, rows, step, seed };
}

/** Give every node a way down: from the outlets and the rivers up, the lowest land first */
function flood(
  heights: Float32Array,
  isOutlet: Uint8Array,
  course: Int32Array,
  to: Int32Array,
  columns: number,
  rows: number
): void {
  const count = heights.length;
  const first = new Int32Array(LEVELS).fill(-1); // of the nodes to go on from, by their height
  const after = new Int32Array(count);
  const isSeen = new Uint8Array(count);
  const highest = heights.reduce((most, height) => Math.max(most, height), 1);
  const add = (node: number, level: number) => {
    after[node] = first[level];
    first[level] = node;
    isSeen[node] = 1;
  };
  for (let i = 0; i < count; i++) {
    if (!isOutlet[i] && course[i] < 0) continue;
    to[i] = isOutlet[i] ? i : course[i];
    add(i, 0);
  }
  for (let level = 0; level < LEVELS; level++) {
    while (first[level] >= 0) {
      const node = first[level];
      first[level] = after[node];
      const c = node % columns;
      const r = (node - c) / columns;
      for (let k = 0; k < 8; k++) {
        const [nextColumn, nextRow] = [c + COLUMNS[k], r + ROWS[k]];
        if (nextColumn < 0 || nextRow < 0 || nextColumn >= columns || nextRow >= rows) continue;
        const next = nextRow * columns + nextColumn;
        if (isSeen[next]) continue;
        to[next] = node;
        add(next, Math.max(level, Math.floor((heights[next] / highest) * (LEVELS - 1))));
      }
    }
  }
}

/**
 * The land rises, and each stream wears it down the faster the steeper it runs and the more land it drains, until the
 * two are even: the implicit way of Braun and Willett, from the mouths up, for any span of time
 */
function wearDown(
  heights: Float32Array,
  uplift: Float32Array,
  isOutlet: Uint8Array,
  course: Int32Array,
  to: Int32Array,
  columns: number
): void {
  const count = heights.length;
  const ways = COLUMNS.map((column, k) => column + ROWS[k] * columns);
  const chances = Float32Array.from({ length: 4096 }, (_, i) => 0.75 + 0.5 * toShare(i)); // streams run less straight
  const starts = new Int32Array(count + 1); // of the nodes that flow to a node, among all of them
  const sources = new Int32Array(count);
  const order = new Int32Array(count); // from the outlets up
  const drained = new Float32Array(count);

  for (let turn = 0; turn < TURNS; turn++) {
    for (let node = 0; turn && node < count; node++) {
      if (isOutlet[node] || course[node] >= 0) continue;
      const chance = Math.imul(node, 0x9e3779b1) >>> 20;
      const height = heights[node];
      let steepest = 0;
      for (let k = 0; k < 8; k++) {
        const fall =
          (height - heights[node + ways[k]]) * chances[(chance + k * 511) & 4095] * (k < 4 ? 1 : Math.SQRT1_2);
        if (fall <= steepest) continue;
        steepest = fall;
        to[node] = node + ways[k];
      }
    }

    starts.fill(0);
    let known = 0;
    for (let i = 0; i < count; i++) {
      if (to[i] === i) order[known++] = i;
      else starts[to[i] + 1]++;
    }
    for (let i = 0; i < count; i++) starts[i + 1] += starts[i];
    const next = starts.slice(0, count);
    for (let i = 0; i < count; i++) if (to[i] !== i) sources[next[to[i]]++] = i;
    for (let k = 0; k < known; k++) {
      for (let at = starts[order[k]]; at < starts[order[k] + 1]; at++) order[known++] = sources[at];
    }

    drained.fill(1);
    for (let k = count - 1; k >= 0; k--) if (to[order[k]] !== order[k]) drained[to[order[k]]] += drained[order[k]];
    for (let k = 0; k < count; k++) {
      const node = order[k];
      const way = Math.abs(to[node] - node);
      if (!way) continue;
      const wear = drained[node] ** WEAR * AGE * (way === 1 || way === columns ? 1 : Math.SQRT1_2);
      heights[node] = (heights[node] + uplift[node] * AGE + wear * heights[to[node]]) / (1 + wear);
    }
  }
}

/** Slopes crumble: no edge is left as sharp as a node */
function soften(heights: Float32Array, columns: number, rows: number): Float32Array {
  const soft = heights.slice();
  for (let r = 1; r < rows - 1; r++) {
    for (let node = r * columns + 1; node < (r + 1) * columns - 1; node++) {
      const [up, down] = [node - columns, node + columns];
      const straight = heights[node - 1] + heights[node + 1] + heights[up] + heights[down];
      const across = heights[up - 1] + heights[up + 1] + heights[down - 1] + heights[down + 1];
      soft[node] = heights[node] * 0.36 + straight * 0.11 + across * 0.05;
    }
  }
  return soft;
}
