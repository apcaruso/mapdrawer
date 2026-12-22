import type { Layer } from "@/components/layers";
import { viewport } from "@/components/viewport";
import type { Burg } from "@/generators/burgs-generator";
import { getCityPeople, getCityReach, getCitySize } from "@/generators/city-generator";
import { getMetersInMapUnit } from "@/utils/unitUtils";
import { createSiteReader, getCityBox } from "./city-sites";
import { getLandCover, getLandShapes } from "./draw-landmass";
import { getRiverShape, getRiverShapes, type RiverShape } from "./draw-rivers";
import { type City, getPlanShare } from "./tiles/city-painter";
import { intersects } from "./tiles/path-geometry";
import { getDensity, getLevel } from "./tiles/tile-grid";
import { LOCAL_LEVEL } from "./tiles/tile-painter";
import type { Shape } from "./tiles/tile-worker";
import { type SurfaceParams, Tiles } from "./tiles/tiles";
import { ViewportLayers, type ViewportRenderContext } from "./viewport/viewport-renderer";

const SURFACE = "cities";
const KEPT = 60; // cities the tiles are told of at once, the last ones seen
const SLICE = 8; // ms the cities are read for before the page has its turn again
const LATEST = 100; // ms it may keep them waiting

const view = ViewportLayers.register({ id: SURFACE, render: showCities });
let layer: Layer | null = null; // on, and to be shown once the view is close enough
let isDue = false; // the map has changed: the cities are read again
let wanted: Burg[] = []; // the ones in view
let isReading = false;
let readSite: ReturnType<typeof createSiteReader> | null = null;
const read = new Map<number, { city: City; rivers: RiverShape[] }>(); // the ones seen so far, the last one last

/** Cities by their plans, up close: a plan is made of the map around a burg, and only for the burgs in view */
export function drawCities(drawn: Layer): void {
  [layer, isDue] = [drawn, true];
  view.render();
}

export function removeCities(): void {
  [layer, readSite, wanted] = [null, null, []];
  read.clear();
  showPlans(false);
  Tiles.hide(SURFACE);
}

/** the city of a burg as its plan is shown, once it is */
export const getShownCity = (burgId: number): City | undefined => (layer ? read.get(burgId)?.city : undefined);

/** the burg whose houses stand at a point of the map, once they are to be seen */
export function findCityAt(x: number, y: number): number | undefined {
  const level = getLevel(viewport.scale, window.devicePixelRatio || 1);
  if (!layer || level < LOCAL_LEVEL) return undefined;
  const getRadius = (burg: Burg) => getCitySize(getCityPeople(burg), burg.sketch) / getMetersInMapUnit();
  return wanted.find(burg => isRead(burg) && Math.hypot(burg.x - x, burg.y - y) < getRadius(burg))?.i;
}

/** A city whose drawing has changed. The land around it is read again only when more of it is needed */
export function redrawCity(burg: Burg): void {
  const known = read.get(burg.i);
  if (!layer || !known) return;
  const reach = getCityReach(getCityPeople(burg), burg.sketch) / getMetersInMapUnit();
  if (Math.abs(reach - known.city.reach) > 1e-6) read.delete(burg.i);
  else {
    const site = { ...known.city.site, sketch: burg.sketch, hasWalls: Boolean(burg.walls) };
    read.set(burg.i, describeCity(burg, { site, rivers: known.rivers }));
  }
  if (!readCities(layer.getEl())) readOn();
}

const showPlans = (isShown: boolean): void => {
  document.getElementById("icons")?.toggleAttribute("data-planned", isShown); // their icons make room, see index.css
};

/** whether a city is large enough to be seen a level deeper than the view is */
function isLarge(burg: Burg, level: number): boolean {
  const radius = getCitySize(getCityPeople(burg), burg.sketch) / getMetersInMapUnit();
  return getPlanShare(radius * getDensity(level + 1)) > 0;
}

const isRead = ({ i }: Burg): boolean => read.has(i);

function showCities({ bounds, root }: ViewportRenderContext): void {
  const level = getLevel(bounds.scale, window.devicePixelRatio || 1);
  if (!layer || root !== document || level < LOCAL_LEVEL) return;
  wanted = pack.burgs.filter(
    burg => burg.i && !burg.removed && isLarge(burg, level) && intersects(getCityBox(burg), bounds)
  );
  if (isDue || !wanted.every(isRead)) readOn();
}

/** The cities are read a few at a time: meanwhile the map goes on moving */
function readOn(): void {
  if (isReading) return;
  isReading = true;
  const go = () => {
    isReading = false;
    if (layer && !readCities(layer.getEl())) readOn();
  };
  if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: LATEST });
  else setTimeout(go);
}

/** False when there is more to read */
function readCities(group: Element): boolean {
  if (isDue) {
    [isDue, readSite] = [false, null];
    read.clear();
    // a burg that is new, moved or gone has the water around it led elsewhere
    for (const shape of [...getLandShapes(), ...getRiverShapes()]) Tiles.setShape(...shape);
    return false;
  }
  if (!readSite) {
    readSite = createSiteReader();
    return false;
  }
  const end = performance.now() + SLICE;
  for (const burg of wanted.filter(burg => !isRead(burg))) {
    if (performance.now() > end) return false;
    read.set(burg.i, describeCity(burg, readSite(burg)));
  }
  for (const { i } of wanted) {
    const city = read.get(i)!;
    read.delete(i);
    read.set(i, city);
  }
  for (const id of [...read.keys()].slice(0, Math.max(read.size - KEPT, 0))) read.delete(id);
  showPlans(Tiles.show(SURFACE, "cities", () => describeCities(group)));
  return true;
}

function describeCity(burg: Burg, { site, rivers }: ReturnType<NonNullable<typeof readSite>>) {
  const { x0, x1 } = getCityBox(burg);
  const [reach, meter] = [(x1 - x0) / 2, 1 / getMetersInMapUnit()];
  const key = JSON.stringify([burg.x, burg.y, meter, site]);
  return { city: { x: burg.x, y: burg.y, reach, meter, site, key }, rivers };
}

function describeCities(group: Element): SurfaceParams {
  const look = styles.cities.options;
  // in an order of their own: the ones shown already stay as they are when more come
  const cities = [...read].sort(([a], [b]) => a - b).map(([id, { city }]): [string, City] => [`city:${id}`, city]);
  const passing = new Map(Array.from(read.values(), ({ rivers }) => rivers.map(getRiverShape)).flat());
  const rivers = [...passing].sort(([a], [b]) => (a < b ? -1 : 1));
  return {
    group,
    shapes: [...cities, ...rivers, ...getLandShapes()] as [string, Shape][],
    ops: [
      ...cities.map(([city]) => ({ city, part: "ground" as const, ...look })),
      ...rivers.map(([shape]) => ({ shape, fill: "#000", cut: true, rule: "nonzero" as const })),
      { mask: getLandCover("#000"), name: "land" },
      ...cities.map(([city]) => ({ city, part: "water" as const, ...look }))
    ],
    masked: true,
    from: LOCAL_LEVEL
  };
}
