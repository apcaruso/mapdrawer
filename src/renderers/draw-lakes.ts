import { type Layer, Layers } from "@/components/layers";
import { getFeatureShape, getLandShapes, getWaterCover } from "./draw-landmass";
import { getLakeRipples } from "./lake-ripples";
import { getShadow } from "./tiles/filter-style";
import { getLineStyle } from "./tiles/line-style";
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
 * the lakes of a group, filled and outlined, over the shadow of its filter and cut by the water mask of the layer:
 * the tiles carry both. Ripples are left to the shapes
 */
function describeLakes(group: Element): SurfaceParams | null {
  const lakes = Array.from(
    group.querySelectorAll(":scope > use[data-f]"),
    use => pack.features[Number(use.getAttribute("data-f"))]
  );
  const style = getComputedStyle(group);
  const line = getLineStyle(group);
  const shadow = getShadow(group);
  const isRippled = (styles.lakes.groups[group.id]?.options.embellishment ?? "none") !== "none";
  const isPlain = line !== undefined && shadow !== undefined && !style.fill.includes("url(") && !isRippled;
  if (!lakes.length || lakes.some(lake => !lake) || !isPlain) return null;

  const shapes = lakes.map(getFeatureShape);
  const ops: PaintOp[] = [];
  for (const [shape] of shapes) {
    if (style.fill !== "none") ops.push({ shape, fill: style.fill, alpha: Number(style.fillOpacity), rule: "nonzero" });
    if (line) ops.push({ shape, ...line });
  }
  if (!ops.length) return null;
  if (shadow) ops.push({ shadow });
  ops.push({ mask: getWaterCover("#000") });
  return { group, shapes: [...shapes, ...getLandShapes()], ops, masked: true, filtered: Boolean(shadow), hit: "fill" };
}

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
  const islands = pack.features
    .filter(feature => feature?.land && feature.subtype === "lake_island")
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
    use.after(stroke);
  }
}
