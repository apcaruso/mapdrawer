import type { Layer } from "@/components/layers";
import { getMetersInMapUnit } from "@/utils/unitUtils";
import { getLandCover, getLandShapes } from "./draw-landmass";
import { type Countryside, WATER } from "./tiles/countryside";
import { seedOf } from "./tiles/place-noise";
import { getLevel } from "./tiles/tile-grid";
import { LOCAL_LEVEL } from "./tiles/tile-painter";
import type { Shape } from "./tiles/tile-worker";
import { type SurfaceParams, Tiles } from "./tiles/tiles";
import { ViewportLayers, type ViewportRenderContext } from "./viewport/viewport-renderer";

const SURFACE = "countryside";
const TREES = ["acacia", "palm", "deciduous", "conifer"];
const DENSEST = 150; // icons a biome covered with woods has, see its iconsDensity
const TREE_LINE = 65; // height from which woods grow thin
const PEOPLE = 120; // of a burg on a hectare

const view = ViewportLayers.register({ id: SURFACE, render: showCountryside });
let due: Layer | null = null; // to be drawn once the view is close enough: the cells are not read for nothing

/**
 * What the land between the burgs looks like from close by: only as tiles, and only the ones deep in the map, which
 * find it for themselves (see tiles/countryside). The layer tells them what the cells are like
 */
export function drawCountryside(layer: Layer): void {
  due = layer;
  view.render();
}

export function removeCountryside(): void {
  due = null;
  Tiles.hide(SURFACE);
}

function showCountryside({ bounds, root }: ViewportRenderContext): void {
  const isClose = getLevel(bounds.scale, window.devicePixelRatio || 1) >= LOCAL_LEVEL - 1;
  if (!due || !isClose || root !== document) return;
  const group = due.getEl();
  due = null;
  TIME && console.time("drawCountryside");
  Tiles.show(SURFACE, "countryside", () => describeCountryside(group));
  TIME && console.timeEnd("drawCountryside");
}

function describeCountryside(group: Element): SurfaceParams {
  const { woods, fields, lanes, roofs, shade } = styles.countryside.options;
  const shapes: [string, Shape][] = [["country", readCountryside()], ...getLandShapes()];
  return {
    group,
    shapes,
    ops: [{ country: "country", woods, fields, lanes, roofs, shade }, { mask: getLandCover("#000") }],
    masked: true,
    from: LOCAL_LEVEL
  };
}

/** how much of a biome is covered by trees, from 0 to 1 */
function getWoods({ icons, iconsDensity }: { icons: string[]; iconsDensity: number }): number {
  const trees = icons.filter(icon => TREES.includes(icon)).length / (icons.length || 1);
  return trees * Math.min(iconsDensity / DENSEST, 1);
}

function readCountryside(): Countryside {
  const { cells, burgs, biomes } = pack;
  const { width, height } = options.map.graph;
  const woodsOf = biomes.map(biome => (biome ? getWoods(biome) : 0));

  let [people, lived] = [0, 0];
  for (const cellId of cells.i) {
    if (!cells.pop[cellId]) continue;
    people += cells.pop[cellId] / cells.area[cellId];
    lived++;
  }
  const usual = lived ? people / lived : 1;

  const list: number[] = [];
  for (const cellId of cells.i) {
    const [x, y] = cells.p[cellId];
    const elevation = cells.h[cellId];
    if (elevation < 20) {
      list.push(x, y, 0, 0, WATER);
      continue;
    }
    const density = cells.pop[cellId] / cells.area[cellId];
    const fields = (density / (density + usual)) * (elevation > TREE_LINE ? 0.3 : 1);
    const woods = woodsOf[cells.biome[cellId]] * (1 - 0.5 * fields);
    list.push(x, y, woods * Math.min(1, (100 - elevation) / (100 - TREE_LINE)), fields, (elevation - 20) / 80);
  }

  const meter = 1 / getMetersInMapUnit();
  const { population } = options.map.units;
  const towns: number[] = [];
  for (const burg of burgs) {
    if (!burg.i || burg.removed) continue;
    const people = (burg.population ?? 0) * population.scale * population.urbanization.rate;
    towns.push(burg.x, burg.y, Math.sqrt(((people / PEOPLE) * 10000) / Math.PI) * meter);
  }
  return {
    cells: Float64Array.from(list),
    towns: Float64Array.from(towns),
    spacing: Math.sqrt((width * height) / grid.points.length),
    meter,
    seed: Array.from(String(options.map.seed)).reduce((seed, letter) => seedOf(seed, letter.charCodeAt(0), 0), 1)
  };
}
