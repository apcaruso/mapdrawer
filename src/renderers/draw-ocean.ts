import { curveBasisClosed } from "d3";
import { Ocean } from "@/generators/ocean-generator";
import { rn } from "@/utils";
import { ensureEl } from "@/utils/nodeUtils";
import { roundedLine } from "@/utils/pathUtils";
import { getCoastalDistances, getCoastalWaves } from "./coastal-waves";
import { drawCoastalBands, getCoastalBandReach, hideBands, removeCoastalBands } from "./draw-coastal-bands";
import { getFeatureShapes } from "./draw-landmass";
import { getLineStyle } from "./tiles/line-style";
import type { PaintOp } from "./tiles/tile-painter";
import type { Shape } from "./tiles/tile-worker";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

/**
 * The two full-graph rects the rings are drawn over: the textured pattern fill and the flat base
 * colour. The ocean layer is permanent, so both are in place from the first draw onwards; each
 * draw re-sizes them, which is what keeps them covering the graph after a canvas resize
 */
function drawOceanBase(): void {
  const pattern = ensureEl("oceanPattern");
  const patternRect =
    pattern.querySelector<SVGRectElement>(":scope > rect") ??
    prepend(pattern, createSvgRect({ fill: "url(#oceanic)" }));
  sizeToGraph(patternRect);

  const layers = ensureEl("oceanLayers");
  const baseRect =
    layers.querySelector<SVGRectElement>("#oceanBase") ??
    prepend(layers, createSvgRect({ id: "oceanBase", "data-group": "base" })); // the style store addresses it by group
  sizeToGraph(baseRect);

  // the rect is born after the startup Styles.write, so it has to take its own fill from the store
  const { fill } = styles.ocean.base.attrs;
  if (fill === null) baseRect.removeAttribute("fill");
  else baseRect.setAttribute("fill", fill);
}

/** a rect with its attributes in the given order: the saved svg is compared attribute by attribute */
function createSvgRect(attrs: Record<string, string>): SVGRectElement {
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  for (const [name, value] of Object.entries(attrs)) rect.setAttribute(name, value);
  return rect;
}

/** keep the rect below whatever else the group holds */
function prepend(parent: Element, rect: SVGRectElement): SVGRectElement {
  parent.prepend(rect);
  return rect;
}

function sizeToGraph(rect: SVGRectElement): void {
  rect.setAttribute("x", "0");
  rect.setAttribute("y", "0");
  rect.setAttribute("width", String(options.map.graph.width));
  rect.setAttribute("height", String(options.map.graph.height));
}

const RING_FILL = "#ecf2f9";
const PATTERN_SIZE = 100; // map units
let rings: { paths: string[]; opacity: number } = { paths: [], opacity: 0 }; // as last drawn, from the coast outwards

/** the pattern as a picture, laid over the whole map again and again */
function describePattern(group: Element): SurfaceParams | null {
  const { pattern, patternOpacity } = styles.ocean.options;
  if (!pattern || !patternOpacity) return null;
  const image = new URL(pattern, document.baseURI).href;
  const box = { x0: 0, y0: 0, x1: PATTERN_SIZE, y1: PATTERN_SIZE };
  return { group, shapes: [], ops: [{ image, box, repeat: true, alpha: patternOpacity }] };
}

/** the ocean outline rings, stacked from the coast outwards so the overlap deepens the shade */
export function drawOcean(): void {
  removeRings();
  removeCoastalWaves();
  removeCoastalBands();
  applyOceanPattern();
  drawOceanBase();
  drawCoastalWaves();
  drawCoastalBands();
  const oceanLayers = ensureEl<SVGGElement>("oceanLayers");

  TIME && console.time("drawOcean");

  const limits = Ocean.getLimits(styles.ocean.oceanLayers.options.outline);
  const lineGen = roundedLine(curveBasisClosed);
  const paths = limits.length
    ? Ocean.generate(limits).map(layer => layer.rings.map(ring => lineGen(ring) || "").join(""))
    : [];
  rings = { paths: paths.filter(Boolean), opacity: limits.length ? rn(0.4 / limits.length, 2) : 0 };
  if (!Tiles.show("oceanLayers", "ocean", () => describeOcean(oceanLayers))) drawRings(oceanLayers);

  TIME && console.timeEnd("drawOcean");
}

/** the rings as tiles, over the base colour */
function describeOcean(group: Element): SurfaceParams {
  const base = group.querySelector("#oceanBase");
  const fill = styles.ocean.base.attrs.fill ?? (base ? getComputedStyle(base).fill : "none");
  const shapes = rings.paths.map((path, index): [string, string] => [`ocean:${index}`, path]);
  const ops = shapes.map(([shape]) => ({ shape, fill: RING_FILL, alpha: rings.opacity }));
  return { group, shapes, ops: [{ fill }, ...ops], drawShapes: drawRings };
}

function drawRings(group: Element): void {
  const paths = rings.paths.map(
    path => /* html */ `<path d="${path}" fill="${RING_FILL}" fill-opacity="${rings.opacity}"></path>`
  );
  group.insertAdjacentHTML("beforeend", paths.join(""));
}

function removeRings(): void {
  for (const path of Array.from(document.querySelectorAll("#oceanLayers > path"))) path.remove();
}

/** drop the rings, waves and bands, keeping the two full-graph rects drawOceanBase owns */
export function removeOcean(): void {
  removeRings();
  removeCoastalWaves();
  removeCoastalBands();
  for (const id of ["oceanLayers", "oceanPattern", "oceanWaves"]) Tiles.hide(id);
  hideBands();
}

let waveHalo = 0; // how wide a line along the coast the mask of the waves keeps clear, as last drawn

function removeCoastalWaves(): void {
  for (const path of ensureEl("oceanWaves").querySelectorAll(":scope > path")) path.remove();
  document.getElementById("waves-mask")?.remove();
}

/** the waves as the path draws them, cut the way its mask cuts: the land, and a line along its coast */
function describeWaves(group: Element): SurfaceParams | null {
  const path = group.querySelector(":scope > path");
  const line = path && getLineStyle(path);
  if (!path || !line) return null;
  const alpha = (line.alpha ?? 1) * Number(getComputedStyle(path).opacity);
  const land = getFeatureShapes(pack.features.filter(feature => feature?.land));
  const clear: PaintOp[] = land.flatMap(([shape]) => [
    { shape, fill: "#000", rule: "nonzero", cut: true },
    ...(waveHalo > 0 ? [{ shape, stroke: "#000", width: waveHalo, join: "round" as const, cut: true }] : [])
  ]);
  const shapes: [string, Shape][] = [["oceanWaves", path.getAttribute("d")!], ...land];
  return { group, shapes, ops: [{ ...line, shape: "oceanWaves", alpha }, ...clear] };
}

/** sparse wave dashes clipped to the sea, with a clear gap along the coast */
function drawCoastalWaves(): void {
  removeCoastalWaves();
  const { options: waveOptions, attrs } = styles.ocean.oceanWaves;
  if (!waveOptions.render) return void Tiles.hide("oceanWaves");
  const group = ensureEl<SVGGElement>("oceanWaves");

  TIME && console.time("drawCoastalWaves");
  const { width, height } = options.map.graph;
  const { spacing, cellsX, cellsY, cells, features } = grid;
  const bandReach = getCoastalBandReach(styles.ocean.options.bands);
  const bandCells = bandReach / spacing;
  const distances = getCoastalDistances(cells.h, cells.c, waveOptions.reach * 2 + bandCells);
  const distanceAt = (x: number, y: number): number => {
    const column = Math.max(0, Math.min(cellsX - 1, Math.floor(x / spacing)));
    const row = Math.max(0, Math.min(cellsY - 1, Math.floor(y / spacing)));
    const cell = row * cellsX + column;
    if (cells.h[cell] >= 20 || features[cells.f[cell]]?.type === "lake") return 0;
    return distances[cell] ? Math.max(1, distances[cell] - bandCells) : Infinity;
  };

  const path = getCoastalWaves({
    width,
    height,
    spacing,
    distanceAt,
    type: waveOptions.type,
    density: waveOptions.density,
    length: waveOptions.length,
    reach: waveOptions.reach,
    seed: options.map.seed
  });
  const halo = rn((bandReach + waveOptions.halo * spacing) * 2, 2);
  waveHalo = halo;
  const land = pack.features
    .filter(feature => feature?.land)
    .map(feature => `<use href="#feature_${feature.i}" fill="black" stroke="black" stroke-width="${halo}"></use>`)
    .join("");
  ensureEl("deftemp").insertAdjacentHTML(
    "beforeend",
    /* html */ `<mask id="waves-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}">
      <rect width="${width}" height="${height}" fill="white"></rect>
      <g stroke-linejoin="round">${land}</g>
    </mask>`
  );
  group.insertAdjacentHTML(
    "afterbegin",
    path
      ? /* html */ `<path d="${path}" fill="none" stroke="${attrs.stroke ?? "none"}" stroke-width="${attrs["stroke-width"] ?? 0.5}"${
          attrs["stroke-dasharray"] ? ` stroke-dasharray="${attrs["stroke-dasharray"]}"` : ""
        } opacity="${attrs.opacity ?? 1}" stroke-linecap="round" mask="url(#waves-mask)"></path>`
      : ""
  );
  Tiles.show("oceanWaves", "ocean", () => describeWaves(group));
  TIME && console.timeEnd("drawCoastalWaves");
}

/** the pattern image in defs is a renderer-owned resource shaped by the store */
export function applyOceanPattern(): void {
  const pattern = document.getElementById("oceanicPattern");
  if (!pattern) return;
  pattern.setAttribute("href", styles.ocean.options.pattern);
  pattern.setAttribute("opacity", String(styles.ocean.options.patternOpacity));
  pattern.setAttribute("width", String(PATTERN_SIZE));
  pattern.setAttribute("height", String(PATTERN_SIZE));
  const group = document.getElementById("oceanPattern");
  if (group) Tiles.show("oceanPattern", "ocean", () => describePattern(group));
}
window.applyOceanPattern = applyOceanPattern;
