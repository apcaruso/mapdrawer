// The shade of the hills: light from the upper left on the lie of the land. Closer by the land shows finer and finer
// ridges, told by the place alone, so that tiles and levels agree
import { mix, toShare } from "@/utils/noiseUtils";
import type { Frame } from "./local-path";
import type { Box } from "./path-geometry";
import { MARGIN, type ReliefField } from "./relief-field";
import type { Canvas2D } from "./tile-painter";

export interface ShadeOp {
  relief: string; // the field it shows
  strength: number; // up to 1
}

/** a lattice of points on the map */
interface Points {
  x0: number;
  y0: number;
  gap: number; // map units between two
  width: number; // points in a row
  height: number; // rows
}

type CreatePicture = (pixels: Uint8ClampedArray<ArrayBuffer>, size: number) => CanvasImageSource;

const PIXELS = 2; // between the points the light is worked out at
const LOCAL_PIXELS = 4; // the same up close, where the field itself is smooth
const FINEST = 12; // pixels: the shortest waves of the land
const FAINTER = 0.8; // each half as long as the one before
const RUGGED = 0.45; // height of a ridge by its length, on the most rugged land
const EVEN = 0.02; // ruggedness of land without ridges
const ROUND = 0.004; // how blunt the ridges are
const SUN_SHARE = 0.7; // of the light: the sun is in the upper left
const SKY_SHARE = 0.15; // of what comes from the left, and from above
const [SUN, SKY] = [Math.hypot(1, 1, 1.2), Math.hypot(1, 1.2)];
const FLAT = (1.2 * SUN_SHARE) / SUN + (2.4 * SKY_SHARE) / SKY;

/** the light on a slope: 0 on flat land, less in the shade and more on the side of the sun */
export function getLight(slopeX: number, slopeY: number): number {
  const sun = Math.max(0, 1.2 + slopeX + slopeY) * (SUN_SHARE / SUN);
  const sky = (Math.max(0, 1.2 + slopeX) + Math.max(0, 1.2 + slopeY)) * (SKY_SHARE / SKY);
  return (sun + sky) / Math.sqrt(slopeX * slopeX + slopeY * slopeY + 1) - FLAT;
}

// hills told by tables: a tile asks for hundreds of thousands of them
const SPREAD = 256; // places after which they come again
const chances = Uint8Array.from({ length: SPREAD }, (_, i) => mix(0x5ade, i) >>> 24);
const slopesX = Float32Array.from({ length: SPREAD }, (_, i) => 2 * toShare(i) - 1);
const slopesY = Float32Array.from({ length: SPREAD }, (_, i) => 2 * toShare(i + SPREAD) - 1);

/** hills and hollows around 0, within about 0.7 of it */
function getHills(seed: number, x: number, y: number): number {
  const column = Math.floor(x);
  const row = Math.floor(y);
  const dx = x - column;
  const dy = y - row;
  const tx = dx * dx * dx * (dx * (dx * 6 - 15) + 10);
  const ty = dy * dy * dy * (dy * (dy * 6 - 15) + 10);
  const above = chances[(row + seed) & 255] + column;
  const below = chances[(row + seed + 1) & 255] + column;
  const a = chances[above & 255];
  const b = chances[(above + 1) & 255];
  const c = chances[below & 255];
  const d = chances[(below + 1) & 255];
  const top = (slopesX[a] * dx + slopesY[a] * dy) * (1 - tx) + (slopesX[b] * (dx - 1) + slopesY[b] * dy) * tx;
  const low =
    (slopesX[c] * dx + slopesY[c] * (dy - 1)) * (1 - tx) + (slopesX[d] * (dx - 1) + slopesY[d] * (dy - 1)) * tx;
  return top * (1 - ty) + low * ty;
}

/** the weights of the four nodes around a place between the two in the middle: a cubic B-spline, smooth in its slopes */
function setWeights(weights: Float64Array, at: number, t: number): void {
  const s = 1 - t;
  weights[at] = (s * s * s) / 6;
  weights[at + 1] = (3 * t * t * t - 6 * t * t + 4) / 6;
  weights[at + 2] = (3 * s * s * s - 6 * s * s + 4) / 6;
  weights[at + 3] = (t * t * t) / 6;
}

const WAVE_NUMBERS = 4; // the seed, the cosine and the sine of the way it lies, by its length, and its height

/** the ridges that show with the points so far apart, each half as long as the one before and turned from it */
function getWaves({ step, seed }: ReliefField, gap: number): Float64Array {
  const waves: number[] = [];
  for (let n = 0, length = 3 * step; length / gap > FINEST / PIXELS && n < 14; n++, length /= 2)
    waves.push((seed + n * 37) & 255, Math.cos(n) / length, Math.sin(n) / length, length * FAINTER ** n * RUGGED);
  return Float64Array.from(waves);
}

/** the heights of a lattice of points, in map units */
function readHeights(field: ReliefField, { x0, y0, gap, width, height }: Points): Float32Array {
  const { heights, rough, columns, rows, step } = field;
  const read = new Float32Array(width * height);
  const waves = getWaves(field, gap);

  const starts = new Int32Array(width);
  const weights = new Float64Array(width * 4);
  const rights = new Float64Array(width); // how far each point is on the way to the next node
  for (let i = 0; i < width; i++) {
    const at = (x0 + i * gap) / step + MARGIN;
    starts[i] = Math.min(Math.max(Math.floor(at) - 1, 0), columns - 4);
    rights[i] = at - Math.floor(at);
    setWeights(weights, i * 4, rights[i]);
  }
  const line = new Float64Array(columns);
  const rugged = new Float64Array(columns);
  const down = new Float64Array(4);
  const [left, right] = [starts[0], starts[width - 1] + 4];
  for (let j = 0; j < height; j++) {
    const y = y0 + j * gap;
    const at = y / step + MARGIN;
    const row = Math.min(Math.max(Math.floor(at) - 1, 0), rows - 4) * columns;
    const below = at - Math.floor(at);
    setWeights(down, 0, below);
    for (let c = left; c < right; c++) {
      const node = row + c;
      line[c] =
        heights[node] * down[0] +
        heights[node + columns] * down[1] +
        heights[node + 2 * columns] * down[2] +
        heights[node + 3 * columns] * down[3];
      rugged[c] = (rough[node + columns] * (1 - below) + rough[node + 2 * columns] * below) / 255;
    }
    for (let i = 0; i < width; i++) {
      const [c, k] = [starts[i], i * 4];
      const smooth =
        line[c] * weights[k] +
        line[c + 1] * weights[k + 1] +
        line[c + 2] * weights[k + 2] +
        line[c + 3] * weights[k + 3];
      const share = rugged[c + 1] + (rugged[c + 2] - rugged[c + 1]) * rights[i] - EVEN; // from 0 on: a step would show
      let ridges = 0;
      if (share > 0) {
        const x = x0 + i * gap;
        for (let n = 0; n < waves.length; n += WAVE_NUMBERS) {
          const cos = waves[n + 1];
          const sin = waves[n + 2];
          const hills = getHills(waves[n], x * cos - y * sin, x * sin + y * cos);
          ridges += (0.4 - Math.sqrt(hills * hills + ROUND)) * waves[n + 3];
        }
      }
      read[j * width + i] = smooth * step + ridges * share;
    }
  }
  return read;
}

const FROM_FAR = 1.15; // times as strong with the whole map in view
const DEEPEST = 0.72; // the most of the map that a shade covers
const SHADE = [28, 30, 52];
const LIGHT = [255, 252, 238];

/** a pixel for each point: dark or light, and as solid as the slope is steep */
export function getShade(field: ReliefField, points: Points, strength: number): Uint8ClampedArray<ArrayBuffer> {
  const { x0, y0, gap, width, height } = points;
  const corners = { x0: x0 - gap / 2, y0: y0 - gap / 2, gap, width: width + 1, height: height + 1 };
  const heights = readHeights(field, corners);
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const at = j * (width + 1) + i;
      const across = heights[at + width + 2] - heights[at];
      const other = heights[at + width + 1] - heights[at + 1];
      const light = getLight((across - other) / (2 * gap), (across + other) / (2 * gap));
      const color = light < 0 ? SHADE : LIGHT;
      const pixel = (j * width + i) * 4;
      pixels[pixel] = color[0];
      pixels[pixel + 1] = color[1];
      pixels[pixel + 2] = color[2];
      pixels[pixel + 3] = (1 - Math.exp(light < 0 ? light * 2.7 : light * -2)) * DEEPEST * 255 * strength;
    }
  }
  return pixels;
}

/** open sea has no hills to light */
function hasLand({ rough, columns, rows, step }: ReliefField, { x0, y0, x1, y1 }: Box): boolean {
  const toNode = (at: number, length: number) => Math.min(Math.max(at / step + MARGIN, 0), length - 1);
  const [left, right] = [Math.floor(toNode(x0, columns)) - 2, Math.ceil(toNode(x1, columns)) + 3];
  const last = Math.min(Math.ceil(toNode(y1, rows)) + 2, rows - 1);
  for (let row = Math.max(Math.floor(toNode(y0, rows)) - 2, 0); row <= last; row++)
    if (rough.subarray(row * columns + Math.max(left, 0), row * columns + Math.min(right, columns)).some(Boolean))
      return true;
  return false;
}

/** up close the land is not as steep as it looks from far, and there is more to see on it */
const getFade = (density: number): number => Math.min(Math.max(1.27 - 0.12 * Math.log2(density), 0.55), FROM_FAR);

/** lay the shade over a part of the map */
export function paintShade(
  canvas: Canvas2D,
  field: ReliefField,
  { strength }: ShadeOp,
  box: Box,
  { x, y, density }: Pick<Frame, "x" | "y" | "density">,
  createPicture: CreatePicture
): boolean {
  if (!(strength > 0) || !hasLand(field, box)) return false;
  const shown = strength * getFade(density);
  const pixels = density * field.step > 24 ? LOCAL_PIXELS : PIXELS;
  const gap = pixels / density;
  const [column, row] = [Math.floor(box.x0 / gap) - 1, Math.floor(box.y0 / gap) - 1]; // points all tiles have
  const size = Math.ceil((box.x1 - box.x0) / gap) + 3;
  const points = { x0: (column + 0.5) * gap, y0: (row + 0.5) * gap, gap, width: size, height: size };
  const picture = createPicture(getShade(field, points, shown), size);
  canvas.globalCompositeOperation = "source-over";
  canvas.globalAlpha = 1;
  canvas.drawImage(picture, (column * gap - x) * density, (row * gap - y) * density, size * pixels, size * pixels);
  return true;
}
