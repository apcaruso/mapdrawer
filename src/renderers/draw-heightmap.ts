import type { CurveFactory } from "d3";
import {
  color,
  curveBasis,
  curveBasisClosed,
  curveBasisOpen,
  curveCardinal,
  curveCardinalClosed,
  curveCardinalOpen,
  curveCatmullRom,
  curveCatmullRomClosed,
  curveCatmullRomOpen,
  curveLinear,
  curveLinearClosed,
  curveMonotoneX,
  curveMonotoneY,
  curveNatural,
  curveStep,
  curveStepAfter,
  curveStepBefore,
  range,
  select
} from "d3";
import { tip } from "../components/tooltips";
import { round } from "../utils";
import { roundedLine } from "../utils/pathUtils";
import { getHeightContours, smoothContourHeights } from "./heightmap-contours";
import { getHachures } from "./heightmap-hachures";
import { getLineStyle } from "./tiles/line-style";
import type { PaintOp } from "./tiles/tile-painter";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

const HACHURE_LEVEL = 4; // height units between the levels hachure strokes are seeded along

const CURVE_MAP: Record<string, CurveFactory> = {
  curveBasis,
  curveBasisClosed,
  curveBasisOpen,
  curveCardinal,
  curveCardinalClosed,
  curveCardinalOpen,
  curveCatmullRom,
  curveCatmullRomClosed,
  curveCatmullRomOpen,
  curveLinear,
  curveLinearClosed,
  curveMonotoneX,
  curveMonotoneY,
  curveNatural,
  curveStep,
  curveStepAfter,
  curveStepBefore
};

// the fills traced at the last draw: an edit retraces the heights it touched and the rest are reused
let traced: {
  key: string;
  vertices: unknown;
  heights: Uint8Array;
  paths: (string | undefined)[];
  tail: number[];
} | null = null;

/** One fill of the heightmap: a height level, or the whole map under the levels */
interface Fill {
  fill: string;
  height?: number;
  path?: string;
  isTerrace?: boolean; // the darker copy of a level, set off below it
}

const TERRACE_SHIFT = [0.7, 1.4];
const getShapeId = (height: number): string => `heights:${height}`;

/** the attributes of the element a fill is drawn as */
function getFillAttrs({ fill, height, path, isTerrace }: Fill): [string, string][] {
  if (path === undefined) {
    const { width, height: graphHeight } = options.map.graph;
    return [
      ["x", "0"],
      ["y", "0"],
      ["width", String(width)],
      ["height", String(graphHeight)],
      ["fill", fill]
    ];
  }
  const transform: [string, string][] = isTerrace ? [["transform", "translate(.7,1.4)"]] : [];
  return [["d", path], ...transform, ["fill", fill], ["data-height", String(height)]];
}

/** cell ids by height, ties in id order: a stable sort, in one pass */
function sortByHeight(heights: ArrayLike<number>): Uint32Array {
  const starts = new Uint32Array(257);
  for (let i = 0; i < heights.length; i++) starts[heights[i] + 1]++;
  for (let h = 1; h < starts.length; h++) starts[h] += starts[h - 1];
  const sorted = new Uint32Array(heights.length);
  for (let i = 0; i < heights.length; i++) sorted[starts[heights[i]]++] = i;
  return sorted;
}

/** heights of the land cells the ocean pass reaches before it stops: it catches up one level per cell */
function getOceanTail(sorted: Uint32Array, heights: ArrayLike<number>, skip: number): number[] {
  const tail: number[] = [];
  let currentLayer = 0;
  for (const i of sorted) {
    const h = heights[i];
    if (h > currentLayer) currentLayer += skip;
    if (h < currentLayer) continue;
    if (currentLayer >= 20) break;
    if (h >= 20) tail.push(h);
  }
  return tail;
}

const fillKey = (tag: string, get: (name: string) => string | null | undefined) =>
  `${tag} ${get("data-height") ?? ""} ${get("transform") ?? ""}`;

/** bring the fills of a group to the given ones: an element is kept for its height, only what differs is written */
function syncFills(group: Element | null, fills: Fill[]): void {
  if (!group) return;
  const drawn = fills.map(fill => ({ tag: fill.path === undefined ? "rect" : "path", attrs: getFillAttrs(fill) }));
  const wanted = new Map(drawn.map(fill => [fillKey(fill.tag, name => new Map(fill.attrs).get(name)), fill]));
  const kept = new Map<string, Element>();
  for (const child of Array.from(group.children)) {
    if (child.tagName === "g") continue; // contours and hachures are not fills
    const key = fillKey(child.tagName, name => child.getAttribute(name));
    if (kept.has(key) || wanted.get(key)?.attrs.length !== child.attributes.length) child.remove();
    else kept.set(key, child);
  }

  let cursor = group.firstElementChild; // where the next fill belongs
  for (const [key, { tag, attrs }] of wanted) {
    const element = kept.get(key) ?? document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of attrs) if (element.getAttribute(name) !== value) element.setAttribute(name, value);
    if (element === cursor) cursor = cursor.nextElementSibling;
    else group.insertBefore(element, cursor);
  }
}

/** the fills of a group as tiles */
function describeFills(group: Element, fills: Fill[]): SurfaceParams | null {
  const levels = fills.filter(fill => !fill.isTerrace && fill.path !== undefined);
  const ops: PaintOp[] = fills.map(({ fill, height, path, isTerrace }) => ({
    fill,
    ...(path !== undefined && { shape: getShapeId(height!) }),
    ...(isTerrace && { dx: TERRACE_SHIFT[0], dy: TERRACE_SHIFT[1] })
  }));
  const shapes = levels.map(({ height, path }): [string, string] => [getShapeId(height!), path!]);
  if (!fills.length) return null;
  return { group, shapes, ops, drawShapes: target => syncFills(target, fills) };
}

/** a group of contours or hachures as tiles, over the fills of the group it is in */
function showLines(group: SVGGElement | null): void {
  if (!group?.parentElement) return;
  const id = `${group.parentElement.id}-${group.classList}`;
  Tiles.show(id, "heightmap", () => describeLines(id, group));
}

function describeLines(id: string, group: Element): SurfaceParams | Element | null {
  const paths = Array.from(group.children);
  if (!paths.length || !group.isConnected) return null;
  const { fill } = getComputedStyle(group);
  const ops: PaintOp[] = [];
  for (const [index, path] of paths.entries()) {
    const shape = `${id}:${index}`;
    const line = getLineStyle(path);
    if (line === undefined) return group;
    ops.push(line ? { ...line, shape } : { shape, fill, rule: "nonzero" });
  }
  return { group, shapes: paths.map((path, index) => [`${id}:${index}`, path.getAttribute("d")!]), ops };
}

const LINES = ":scope > g"; // contours and hachures: drawn again each time

// the cell surface extended to the boundary pseudo-points the Delaunay triangles reference
function getContourSurface(smoothed: Float64Array): { points: [number, number][]; elevations: Float64Array } {
  const points = [...grid.points, ...grid.boundary];
  const elevations = Float64Array.from(points, ([x, y], i) => {
    if (i < smoothed.length) return smoothed[i];
    const column = Math.max(0, Math.min(grid.cellsX - 1, Math.floor(x / grid.spacing)));
    const row = Math.max(0, Math.min(grid.cellsY - 1, Math.floor(y / grid.spacing)));
    return smoothed[row * grid.cellsX + column];
  });
  return { points, elevations };
}

export const drawHeightmap = (): void => {
  if (customization === 1)
    return void tip("The Layer control is not available in the heightmap edit mode", false, "error");

  TIME && console.time("drawHeightmap");

  const ocean = select("#terrs").select<SVGGElement>("#oceanHeights");
  const land = select("#terrs").select<SVGGElement>("#landHeights");

  ocean.selectAll(LINES).remove();
  land.selectAll(LINES).remove();

  const { cells, vertices } = grid;
  const used = new Uint8Array(cells.i.length);
  const heights = sortByHeight(cells.h);

  const landOptions = styles.heightmap.landHeights.options;
  const oceanOptions = styles.heightmap.oceanHeights.options;
  const linesOnly = (o: typeof landOptions) => o.contours.mode === "only" || o.hachures.mode === "only";
  const landFillsVisible = !linesOnly(landOptions);
  const oceanFillsVisible = !linesOnly(oceanOptions);
  const renderOceanCells = oceanOptions.render;
  const oceanSkip = oceanOptions.skip + 1 || 1;
  const landSkip = landOptions.skip + 1 || 1;
  const tail = renderOceanCells && oceanFillsVisible ? getOceanTail(heights, cells.h, oceanSkip) : [];

  // the heights to trace: all of them, or the ones between the old and the new height of each edited cell.
  // With levels skipped, which ones are drawn depends on every height, so nothing is reused
  const key = JSON.stringify([
    [renderOceanCells, oceanFillsVisible, oceanOptions.relax, oceanOptions.curve],
    [landFillsVisible, landOptions.relax, landOptions.curve]
  ]);
  const previous =
    oceanSkip === 1 &&
    landSkip === 1 &&
    traced?.key === key &&
    traced.vertices === vertices &&
    traced.heights.length === cells.h.length
      ? traced
      : null;
  const retrace = new Uint8Array(101).fill(1);
  if (previous) {
    retrace.fill(0);
    for (let i = 0; i < cells.h.length; i++) {
      const [before, now] = [previous.heights[i], cells.h[i]];
      if (before !== now) retrace.fill(1, Math.min(before, now), Math.max(before, now) + 1);
    }
    if (tail.join() !== previous.tail.join()) for (const h of [...tail, ...previous.tail]) retrace[h] = 1;
  }
  const paths: (string | undefined)[] = Array.from({ length: 101 }, (_, h) =>
    retrace[h] ? undefined : previous?.paths[h]
  );

  // ocean cells
  if (renderOceanCells && oceanFillsVisible) {
    const relax = oceanOptions.relax;
    const lineGen = roundedLine(CURVE_MAP[oceanOptions.curve] ?? curveBasisClosed);

    let currentLayer = 0;
    for (const i of heights) {
      const h = cells.h[i];
      if (h > currentLayer) currentLayer += oceanSkip;
      if (h < currentLayer) continue;
      if (currentLayer >= 20) break;
      if (!retrace[h] || used[i]) continue; // kept as traced, or already marked
      const onborder = cells.c[i].some((n: number) => cells.h[n] < h);
      if (!onborder) continue;
      const vertex = cells.v[i].find((v: number) => vertices.c[v].some((i: number) => cells.h[i] < h));
      if (vertex === undefined) continue;
      const chain = connectVertices(cells, vertices, vertex, h, used);
      if (chain.length < 3) continue;
      const points = simplifyLine(chain, relax).map((v: number) => vertices.p[v]);
      if (!paths[h]) paths[h] = "";
      paths[h] += lineGen(points) || "";
    }
  }

  // land cells
  if (landFillsVisible) {
    const relax = landOptions.relax;
    const lineGen = roundedLine(CURVE_MAP[landOptions.curve] ?? curveBasisClosed);

    let currentLayer = 20;
    for (const i of heights) {
      const h = cells.h[i];
      if (h > currentLayer) currentLayer += landSkip;
      if (h < currentLayer) continue;
      if (currentLayer > 100) break; // no layers possible with height > 100
      if (!retrace[h] || used[i]) continue; // kept as traced, or already marked
      const onborder = cells.c[i].some((n: number) => cells.h[n] < h);
      if (!onborder) continue;

      const startVertex = cells.v[i].find((v: number) => vertices.c[v].some((i: number) => cells.h[i] < h));
      if (startVertex === undefined) continue;
      const chain = connectVertices(cells, vertices, startVertex, h, used);
      if (chain.length < 3) continue;

      const points = simplifyLine(chain, relax).map((v: number) => vertices.p[v]);
      if (!paths[h]) paths[h] = "";
      paths[h] += lineGen(points) || "";
    }
  }
  traced = { key, vertices, heights: Uint8Array.from(cells.h), paths: paths.slice(), tail };

  // render paths
  const fills: Record<"ocean" | "land", Fill[]> = { ocean: [], land: [] };
  for (const height of range(0, 101)) {
    const group = height < 20 ? fills.ocean : fills.land;
    const heightOptions = height < 20 ? oceanOptions : landOptions;
    const fillsVisible = height < 20 ? oceanFillsVisible : landFillsVisible;
    if (!fillsVisible) continue;
    const scheme = getColorScheme(heightOptions.scheme);

    if (height === 0 && renderOceanCells) group.push({ fill: scheme(1) }); // base ocean layer
    if (height === 20) group.push({ fill: scheme(0.8) }); // base land layer

    const path = paths[height];
    if (path && path.length >= 10) {
      const terracing = heightOptions.terracing / 10 || 0;
      const fill = getColor(height, scheme);
      if (terracing) group.push({ fill: color(fill)!.darker(terracing).toString(), height, path, isTerrace: true });
      group.push({ fill, height, path });
    }
  }
  for (const [key, group, groupFills] of [
    ["oceanHeights", ocean.node(), fills.ocean],
    ["landHeights", land.node(), fills.land]
  ] as const) {
    const isTiled = group && Tiles.show(key, "heightmap", () => describeFills(group, groupFills));
    syncFills(group, isTiled ? [] : groupFills);
  }

  let smoothedHeights: Float64Array | undefined; // shared by contours and hachures
  const getSmoothedHeights = () => (smoothedHeights ??= smoothContourHeights(cells.h, cells.c));

  if (landOptions.contours.mode !== "off" || (renderOceanCells && oceanOptions.contours.mode !== "off")) {
    const { points, elevations } = getContourSurface(getSmoothedHeights());

    for (const [group, options, isOcean] of [
      [land, landOptions, false],
      [ocean, oceanOptions, true]
    ] as const) {
      const contours = options.contours;
      if (contours.mode === "off" || (isOcean && !renderOceanCells)) continue;
      const thresholds = isOcean
        ? range(20 - contours.interval, 0, -contours.interval)
        : range(20 + contours.interval, 100, contours.interval);
      const contourGroup = group
        .append("g")
        .attr("class", "heightmap-contours")
        .attr("fill", "none")
        .attr("stroke", contours.color)
        .attr("stroke-linejoin", "round")
        .attr("stroke-linecap", "round")
        .attr("opacity", contours.opacity)
        .attr("mask", isOcean ? "url(#water)" : "url(#land)")
        .attr("pointer-events", "none");
      for (const contour of getHeightContours(points, elevations, vertices.c, thresholds, contours.interval)) {
        contourGroup
          .append("path")
          .attr("d", round(contour.path)) // full-precision coordinates bloat the saved map
          .attr("data-height", contour.height)
          .attr("stroke-width", contours.width * (contour.major ? 2 : 1));
      }
      showLines(contourGroup.node());
    }
  }

  if (landOptions.hachures.mode !== "off" || (renderOceanCells && oceanOptions.hachures.mode !== "off")) {
    const smoothed = smoothContourHeights(getSmoothedHeights(), cells.c); // twice: a calm fall line
    const { points, elevations } = getContourSurface(smoothed);
    for (const [group, heightOptions, isOcean] of [
      [land, landOptions, false],
      [ocean, oceanOptions, true]
    ] as const) {
      const hachures = heightOptions.hachures;
      if (hachures.mode === "off" || (isOcean && !renderOceanCells)) continue;
      const path = getHachures({
        points,
        heights: elevations,
        neighbors: cells.c,
        triangles: vertices.c,
        spacing: grid.spacing,
        cellsX: grid.cellsX,
        cellsY: grid.cellsY,
        inBand: isOcean ? h => h < 20 : h => h >= 20,
        thresholds: isOcean
          ? range(20 - HACHURE_LEVEL, 0, -HACHURE_LEVEL)
          : range(20 + HACHURE_LEVEL, 100, HACHURE_LEVEL),
        density: hachures.density,
        length: hachures.length,
        width: hachures.width,
        seed: options.map.seed
      });
      if (!path) continue;
      const hachureGroup = group
        .append("g")
        .attr("class", "heightmap-hachures")
        .attr("fill", hachures.color)
        .attr("fill-rule", "nonzero")
        .attr("opacity", hachures.opacity)
        .attr("mask", isOcean ? "url(#water)" : "url(#land)")
        .attr("pointer-events", "none");
      hachureGroup.append("path").attr("d", path);
      showLines(hachureGroup.node());
    }
  }

  // connect vertices to chain: specific case for heightmap
  function connectVertices(cells: any, vertices: any, start: number, h: number, used: Uint8Array): number[] {
    const MAX_ITERATIONS = vertices.c.length;

    const n = cells.i.length;
    const chain: number[] = []; // vertices chain to form a path
    for (let i = 0, current = start; i === 0 || (current !== start && i < MAX_ITERATIONS); i++) {
      const prev = chain[chain.length - 1]; // previous vertex in chain
      chain.push(current); // add current vertex to sequence
      const c = vertices.c[current]; // cells adjacent to vertex
      for (let k = 0; k < c.length; k++) if (cells.h[c[k]] === h) used[c[k]] = 1;
      const c0 = c[0] >= n || cells.h[c[0]] < h;
      const c1 = c[1] >= n || cells.h[c[1]] < h;
      const c2 = c[2] >= n || cells.h[c[2]] < h;
      const v = vertices.v[current]; // neighboring vertices
      if (v[0] !== prev && c0 !== c1) current = v[0];
      else if (v[1] !== prev && c1 !== c2) current = v[1];
      else if (v[2] !== prev && c0 !== c2) current = v[2];
      // a hull half-edge has no opposite triangle, so `vertices.v` holds -1 for it
      if (current < 0 || current >= vertices.c.length) {
        ERROR && console.error("Next vertex is out of bounds");
        break;
      }
      if (current === chain[chain.length - 1]) {
        ERROR && console.error("Next vertex is not found");
        break;
      }
    }
    return chain;
  }

  function simplifyLine(chain: number[], simplification: number): number[] {
    if (!simplification) return chain;
    const n = simplification + 1; // filter each nth element
    return chain.filter((_d, i) => i % n === 0);
  }

  TIME && console.timeEnd("drawHeightmap");
};

// draw raster heightmap preview (not used in main generation)
/**
 * Draws a raster heightmap preview based on given heights and rendering options
 * @param {Object} options - The options for drawing the heightmap
 * @param {Array} options.heights - The array of height values
 * @param {number} options.width - The width of the heightmap
 * @param {number} options.height - The height of the heightmap
 * @param {Function} options.scheme - The color scheme function for rendering heights
 * @param {boolean} options.renderOcean - Whether to render ocean heights
 * @returns {string} - A data URL representing the drawn heightmap image
 */
export const drawHeights = ({
  heights,
  width,
  height,
  scheme,
  renderOcean
}: {
  heights: number[];
  width: number;
  height: number;
  scheme: (value: number) => string;
  renderOcean: boolean;
}) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const imageData = ctx.createImageData(width, height);

  const getHeight = (height: number) => (height < 20 ? (renderOcean ? height : 0) : height);

  for (let i = 0; i < heights.length; i++) {
    const colorScheme = scheme(1 - getHeight(heights[i]) / 100);
    const { r, g, b } = color(colorScheme)?.rgb() ?? { r: 0, g: 0, b: 0 };

    const n = i * 4;
    imageData.data[n] = r;
    imageData.data[n + 1] = g;
    imageData.data[n + 2] = b;
    imageData.data[n + 3] = 255;
  }

  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL("image/png");
};

declare global {
  interface Window {
    drawHeights: typeof drawHeights;
  }
}

window.drawHeights = drawHeights; // classic public/modules/ui/style.js draws the 3d preview with it
