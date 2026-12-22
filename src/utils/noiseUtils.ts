// Chance that depends on the place alone: whoever asks about a place, tile or level, is told the same

export function mix(seed: number, value: number): number {
  let h = Math.imul(seed ^ value, 0x5bd1e995);
  h = Math.imul(h ^ (h >>> 13), 0x85ebca6b);
  return h ^ (h >>> 16);
}

/** from 0 to 1 */
export const toShare = (seed: number): number => (mix(seed, 0x9e3779b9) >>> 0) / 4294967296;

/** a seed for some whole numbers */
export function seedOf(seed: number, a: number, b: number): number {
  return mix(mix(seed, a), b);
}

/** a seed for a text, such as the one of a map */
export const seedOfText = (text: string): number =>
  Array.from(text).reduce((seed, letter) => seedOf(seed, letter.charCodeAt(0), 0), 1);

const ease = (t: number): number => t * t * (3 - 2 * t);

/** a value from 0 to 1 that changes slowly from one unit to the next */
export function getNoise(seed: number, x: number, y: number): number {
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const [tx, ty] = [ease(x - column), ease(y - row)];
  const [above, below] = [mix(seed, row), mix(seed, row + 1)];
  const top = toShare(mix(above, column)) * (1 - tx) + toShare(mix(above, column + 1)) * tx;
  const bottom = toShare(mix(below, column)) * (1 - tx) + toShare(mix(below, column + 1)) * tx;
  return top * (1 - ty) + bottom * ty;
}

/** a slope from -1 to 1 either way, told by two halves of a number */
const getSlope = (own: number, dx: number, dy: number): number =>
  ((own & 0xffff) / 0x7fff - 1) * dx + ((own >>> 16) / 0x7fff - 1) * dy;

/** hills and hollows around 0, within about 0.7 of it: their slopes show no trace of the grid, as those of noise do */
export function getHills(seed: number, x: number, y: number): number {
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const [dx, dy] = [x - column, y - row];
  const tx = dx * dx * dx * (dx * (dx * 6 - 15) + 10);
  const ty = dy * dy * dy * (dy * (dy * 6 - 15) + 10);
  const [above, below] = [mix(seed, row), mix(seed, row + 1)];
  const corner = (line: number, side: 0 | 1, fall: number) =>
    getSlope(mix(mix(line, column + side), 5), dx - side, fall);
  const top = corner(above, 0, dy) * (1 - tx) + corner(above, 1, dy) * tx;
  const bottom = corner(below, 0, dy - 1) * (1 - tx) + corner(below, 1, dy - 1) * tx;
  return top * (1 - ty) + bottom * ty;
}

/**
 * the same with finer and finer detail, each of the wavelengths fainter than the one before; spread over 0 to 1.
 * Detail finer than asked for is left out: with it, a value only moves a little
 */
export function getRoughNoise(seed: number, x: number, y: number, wavelengths: number[], finest = 0): number {
  let [sum, total, weight] = [0, 0, 1];
  for (let i = 0; i < wavelengths.length; i++) {
    const isSeen = wavelengths[i] >= finest;
    sum += (isSeen ? getNoise(seed + i, x / wavelengths[i], y / wavelengths[i]) : 0.5) * weight;
    total += weight;
    weight *= 0.6;
  }
  return Math.min(Math.max((sum / total - 0.5) * 2.1 + 0.5, 0), 1); // the sum of several keeps near the middle
}
