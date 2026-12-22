import { type Layer, Layers } from "@/components/layers";
import { getCityPeople, getCitySize } from "@/generators/city-generator";
import { seedOfText } from "@/utils/noiseUtils";
import { getMetersInMapUnit } from "@/utils/unitUtils";
import { isReliefShaded } from "./draw-relief";
import { type Countryside, WATER } from "./tiles/countryside";
import { getLevel } from "./tiles/tile-grid";
import { LOCAL_LEVEL } from "./tiles/tile-painter";
import type { Shape } from "./tiles/tile-worker";
import { type SurfaceParams, Tiles } from "./tiles/tiles";
import { ViewportLayers, type ViewportRenderContext } from "./viewport/viewport-renderer";

const SURFACE = "countryside";
const TREES = ["acacia", "palm", "deciduous", "conifer"];
const DENSEST = 150; // icons a biome covered with woods has, see its iconsDensity
const AREAS = ["states", "provinces", "cultures", "religions"] as const;
const UNDER_AREAS = 0.45; // opacity where the map shows areas: they are told by their colors
const TREE_LINE = 65; // height from which woods grow thin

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
  const { woods, fields, lanes, roofs } = styles.countryside.options;
  const shade = isReliefShaded() ? 0 : styles.countryside.options.shade; // one light on the hills is enough
  const shapes: [string, Shape][] = [["country", readCountryside()]];
  const ops = [{ country: "country", woods, fields, lanes, roofs, shade }];
  const getOpacity = () => (AREAS.some(id => Layers.isOn(id)) ? UNDER_AREAS : 1);
  return { group, shapes, ops, from: LOCAL_LEVEL, getOpacity };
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
  const towns: number[] = [];
  for (const burg of burgs) {
    if (!burg.i || burg.removed) continue;
    towns.push(burg.x, burg.y, getCitySize(getCityPeople(burg), burg.sketch) * meter);
  }
  return {
    cells: Float64Array.from(list),
    towns: Float64Array.from(towns),
    spacing: Math.sqrt((width * height) / grid.points.length),
    meter,
    seed: seedOfText(String(options.map.seed))
  };
}
