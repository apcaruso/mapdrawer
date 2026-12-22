// Where a city lies, read from the map as it is seen up close: the bent coast, the rivers as wide as they are, the roads
import type { Burg } from "@/generators/burgs-generator";
import { type CitySite, getCityPeople, getCityReach, type Shore } from "@/generators/city-generator";
import { Coastline } from "@/generators/coastline-generator";
import type { Feature } from "@/generators/features-generator";
import type { Point } from "@/utils/convexUtils";
import { seedOf } from "@/utils/noiseUtils";
import { getMetersInMapUnit } from "@/utils/unitUtils";
import { getRiversIn, type RiverShape } from "./draw-rivers";
import { getCurve, type Pen, traceArea, traceLine } from "./tiles/local-path";
import { getCoastWalk, getCourseTrack, traceRiver } from "./tiles/natural-shape";
import { type Box, getRings, getTrack, intersects, PIECE, pad, type Track } from "./tiles/path-geometry";
import { FARTHEST } from "./tiles/waterfront";
import { getPorts } from "./waterfronts";

const DENSITY = 1024; // pixels to a map unit the coast and the rivers are read at: bends smaller than a street are left out
const CURVE_STEPS = 6; // straight pieces a curve is read in

/** a pen that writes down what it draws, in units of its own around a middle */
class Notes implements Pen {
  rings: Point[][] = [];
  constructor(
    private readonly middle: number,
    private readonly unit: number
  ) {}

  private add(x: number, y: number): void {
    this.rings[this.rings.length - 1].push([(x - this.middle) * this.unit, (y - this.middle) * this.unit]);
  }

  moveTo(x: number, y: number): void {
    this.rings.push([]);
    this.add(x, y);
  }

  lineTo(x: number, y: number): void {
    this.add(x, y);
  }

  bezierCurveTo(bx: number, by: number, cx: number, cy: number, dx: number, dy: number): void {
    const ring = this.rings[this.rings.length - 1];
    const [ax, ay] = ring[ring.length - 1].map(value => value / this.unit + this.middle);
    for (let i = 1; i <= CURVE_STEPS; i++) {
      const [t, s] = [i / CURVE_STEPS, 1 - i / CURVE_STEPS];
      const [a, b, c, d] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
      this.add(a * ax + b * bx + c * cx + d * dx, a * ay + b * by + c * cy + d * dy);
    }
  }

  closePath(): void {}
}

interface Outline {
  box: Box;
  d: string;
  track?: Track; // made when a city first needs it
}

const outlines = new Map<string, Outline[]>(); // of the paths the last cities were read from
const KNOWN_PATHS = 2000;

function getOutlines(path: string): Outline[] {
  const known = outlines.get(path) ?? (getRings(path) ?? []).map(({ d, box }) => ({ d, box }));
  outlines.delete(path);
  outlines.set(path, known); // the last one asked for comes last
  if (outlines.size > KNOWN_PATHS) outlines.delete(outlines.keys().next().value!);
  return known;
}

function getTracks(outlines: Outline[]): Track[] {
  for (const outline of outlines) outline.track ??= getTrack(outline.d);
  return outlines.flatMap(({ track }) => track ?? []);
}

/** the box around a burg that its city reads */
export function getCityBox(burg: Burg): Box {
  const reach = getCityReach(getCityPeople(burg), burg.sketch) / getMetersInMapUnit();
  return { x0: burg.x - reach, y0: burg.y - reach, x1: burg.x + reach, y1: burg.y + reach };
}

/** Reads the land around burgs as the map is now, and the rivers that pass them */
export function createSiteReader(): (burg: Burg) => { site: CitySite; rivers: RiverShape[] } {
  const ports = getPorts();
  const getRank = ({ type, group }: Feature) => (type === "lake" ? 1 : group === "lake_island" ? 2 : 0);
  const coasts = pack.features
    .filter(feature => feature && feature.type !== "ocean")
    .sort((a, b) => getRank(a) - getRank(b)) // what lies in what comes after it
    .map(feature => ({
      isWater: feature.type === "lake",
      isNatural: Coastline.isNatural(feature),
      outlines: getOutlines(Coastline.getFeaturePath(feature)),
      ports: ports.get(feature.i)
    }));

  return burg => {
    const meters = getMetersInMapUnit();
    const box = getCityBox(burg);
    const { width, height } = options.map.graph;
    const frame = { x: box.x0, y: box.y0, density: DENSITY, map: { width, height } };
    const middle = ((box.x1 - box.x0) / 2) * DENSITY;

    const shores: Shore[] = [];
    for (const { isWater, isNatural, outlines, ports } of coasts) {
      const walk = isNatural ? getCoastWalk(frame, ports) : undefined;
      const notes = new Notes(middle, meters / DENSITY);
      const near = outlines.filter(outline => intersects(outline.box, pad(box, walk?.reach ?? 0)));
      for (const track of getTracks(near)) {
        // one that goes around the city, and does not pass by, tells nothing
        if (traceLine(track, box, frame, new Notes(0, 1), walk)) traceArea(track, box, frame, notes, walk);
      }
      if (notes.rings.length) shores.push({ rings: notes.rings, isWater });
    }
    const rivers = getRiversIn(pad(box, FARTHEST));
    for (const { course, pulls } of rivers) {
      const [track, notes] = [getCourseTrack(course), new Notes(middle, meters / DENSITY)];
      if (track && traceRiver(course, track, box, frame, notes, pulls)) {
        shores.push({ rings: notes.rings, isWater: true, isRiver: true });
      }
    }
    // land that goes on past the box has no outline in it
    if (shores[0]?.isWater) shores.unshift({ rings: [getRing(box, burg, meters)] });

    const site = {
      seed: seedOf(burg.i, hash(burg.MFCG ?? String(options.map.seed)), 5),
      people: Math.round(getCityPeople(burg)),
      hasPort: Boolean(burg.port),
      hasCitadel: Boolean(burg.citadel),
      hasPlaza: Boolean(burg.plaza),
      hasShanty: Boolean(burg.shanty),
      hasTemple: Boolean(burg.temple),
      hasWalls: Boolean(burg.walls),
      roads: readRoads(burg, box, meters),
      shores,
      sketch: burg.sketch
    };
    return { site, rivers };
  };
}

const hash = (text: string): number =>
  Array.from(text).reduce((seed, letter) => seedOf(seed, letter.charCodeAt(0), 0), 1);

const getRing = ({ x0, y0, x1, y1 }: Box, { x, y }: Burg, meters: number): Point[] => [
  [(x0 - x) * meters, (y0 - y) * meters],
  [(x1 - x) * meters, (y0 - y) * meters],
  [(x1 - x) * meters, (y1 - y) * meters],
  [(x0 - x) * meters, (y1 - y) * meters]
];

/** the roads and trails that pass the burg, each way out a line of its own */
function readRoads(burg: Burg, box: Box, meters: number): Point[][] {
  const ids = new Set(Object.values(pack.cells.routes[burg.cell] ?? {}));
  const routes = pack.routes.filter(({ i, group }) => ids.has(i) && group !== "searoutes");
  routes.sort((a, b) => Number(b.group === "roads") - Number(a.group === "roads"));
  return routes.flatMap(route => {
    const points: Point[] = [];
    for (const { pieces } of getTracks(getOutlines(Routes.getPath(route)))) {
      for (let at = 0; at < pieces.length; at += PIECE) addPiece(points, pieces, at);
    }
    let nearest = 0;
    const getFar = ([x, y]: Point) => Math.hypot(x - burg.x, y - burg.y);
    for (const [index, point] of points.entries()) if (getFar(point) < getFar(points[nearest])) nearest = index;
    return [points.slice(nearest), points.slice(0, nearest + 1).reverse()].flatMap(way => {
      const around = pad(box, 0.1);
      const end = way.findIndex(([x, y]) => x < around.x0 || x > around.x1 || y < around.y0 || y > around.y1);
      const line = (end < 0 ? way : way.slice(0, end + 1)).map(
        ([x, y]): Point => [(x - burg.x) * meters, (y - burg.y) * meters]
      );
      return line.length > 1 ? [line] : [];
    });
  });
}

function addPiece(points: Point[], pieces: Float64Array, at: number): void {
  const [ax, ay, bx, by, cx, cy, dx, dy] = getCurve(pieces, at);
  if (!points.length) points.push([ax, ay]);
  if (Number.isNaN(bx)) {
    points.push([dx, dy]);
    return;
  }
  const steps = 24;
  for (let i = 1; i <= steps; i++) {
    const [t, s] = [i / steps, 1 - i / steps];
    const [a, b, c, d] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
    points.push([a * ax + b * bx + c * cx + d * dx, a * ay + b * by + c * cy + d * dy]);
  }
}
