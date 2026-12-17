import { type LayerId, Layers } from "@/components/layers";
import type { getIsolines } from "@/utils";
import { getLandCover, getLandShapes } from "./draw-landmass";
import { getFilter } from "./tiles/filter-style";
import { getLineStyle } from "./tiles/line-style";
import type { PaintOp } from "./tiles/tile-painter";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

type Isolines = ReturnType<typeof getIsolines>;

// the groups that hold areas, and the layer of each
const LAYERS: Record<string, LayerId> = {
  statesBody: "states",
  provincesBody: "provinces",
  cults: "cultures",
  relig: "religions",
  biomes: "biomes"
};
const LAND_MASK = "url(#land)";

/** One fill path per isoline, plus a stroked path where the area borders water, over the shores of all areas */
export function buildFillPaths(name: string, isolines: Isolines, getColor: (index: number) => string): string {
  const areas = Object.entries(isolines).map(([index, isoline]) => ({ index, color: getColor(+index), ...isoline }));
  const shores = areas.map(({ index, color, shore }) =>
    shore ? /* html */ `<path d="${shore}" fill="${color}" id="${name}-shore${index}" />` : ""
  );
  const fills = areas.map(({ index, color, fill, waterGap }) => {
    let paths = "";
    if (fill) paths += /* html */ `<path d="${fill}" fill="${color}" id="${name}${index}" />`;
    if (waterGap)
      paths += /* html */ `<path d="${waterGap}" fill="none" stroke="${color}" stroke-width="3" id="${name}-gap${index}" />`;
    return paths;
  });
  return shores.join("") + fills.join("");
}

/**
 * Draw areas built by buildFillPaths in their group, as tiles where they can be. The paths then stay in it, unseen:
 * editors read and outline them, and the halos of the states are clipped by them
 */
export function drawFillPaths(group: Element, paths: string): void {
  for (const drawn of group.querySelectorAll(":scope > path")) drawn.remove(); // the tiles of the group stay
  group.insertAdjacentHTML("afterbegin", paths);
  tile(group);
}

/** Recolor in place an area drawn by buildFillPaths */
export function recolorFillPaths(container: Element | null, name: string, index: number, color: string): void {
  container?.querySelector(`#${name}${index}`)?.setAttribute("fill", color);
  container?.querySelector(`#${name}-shore${index}`)?.setAttribute("fill", color);
  container?.querySelector(`#${name}-gap${index}`)?.setAttribute("stroke", color);
  if (container) retile(container);
}

/** Remove an area drawn by buildFillPaths */
export function removeFillPaths(container: Element | null, name: string, index: number): void {
  for (const id of [`${name}${index}`, `${name}-shore${index}`, `${name}-gap${index}`]) {
    container?.querySelector(`#${id}`)?.remove();
  }
  if (container) retile(container);
}

const changed = new Set<Element>(); // groups changed in place: their tiles follow once all of it is done

function retile(group: Element): void {
  if (!changed.size) {
    queueMicrotask(() => {
      for (const group of changed) tile(group);
      changed.clear();
    });
  }
  changed.add(group);
}

function tile(group: Element): void {
  const layer = LAYERS[group.id];
  if (layer && Layers.isOn(layer)) Tiles.show(group.id, layer, () => describeFills(group));
}

/** the style sheet gives the land mask to all of the groups but the biomes, which have theirs as a style */
const getMask = (group: Element): string | null => (group.id === "biomes" ? group.getAttribute("mask") : LAND_MASK);

// a filter that reads the alpha of the areas finds the seams between them, smoothed as the tiles paint them
const findsSeams = (filter: Element | null | undefined): boolean =>
  filter === undefined || Boolean(filter?.querySelector("[in=SourceAlpha]"));

/** The areas as the group draws them, each filled and outlined in turn, cut by the land mask: the tiles carry it */
export function describeFills(group: Element): SurfaceParams | null {
  const paths = Array.from(group.querySelectorAll(":scope > path")).filter(path => path.getAttribute("d"));
  const outline = getLineStyle(group); // of every area: an outline of its own is an editor pointing at it, and shows
  const gap = getLineStyle(group, { stroke: "#000", width: 1 });
  if (!paths.length || outline === undefined || !gap) return null;
  const rule = getComputedStyle(group).fillRule === "nonzero" ? "nonzero" : "evenodd";

  const ops: PaintOp[] = [];
  const shapes: [string, string][] = [];
  for (const path of paths) {
    const shape = `${group.id}:${path.id}`;
    const fill = path.getAttribute("fill");
    const paint = fill === "none" ? path.getAttribute("stroke") : fill;
    if (!paint || paint.includes("url(")) return null; // a hatching is a pattern of the page
    const width = Number(path.getAttribute("stroke-width"));
    if (fill !== "none")
      ops.push({ shape, fill: paint, rule, joined: true }, ...(outline ? [{ ...outline, shape }] : []));
    else if (width > 0) ops.push({ ...gap, shape, stroke: paint, width });
    shapes.push([shape, path.getAttribute("d")!]);
  }

  const filter = getFilter(group);
  if (findsSeams(filter) || findsSeams(getFilter(group.parentElement!))) return null;
  // a filter works before the mask cuts: both stay with the group, as does a mask that is not the land
  if (filter || getMask(group) !== LAND_MASK) return { group, shapes, ops };
  ops.push({ mask: getLandCover("#000") });
  return { group, shapes: [...shapes, ...getLandShapes()], ops, masked: true };
}
