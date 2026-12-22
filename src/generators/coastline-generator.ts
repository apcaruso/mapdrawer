import Alea from "alea";
import type { Point } from "@/types/global";
import { clipPoly, minmax } from "../utils";
import type { Feature } from "./features-generator";

declare global {
  // vendored lib, loaded as a classic script from public/libs/simplify.js
  var simplify: (points: Point[], tolerance: number, highestQuality?: boolean) => Point[];
}

export interface CoastlineSettings {
  enabled: boolean; // master toggle — false bypasses all fractalization
  maxDepth: number; // max recursion depth per edge
  baseAmplitude: number; // peak displacement (scales with √edgeLength)
  amplitudeDecay: number; // amplitude multiplier per recursion level
  minEdge: number; // edges shorter than this are never subdivided
  smoothThreshold: number; // roughness values below this → zero displacement
  roughnessContrast: number; // power applied to the roughness field
  roughnessScale: number; // size of a calm or rough stretch of coast, in map units
  lakeSmoothThreshMult: number; // smooth-threshold multiplier for lake shores (1 = same as ocean, higher = calmer)
  variant: number; // reshuffles the coastlines of the map, changing nothing else about them
}

export interface FractalizedShape {
  points: Point[];
  origIndices: number[]; // index in points[] where original vertex i lives
}

/** The coastline every new map starts from. The one definition of these values */
const DEFAULT_COASTLINE: Readonly<CoastlineSettings> = {
  enabled: true,
  maxDepth: 4,
  baseAmplitude: 1.5,
  amplitudeDecay: 0.9,
  minEdge: 1,
  smoothThreshold: 0.25,
  roughnessContrast: 1.5,
  roughnessScale: 60,
  lakeSmoothThreshMult: 2.0,
  variant: 0
};

const SIMPLIFICATION_TOLERANCE = 0.3;
const SHORE = 0.3; // map units of land in front of a burg by the water, however its coast is displaced
const SHORE_LEAST = 0.2; // and what its displacement leaves of that

// noise is keyed by position, not by sequence index, so editing one vertex leaves the rest of the coast untouched
const QUANTUM = 64; // coordinates are keyed to 1/64 of a map unit, below which a move changes nothing
const OCTAVE_WEIGHT = 0.35; // share of the roughness field coming from the half-scale octave
const FIELD_STRETCH = 1.9; // interpolated noise clusters around ½; spread it like the profile it replaces

/** the point of an edge nearest to a place: how far it is, and at which share of the edge */
function getDistance([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): { distance: number; share: number } {
  const [dx, dy] = [bx - ax, by - ay];
  const share = minmax(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return { distance: Math.hypot(ax + share * dx - x, ay + share * dy - y), share };
}

const SQUARE = 16; // map units: the places are kept by the square they lie in
const NONE: Point[] = [];

/** tells the places that may lie near an edge, out of many */
function findNear(places: Point[]): (a: Point, b: Point, reach: number) => Point[] {
  const squares = new Map<number, Point[]>();
  const getKey = (column: number, row: number) => column * 65536 + row;
  for (const place of places) {
    const key = getKey(Math.floor(place[0] / SQUARE), Math.floor(place[1] / SQUARE));
    const square = squares.get(key);
    square ? square.push(place) : squares.set(key, [place]);
  }
  return (a, b, reach) => {
    if (!squares.size) return NONE;
    const [x0, x1] = [Math.min(a[0], b[0]) - reach, Math.max(a[0], b[0]) + reach];
    const [y0, y1] = [Math.min(a[1], b[1]) - reach, Math.max(a[1], b[1]) + reach];
    let near = NONE;
    for (let column = Math.floor(x0 / SQUARE); column <= Math.floor(x1 / SQUARE); column++) {
      for (let row = Math.floor(y0 / SQUARE); row <= Math.floor(y1 / SQUARE); row++) {
        for (const place of squares.get(getKey(column, row)) ?? NONE) {
          if (place[0] >= x0 && place[0] <= x1 && place[1] >= y0 && place[1] <= y1) near = [...near, place];
        }
      }
    }
    return near;
  };
}

/** Owns the coastline settings, the fractal displacement and the path built from it: nobody else fractalizes */
class CoastlineGenerator {
  // the last shape built for a feature; a regenerated feature is a new object, so its entry is dropped with it
  // TODO: does it have to be cleared on dialog close?
  private shapes = new WeakMap<Feature, { key: string; outline: Point[]; shape: FractalizedShape }>();

  // the last path built for a feature id: a markup rebuilds every feature, yet most rings come out the same
  private paths = new Map<number, { key: string; ring: Float64Array; path: string }>();

  /** Settings of the map on screen: a fact, read at render time and saved with the file */
  get settings(): CoastlineSettings {
    return options.map.coastline;
  }

  /** Apply a user change: it shapes this map, and the next map starts from it */
  update(change: Partial<CoastlineSettings>): void {
    Object.assign(options.map.coastline, change);
    Options.save();
  }

  getDefaultSettings(): CoastlineSettings {
    return { ...DEFAULT_COASTLINE };
  }

  /** The seed a feature's coastline is generated from: its own, and the same after any redraw */
  featureSeed(featureId: number, settings = this.settings): number {
    return Alea(`${options.map.seed}_c${featureId}_${settings.variant}`).uint32() | 0;
  }

  /** The settings a feature's shore is displaced with: a lake shore is calmer by its multiplier */
  shoreSettings(feature: Pick<Feature, "type" | "coastline">): CoastlineSettings {
    const settings = feature.coastline || this.settings;
    const { lakeSmoothThreshMult, smoothThreshold } = settings;
    if (feature.type !== "lake" || lakeSmoothThreshMult === 1) return settings;
    return { ...settings, smoothThreshold: Math.min(1, smoothThreshold * lakeSmoothThreshMult) };
  }

  /** Whether a shore is jagged up close too: one made smooth stays so */
  isNatural(feature: Pick<Feature, "type" | "coastline">): boolean {
    return this.shoreSettings(feature).enabled;
  }

  /** The polygon a feature's coastline is built from: its vertices, simplified and clipped to the map */
  getFeatureOutline(feature: Feature): Point[] {
    const points = feature.vertices.map(vertex => pack.vertices.p[vertex]);
    if (points.some(point => point === undefined)) {
      ERROR && console.error("Undefined point in getFeatureOutline");
      return [];
    }

    const simplifiedPoints = simplify(points, SIMPLIFICATION_TOLERANCE);
    const outline = clipPoly(simplifiedPoints, options.map.graph.width, options.map.graph.height, 1);
    return this.leadAroundBurgs(outline, this.getShoreBurgs(feature), feature.type === "lake");
  }

  /** The burgs of the cells a feature outline runs along */
  private getShoreBurgs(feature: Feature): Point[] {
    const found = new Set<number>();
    for (const vertex of feature.vertices) {
      for (const cellId of pack.vertices.c?.[vertex] ?? []) if (pack.cells.burg?.[cellId]) found.add(cellId);
    }
    return Array.from(found, cellId => pack.burgs[pack.cells.burg[cellId]])
      .filter(burg => burg && !burg.removed)
      .map(({ x, y }) => [x, y]);
  }

  /** A burg stands on land: the outline gets a point in front of each one it comes too close to */
  private leadAroundBurgs(outline: Point[], burgs: Point[], isLake: boolean): Point[] {
    if (outline.length < 3 || !burgs.length) return outline;
    const getNear = findNear(burgs);
    const nearest = new Map<Point, { index: number; distance: number; share: number }>();
    let area = 0;
    outline.forEach((a, index) => {
      const b = outline[(index + 1) % outline.length];
      area += a[0] * b[1] - b[0] * a[1];
      if (this.isOnBorder(a) && this.isOnBorder(b)) return;
      for (const burg of getNear(a, b, SHORE)) {
        const { distance, share } = getDistance(burg, a, b);
        if (distance < (nearest.get(burg)?.distance ?? 2 * SHORE)) nearest.set(burg, { index, distance, share });
      }
    });
    if (!nearest.size) return outline;

    const side = area > 0 === isLake ? -1 : 1; // of an edge, where the land is
    const points = [...outline];
    // from the last edge to the first, and along each: what is added moves none of the ones still to come
    const order = [...nearest].sort(([, a], [, b]) => b.index - a.index || b.share - a.share);
    for (const [[x, y], { index, distance, share }] of order) {
      const next = (index + 1) % outline.length;
      const [a, b] = [outline[index], outline[next]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [nx, ny] = [(-(b[1] - a[1]) / length) * side, ((b[0] - a[0]) / length) * side]; // toward the land
      const depth = (x - a[0]) * nx + (y - a[1]) * ny < 0 ? -distance : distance;
      if (depth >= SHORE) continue;
      const front = SHORE + (SHORE - depth) / 3; // an arc bent by a point goes three quarters of the way to it
      const point: Point = [x - nx * front, y - ny * front];

      // a corner of the outline that is the nearest itself gives way to the point
      const corner = share < 0.1 ? a : share > 0.9 ? b : null;
      if (!corner) points.splice(index + 1, 0, point);
      else if (!this.isOnBorder(corner) && points.includes(corner)) points[points.indexOf(corner)] = point;
    }
    return points;
  }

  /** The feature outline displaced into its coastline. Seeded per feature, so it keeps its shape no matter what else was generated or drawn before */
  getFeatureShape(feature: Feature, outline = this.getFeatureOutline(feature)): FractalizedShape {
    const settings = this.shoreSettings(feature);
    if (outline.length < 3 || !settings.enabled) return { points: outline, origIndices: outline.map((_, i) => i) };

    const seed = this.featureSeed(feature.i, settings);
    const burgs = this.getShoreBurgs(feature);
    const key = `${seed}|${JSON.stringify(settings)}|${burgs.join()}`;
    const cached = this.shapes.get(feature);
    if (cached?.key === key && this.sameOutline(cached.outline, outline)) return cached.shape;

    const shape = this.fractalize(outline, seed, settings, burgs);
    this.shapes.set(feature, { key, outline, shape });
    return shape;
  }

  private sameOutline = (a: Point[], b: Point[]) =>
    a.length === b.length && a.every(([x, y], i) => x === b[i][0] && y === b[i][1]);

  /** Closed SVG path of the feature outline, fractalized as configured */
  getFeaturePath(feature: Feature): string {
    const settings = this.shoreSettings(feature);
    const { width, height } = options.map.graph;
    const key = `${this.featureSeed(feature.i, settings)}|${JSON.stringify(settings)}|${width}x${height}`;
    const cached = this.paths.get(feature.i);
    if (cached?.key === key && this.sameRing(cached.ring, feature)) return cached.path;

    const outline = this.getFeatureOutline(feature);
    const path = outline.length ? `${this.buildPath(this.getFeatureShape(feature, outline), 1)}Z` : "";
    this.paths.set(feature.i, { key, ring: this.getRing(feature), path });
    return path;
  }

  /** the positions of a vertex chain and what tells the burgs along it, flat: what a cached path was built from */
  private getRing({ vertices }: Feature): Float64Array {
    const ring = new Float64Array(vertices.length * 2 + 1);
    vertices.forEach((vertex, i) => {
      const point = pack.vertices.p[vertex];
      ring[i * 2] = point?.[0] ?? Number.NaN; // an unknown vertex never matches
      ring[i * 2 + 1] = point?.[1] ?? Number.NaN;
    });
    ring[vertices.length * 2] = this.getBurgsKey(vertices);
    return ring;
  }

  private sameRing(ring: Float64Array, { vertices }: Feature): boolean {
    if (ring.length !== vertices.length * 2 + 1) return false;
    const { p } = pack.vertices;
    for (let i = 0; i < vertices.length; i++) {
      const point = p[vertices[i]];
      if (point?.[0] !== ring[i * 2] || point[1] !== ring[i * 2 + 1]) return false;
    }
    return ring[vertices.length * 2] === this.getBurgsKey(vertices);
  }

  /** a number that changes when a burg along a vertex chain comes, goes or moves */
  private getBurgsKey(vertices: number[]): number {
    const { burgs, vertices: all } = pack;
    const { burg } = pack.cells ?? {};
    if (!burg || !burgs || !all.c) return 0;
    let key = 0;
    let last = 0; // most cells have several vertices in a row
    for (let i = 0; i < vertices.length; i++) {
      const cells = all.c[vertices[i]];
      for (let j = 0; j < cells.length; j++) {
        const burgId = burg[cells[j]];
        if (!burgId || burgId === last) continue;
        last = burgId;
        const { x, y, removed } = burgs[burgId];
        if (!removed) key = (Math.imul(key, 31) + Math.round(x * 100) * 40503 + Math.round(y * 100)) | 0;
      }
    }
    return key;
  }

  /** Roughness of the field along a line of points: which stretches of a coast are jagged and which stay calm */
  sampleRoughness(seed: number, points: Point[], settings = this.settings): Float32Array {
    const profile = new Float32Array(points.length);
    for (let i = 0; i < points.length; i++) {
      profile[i] = this.roughnessAt(seed, points[i][0], points[i][1], settings);
    }
    return profile;
  }

  /** Roughness at a place in [0, 1]: two octaves of value noise, keyed by position so a local edit stays local */
  roughnessAt(seed: number, x: number, y: number, settings = this.settings): number {
    const scale = Math.max(settings.roughnessScale, 1);
    const base = this.fieldAt(seed, x, y, scale);
    const detail = this.fieldAt(seed ^ 0x9e3779b9, x, y, scale / 2);
    const combined = base * (1 - OCTAVE_WEIGHT) + detail * OCTAVE_WEIGHT;

    // interpolated noise clusters around ½; spread it over the full range or the contrast flattens every coast
    const spread = minmax((combined - 0.5) * FIELD_STRETCH + 0.5, 0, 1);
    return spread ** settings.roughnessContrast;
  }

  /**
   * Displace a polygon into a naturalistic coastline, never across a burg. Deterministic: the same seed and settings
   * repeat the shape
   */
  fractalize(points: Point[], seed: number, settings = this.settings, burgs: Point[] = []): FractalizedShape {
    const n = points.length;
    const resultPts: Point[] = [];
    const origIndices: number[] = [];
    const getNear = findNear(burgs);

    for (let i = 0; i < n; i++) {
      origIndices.push(resultPts.length);
      resultPts.push(points[i]);

      const [a, b] = [points[i], points[(i + 1) % n]];
      if (this.isOnBorder(a) && this.isOnBorder(b)) continue; // skip edges running along the map border

      const near = getNear(a, b, Math.hypot(b[0] - a[0], b[1] - a[1]));
      this.subdivideEdge(a, b, settings.maxDepth, settings.baseAmplitude, seed, resultPts, settings, near);
    }

    return { points: resultPts, origIndices };
  }

  /** Recursively subdivide an edge, inserting displaced midpoints in rough zones */
  private subdivideEdge(
    a: Point,
    b: Point,
    depth: number,
    amplitude: number,
    seed: number,
    resultPts: Point[],
    settings: CoastlineSettings,
    burgs: Point[]
  ): void {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const len = Math.sqrt(dx * dx + dy * dy);
    if (depth === 0 || len < settings.minEdge || amplitude === 0) return; // no amplitude: the arc stays as it is

    const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const roughness = this.roughnessAt(seed, mx, my, settings);
    if (roughness < settings.smoothThreshold) return;

    const shift = (this.segmentNoise(seed, a, b, depth) - 0.5) * Math.sqrt(len) * amplitude * roughness;
    const displace = (by: number): Point => [mx + (-dy / len) * by, my + (dx / len) * by];
    const isClear = (by: number) => burgs.every(burg => !this.isSwept(burg, a, displace(by), b));
    const mid = displace(isClear(shift) ? shift : isClear(-shift) ? -shift : 0);

    const nextAmp = amplitude * settings.amplitudeDecay;
    this.subdivideEdge(a, mid, depth - 1, nextAmp, seed, resultPts, settings, burgs);
    resultPts.push(mid);
    this.subdivideEdge(mid, b, depth - 1, nextAmp, seed, resultPts, settings, burgs);
  }

  /** whether an edge bent through a point passes over a place on its way there, or ends too near to it */
  private isSwept([x, y]: Point, a: Point, mid: Point, b: Point): boolean {
    const isLeft = ([ax, ay]: Point, [bx, by]: Point) => (bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0;
    if (isLeft(a, mid) === isLeft(mid, b) && isLeft(mid, b) === isLeft(b, a)) return true;
    return Math.min(getDistance([x, y], a, mid).distance, getDistance([x, y], mid, b).distance) < SHORE_LEAST;
  }

  /** One displacement per segment, keyed by the segment's own ends */
  private segmentNoise(seed: number, [x0, y0]: Point, [x1, y1]: Point, depth: number): number {
    const quantize = (value: number) => Math.round(value * QUANTUM);
    return this.noise(seed, quantize(x0), quantize(y0), quantize(x1), quantize(y1), depth);
  }

  /** Smoothstep-interpolated value noise on a lattice of `scale` map units */
  private fieldAt(seed: number, x: number, y: number, scale: number): number {
    const [fx, fy] = [x / scale, y / scale];
    const [ix, iy] = [Math.floor(fx), Math.floor(fy)];
    const [tx, ty] = [fx - ix, fy - iy];
    const [sx, sy] = [tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)];

    const corner = (cx: number, cy: number) => this.noise(seed, cx, cy);
    const top = corner(ix, iy) * (1 - sx) + corner(ix + 1, iy) * sx;
    const bottom = corner(ix, iy + 1) * (1 - sx) + corner(ix + 1, iy + 1) * sx;
    return top * (1 - sy) + bottom * sy;
  }

  /** Deterministic value in [0, 1) for a tuple of integers (murmur3-style mixing) */
  private noise(seed: number, ...values: number[]): number {
    let h = seed | 0;
    for (const value of values) {
      h = Math.imul(h ^ (value | 0), 0x5bd1e995);
      h ^= h >>> 13;
    }
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  private isOnBorder([x, y]: Point): boolean {
    return x === 0 || x === options.map.graph.width || y === 0 || y === options.map.graph.height;
  }

  /**
   * Build a closed SVG path string applying the correct curve algorithm per span:
   * Smooth span: Q midpoint B-spline — identical to curveBasisClosed. Produces flowing arcs that hide Voronoi angularity.
   * Jagged span: centripetal Catmull-Rom (α=0.5) through every fractal sub-point. Rounds sharp kinks into gentle curves.
   */
  buildPath({ points, origIndices }: FractalizedShape, digits?: number): string {
    const k = 10 ** (digits ?? 0);
    const r = digits === undefined ? (v: number) => v : (v: number) => Math.round(v * k) / k;
    const N = points.length;
    const M = origIndices.length;
    if (N < 3 || M < 3) return "";

    const smooth: boolean[] = new Array(M);
    for (let i = 0; i < M; i++) {
      const a = origIndices[i];
      const b = origIndices[(i + 1) % M];
      smooth[i] = (b > a ? b - a : b + N - a) === 1;
    }

    // Start at the B-spline midpoint of the last→first span when that span is
    // smooth so the closed loop is fully seamless; otherwise start at vertex 0.
    const p0 = points[origIndices[0]];
    const pL = points[origIndices[M - 1]];
    let atMid = smooth[M - 1];
    const sx = atMid ? (pL[0] + p0[0]) / 2 : p0[0];
    const sy = atMid ? (pL[1] + p0[1]) / 2 : p0[1];
    const d: string[] = [`M${r(sx)},${r(sy)}`];

    for (let i = 0; i < M; i++) {
      const ci = origIndices[i];
      const ni = origIndices[(i + 1) % M];
      const [cpx, cpy] = points[ci];

      if (smooth[i]) {
        // Q midpoint B-spline ≡ curveBasisClosed.
        // When arriving from a jagged span the cursor is already at cpx,cpy
        // so just line to the midpoint instead of emitting a degenerate Q.
        const [npx, npy] = points[ni];
        const mx = (cpx + npx) / 2;
        const my = (cpy + npy) / 2;
        d.push(atMid ? `Q${r(cpx)},${r(cpy)} ${r(mx)},${r(my)}` : `L${r(mx)},${r(my)}`);
        atMid = true;
      } else {
        // Step from the B-spline midpoint to the original vertex when needed.
        if (atMid) d.push(`L${r(cpx)},${r(cpy)}`);

        // Centripetal Catmull-Rom through every fractal sub-segment.
        const end = ni > ci ? ni : ni + N;
        for (let j = ci; j < end; j++) {
          const a = points[j % N];
          const b = points[(j + 1) % N];
          const prev = points[(j - 1 + N) % N];
          const nnext = points[(j + 2) % N];
          // Catmull-Rom tangents → Hermite control points (tension ≈ 0.25 for less radical curvature).
          const cp1x = a[0] + (b[0] - prev[0]) / 8;
          const cp1y = a[1] + (b[1] - prev[1]) / 8;
          const cp2x = b[0] - (nnext[0] - a[0]) / 8;
          const cp2y = b[1] - (nnext[1] - a[1]) / 8;
          d.push(`C${r(cp1x)},${r(cp1y)} ${r(cp2x)},${r(cp2y)} ${r(b[0])},${r(b[1])}`);
        }
        atMid = false;
      }
    }

    return d.join("");
  }
}

export const Coastline = new CoastlineGenerator();
