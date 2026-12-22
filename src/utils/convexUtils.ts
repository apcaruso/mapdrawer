// Convex polygons cut by straight lines: what is left of one is convex again
export type Point = [x: number, y: number];

export function getArea(ring: readonly Point[]): number {
  let double = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
    double += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return Math.abs(double) / 2;
}

/** the middle of the corners */
export function getMiddle(ring: readonly Point[]): Point {
  let [x, y] = [0, 0];
  for (const point of ring) [x, y] = [x + point[0], y + point[1]];
  return [x / ring.length, y / ring.length];
}

/** What of a polygon lies on the side of a line its normal points to. The line passes through a point */
export function cut(ring: readonly Point[], [px, py]: Point, nx: number, ny: number): Point[] {
  const kept: Point[] = [];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [from, to] = [ring[j], ring[i]];
    const before = (from[0] - px) * nx + (from[1] - py) * ny;
    const after = (to[0] - px) * nx + (to[1] - py) * ny;
    if (before >= 0 !== after >= 0) {
      const share = before / (before - after);
      kept.push([from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share]);
    }
    if (after >= 0) kept.push(to);
  }
  return kept;
}

/** the normal of the side from a corner to the next one that points into the polygon */
function getInward(ring: readonly Point[], index: number, [mx, my]: Point): Point {
  const [[ax, ay], [bx, by]] = [ring[index], ring[(index + 1) % ring.length]];
  const length = Math.hypot(bx - ax, by - ay) || 1;
  const [nx, ny] = [(ay - by) / length, (bx - ax) / length];
  return (mx - ax) * nx + (my - ay) * ny < 0 ? [-nx, -ny] : [nx, ny];
}

/** the polygon with each side moved inwards by a width of its own; empty when nothing is left */
export function inset(ring: readonly Point[], getWidth: (index: number) => number): Point[] {
  const middle = getMiddle(ring);
  let left = ring.slice();
  for (let i = 0; i < ring.length && left.length > 2; i++) {
    const [nx, ny] = getInward(ring, i, middle);
    const width = getWidth(i);
    left = cut(left, [ring[i][0] + nx * width, ring[i][1] + ny * width], nx, ny);
  }
  return left.length > 2 ? left : [];
}

/** the index of the corner the longest side starts at */
export function getLongestSide(ring: readonly Point[]): number {
  let [longest, index] = [0, 0];
  for (let i = 0; i < ring.length; i++) {
    const next = ring[(i + 1) % ring.length];
    const length = Math.hypot(next[0] - ring[i][0], next[1] - ring[i][1]);
    if (length > longest) [longest, index] = [length, i];
  }
  return index;
}

/** The polygon in parts of about an area, cut across its longest side again and again, a gap left at each cut */
export function divide(ring: readonly Point[], area: number, gap: number, random: () => number): Point[][] {
  const parts: Point[][] = [];
  const pending = [ring.slice()];
  for (let part = pending.pop(); part; part = pending.pop()) {
    const size = getArea(part);
    if (size < area * (1 + random())) {
      if (size > area / 5) parts.push(part);
      continue;
    }
    const start = getLongestSide(part);
    const [a, b] = [part[start], part[(start + 1) % part.length]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lean = (random() - 0.5) * 0.15;
    const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const [nx, ny] = [ux - uy * lean, uy + ux * lean];
    const share = 0.38 + 0.24 * random();
    const [x, y] = [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
    const halves = [
      cut(part, [x - (nx * gap) / 2, y - (ny * gap) / 2], -nx, -ny),
      cut(part, [x + (nx * gap) / 2, y + (ny * gap) / 2], nx, ny)
    ];
    for (const half of halves) if (half.length > 2) pending.push(half);
  }
  return parts;
}
