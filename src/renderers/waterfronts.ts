// Which burgs the coasts and the rivers are led to up close, see tiles/waterfront
import type { Burg } from "@/generators/burgs-generator";
import { getCityPeople, getCityRadius } from "@/generators/city-generator";
import { getMetersInMapUnit } from "@/utils/unitUtils";
import { getCourseTrack, getRiverPull } from "./tiles/natural-shape";
import type { Track } from "./tiles/path-geometry";
import type { Port, RiverPull } from "./tiles/waterfront";

const HARBOR = 0.4; // of the radius of a city from its middle to its harbour
const QUAY = 0.3; // and to its river

const getPort = (burg: Burg, share: number): Port => {
  const radius = (burg.sketch?.radius ?? getCityRadius(getCityPeople(burg))) / getMetersInMapUnit();
  return { x: burg.x, y: burg.y, gap: radius * share, radius };
};

const getBurgs = (): Burg[] => (pack.burgs ?? []).filter(burg => burg?.i && !burg.removed);

/** the ports on the outline of each feature: of the lake they are at, or of the land they stand on */
export function getPorts(): Map<number, Port[]> {
  const ports = new Map<number, Port[]>();
  for (const burg of getBurgs()) {
    const haven = burg.port && pack.cells.haven?.[burg.cell];
    if (!haven) continue; // one on a river has the river led to it
    const water = pack.cells.f[haven];
    const feature = pack.features[water].type === "lake" ? water : pack.cells.f[burg.cell];
    ports.set(feature, [...(ports.get(feature) ?? []), getPort(burg, HARBOR)]);
  }
  return ports;
}

interface River {
  id: string;
  course: Float64Array;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const tracks = new WeakMap<Float64Array, { track: Track | undefined; pulls: Map<string, RiverPull | null> }>();

function findPull({ course }: River, port: Port): RiverPull | null {
  const known = tracks.get(course) ?? { track: getCourseTrack(course), pulls: new Map() };
  tracks.set(course, known);
  const key = Object.values(port).join();
  const pull = known.pulls.get(key) ?? (known.track ? getRiverPull(course, known.track, port) : null);
  known.pulls.set(key, pull);
  return pull;
}

/** what leads each river to the burgs built by it. The ones that join there are led along */
export function getRiverPulls(rivers: Iterable<River>): (river: River) => RiverPull[] {
  const known = new Map(Array.from(rivers, river => [river.id, river]));
  const pulls = getBurgs().flatMap(burg => {
    const river = known.get(`river${pack.cells.r?.[burg.cell]}`);
    return (river && findPull(river, getPort(burg, QUAY))) ?? [];
  });
  return ({ x0, y0, x1, y1 }) =>
    pulls.filter(({ x, y, reach }) => x + reach > x0 && x - reach < x1 && y + reach > y0 && y - reach < y1);
}
