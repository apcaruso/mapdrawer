import { type LayerId, Layers } from "@/components/layers";
import type { getIsolines } from "@/utils";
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
  group.innerHTML = paths;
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

/** The areas as the group draws them, each filled and outlined in turn. Hatching is a pattern of the page: shapes */
export function describeFills(group: Element): SurfaceParams | Element | null {
  const paths = Array.from(group.querySelectorAll(":scope > path")).filter(path => path.getAttribute("d"));
  if (!paths.length) return null;
  const outline = getLineStyle(group); // of every area: an outline of its own is an editor pointing at it, and shows
  const gap = getLineStyle(group, { stroke: "#000", width: 1 });
  if (outline === undefined || !gap) return group;
  const rule = getComputedStyle(group).fillRule === "nonzero" ? "nonzero" : "evenodd";

  const ops: PaintOp[] = [];
  const shapes: [string, string][] = [];
  for (const path of paths) {
    const shape = `${group.id}:${path.id}`;
    const fill = path.getAttribute("fill");
    const paint = fill === "none" ? path.getAttribute("stroke") : fill;
    if (!paint || paint.includes("url(")) return group;
    const width = Number(path.getAttribute("stroke-width"));
    if (fill !== "none")
      ops.push({ shape, fill: paint, rule, joined: true }, ...(outline ? [{ ...outline, shape }] : []));
    else if (width > 0) ops.push({ ...gap, shape, stroke: paint, width });
    shapes.push([shape, path.getAttribute("d")!]);
  }
  return { group, shapes, ops };
}
