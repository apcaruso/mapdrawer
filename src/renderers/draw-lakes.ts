import { type Layer, Layers } from "@/components/layers";
import type { Feature } from "@/generators/features-generator";
import { getFeatureShapes, getLandShapes, getWaterCover } from "./draw-landmass";
import { getLakeRipples } from "./lake-ripples";
import { getShadow } from "./tiles/filter-style";
import { getLineStyle } from "./tiles/line-style";
import { getPath } from "./tiles/natural-shape";
import { type Box, getBox } from "./tiles/path-geometry";
import { isWithin } from "./tiles/tile-grid";
import type { PaintOp } from "./tiles/tile-painter";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

const surfaceIds = new WeakMap<Element, string>(); // by group, not by its name: the lakes editor renames groups
let named = 0;
function getSurfaceId(group: Element): string {
  if (!surfaceIds.has(group)) surfaceIds.set(group, `lakes-${++named}`);
  return surfaceIds.get(group)!;
}
const getGroups = (layer: Layer): SVGGElement[] => Array.from(layer.getEl().querySelectorAll(":scope > g"));

export function drawLakes(layer: Layer): void {
  const groups = Array.from(layer.getEl().children);
  const groupIds = new Set(groups.map(group => group.id));
  const existing = new Map(
    Array.from(layer.getEl().querySelectorAll("use[data-f]"), use => [use.getAttribute("data-f"), use])
  );
  const uses: Record<string, Element[]> = {};

  for (const feature of pack.features) {
    if (feature?.type !== "lake") continue;
    const group = groupIds.has(feature.group) ? feature.group : "freshwater"; // the group may have been removed

    const use = existing.get(String(feature.i)) ?? document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `#feature_${feature.i}`);
    use.setAttribute("data-f", String(feature.i));
    if (!uses[group]) uses[group] = [];
    uses[group].push(use);
  }

  for (const group of groups) {
    const tiles = group.querySelector(":scope > .tiles"); // the tiles of the group stay, over its shapes
    group.replaceChildren(...(uses[group.id] || []), ...(tiles ? [tiles] : []));
  }
  drawLakeEmbellishments(layer);
}

/** the lakes stay in their groups when the layer is turned off: only their tiles go */
export function removeLakeTiles(layer: Layer): void {
  for (const group of getGroups(layer)) Tiles.hide(getSurfaceId(group));
}

/** Show the lakes of each group as tiles where they can be. The mask of the layer comes off it with the last group */
function tile(layer: Layer): void {
  if (!Layers.isOn("lakes")) return;
  for (const group of getGroups(layer)) Tiles.show(getSurfaceId(group), "lakes", () => describeLakes(group));
}

/**
 * the lakes of a group, filled, rippled and outlined, over the shadow of its filter and cut by the water mask of the
 * layer: the tiles carry both
 */
function describeLakes(group: Element): SurfaceParams | null {
  const lakes = Array.from(
    group.querySelectorAll(":scope > use[data-f]"),
    use => pack.features[Number(use.getAttribute("data-f"))]
  );
  const style = getComputedStyle(group);
  const line = getLineStyle(group);
  const shadow = getShadow(group);
  const isPlain = line !== undefined && shadow !== undefined && !style.fill.includes("url(");
  if (!lakes.length || lakes.some(lake => !lake) || !isPlain) return null;

  const shapes = getFeatureShapes(lakes);
  const ripples = describeRipples(group);
  const ops: PaintOp[] = [...ripples.ops];
  const under = ops.length > 0;
  const fill = {
    fill: style.fill,
    alpha: Number(style.fillOpacity),
    rule: "nonzero" as const,
    ...(under && { under })
  };
  for (const [shape] of shapes) {
    if (style.fill !== "none") ops.push({ shape, ...fill });
    if (line) ops.push({ shape, ...line });
  }
  if (!ops.length) return null;
  if (shadow) ops.push({ shadow });
  ops.push({ mask: getWaterCover("#000") });
  const all = [...ripples.shapes, ...shapes, ...getLandShapes()];
  return { group, shapes: all, ops, masked: true, filtered: Boolean(shadow), hit: "fill" };
}

const rippled = new WeakMap<Element, { lake: number; gap: number }>(); // what the drawn ripples are for

/**
 * The ripples of a group, cut the way the mask of each path cuts: its shore, the islands in the lake and a gap along
 * both. What is cut goes with the paint before it: the lakes are filled under it, and one on an island in another
 * lake, always the smaller of the two, is rippled after that one
 */
function describeRipples(group: Element): { shapes: [string, string][]; ops: PaintOp[] } {
  const paths = Array.from(group.querySelectorAll(":scope > path")).filter(path => rippled.has(path));
  if (!paths.length) return { shapes: [], ops: [] };
  const getShape = (feature: Feature) => {
    const [shape, d] = getFeatureShapes([feature])[0];
    return { shape, box: getBox(getPath(d)!) ?? { x0: 0, y0: 0, x1: 0, y1: 0 } };
  };
  const getArea = ({ x0, y0, x1, y1 }: Box) => (x1 - x0) * (y1 - y0);
  const islands = getLakeIslands().map(getShape);
  const lakes = paths.map(path => ({
    path,
    ...rippled.get(path)!,
    ...getShape(pack.features[rippled.get(path)!.lake])
  }));

  const shapes: [string, string][] = [];
  const ops: PaintOp[] = [];
  for (const { path, lake, gap, shape, box } of lakes.sort((a, b) => getArea(b.box) - getArea(a.box))) {
    const line = getLineStyle(path);
    if (!line) continue;
    const id = `ripples:${lake}`;
    const edge = { stroke: "#000", width: gap * 2, join: "round", cut: true } as const;
    shapes.push([id, path.getAttribute("d")!]);
    ops.push({ ...line, shape: id, alpha: Number(getComputedStyle(path).opacity) }, { shape, ...edge });
    for (const island of islands) {
      if (!isWithin(island.box, box)) continue;
      ops.push({ shape: island.shape, fill: "#000", rule: "nonzero", cut: true }, { shape: island.shape, ...edge });
    }
  }
  return { shapes, ops };
}

const getLakeIslands = (): Feature[] =>
  pack.features.filter(feature => feature?.land && feature.subtype === "lake_island");

/** the ripple masks in deftemp live as long as the ripple paths in the lake groups */
export function removeLakeEmbellishments(): void {
  for (const node of document.querySelectorAll("[data-lake-embellishment]")) node.remove();
}

/** what follows the group a lake is in: its ripples, and the tiles that show it */
export function drawLakeEmbellishments(layer: Layer): void {
  removeLakeEmbellishments();
  drawRipples(layer);
  tile(layer);
}

function drawRipples(layer: Layer): void {
  const defs = document.getElementById("deftemp");
  if (!defs) return;
  const islands = getLakeIslands()
    .map(feature => `<use href="#feature_${feature.i}" fill="black" stroke="black"></use>`)
    .join("");

  for (const use of layer.getEl().querySelectorAll(":scope > g > use[data-f]")) {
    const style = styles.lakes.groups[use.parentElement!.id]?.options;
    if (!style || style.embellishment === "none") continue;
    const feature = pack.features[Number(use.getAttribute("data-f"))];
    const points = feature.vertices.map(vertex => pack.vertices.p[vertex]);
    const { path, x, y, width, height, gap } = getLakeRipples(
      points,
      grid.spacing,
      style,
      `${options.map.seed}:lake:${feature.i}`
    );
    if (!path) continue;
    const id = `lake-ripples-${feature.i}`;
    defs.insertAdjacentHTML(
      "beforeend",
      /* html */ `<mask id="${id}" data-lake-embellishment="" maskUnits="userSpaceOnUse"
      x="${x}" y="${y}" width="${width}" height="${height}">
      <use href="#feature_${feature.i}" fill="white" stroke="black" stroke-width="${gap * 2}" stroke-linejoin="round"></use>
      <g stroke-width="${gap * 2}" stroke-linejoin="round">${islands}</g>
    </mask>`
    );
    const stroke = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const attrs = {
      "data-lake-embellishment": "",
      d: path,
      fill: "none",
      stroke: style.color,
      "stroke-width": String(style.width),
      "stroke-dasharray": "none",
      "stroke-linecap": "round",
      opacity: String(style.opacity),
      mask: `url(#${id})`,
      "pointer-events": "none"
    };
    for (const [name, value] of Object.entries(attrs)) stroke.setAttribute(name, value);
    rippled.set(stroke, { lake: feature.i, gap });
    use.after(stroke);
  }
}
