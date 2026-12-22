import { Layers } from "@/components/layers";
import type { River } from "@/generators/river-generator";
import { getLandCover, getLandShapes } from "@/renderers/draw-landmass";
import { COURSE_STEP } from "@/renderers/tiles/natural-shape";
import type { PaintOp } from "@/renderers/tiles/tile-painter";
import type { Shape } from "@/renderers/tiles/tile-worker";
import { type SurfaceParams, Tiles } from "@/renderers/tiles/tiles";
import {
  type Box,
  boundsIntersect,
  Scene,
  ViewportLayers,
  type ViewportRenderContext
} from "@/renderers/viewport/viewport-renderer";
import type { Point } from "@/types/global";
import { getMetersInMapUnit } from "@/utils/unitUtils";
import type { RiverPull } from "./tiles/waterfront";
import { getRiverPulls } from "./waterfronts";

export interface RiverShape {
  id: string;
  path: string;
  course: Float64Array; // see NaturalShape
  pulls?: RiverPull[]; // likewise
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const scene = new Scene<RiverShape>();
const layer = ViewportLayers.register({ id: "rivers", render: reconcileRivers });
const rendered = new WeakMap<Element, { shape: RiverShape; fill: string | null }>();

const SURFACE = "rivers";
const NEAR = 20; // map units a river may stray from its cells
const BANK = 0.7; // of the way from the middle of a river to a burg by it, how much is water at most

let editedRiverId: string | null = null; // edited river is rendered even when off-screen
let shapedId: string | null = null; // the river shown as a shape over the tiles: the edited one, which they leave out
let basinColors: Map<string, string> | null = null;

export function drawRivers(): void {
  TIME && console.time("drawRivers");
  const shapes: RiverShape[] = [];
  for (const river of pack.rivers) {
    const shape = buildShape(river);
    if (shape) shapes.push(shape);
  }
  leadRivers(shapes);
  scene.replace(shapes);
  if (basinColors) basinColors = getBasinColors();
  tile();
  layer.render();
  TIME && console.timeEnd("drawRivers");
}

function leadRivers(shapes: RiverShape[]): void {
  const getPulls = getRiverPulls(shapes);
  for (const shape of shapes) shape.pulls = getPulls(shape);
}

/** a river as the tile engine names it */
export const getRiverShape = ({ id, path, course, pulls }: RiverShape): [string, Shape] => [
  id,
  { d: path, course, pulls }
];

/** the rivers that are drawn, led to the burgs as they are now */
export function getRiverShapes(): [string, Shape][] {
  if (!scene.valid) return [];
  leadRivers(Array.from(scene.values()));
  return Array.from(scene.values(), getRiverShape);
}

/** Drop the paths and the scene behind them: a hidden layer must not keep a map's worth of geometry */
export function removeRivers(): void {
  Tiles.hide(SURFACE);
  scene.invalidate();
  document.getElementById("rivers")?.replaceChildren();
}

/** Re-render a single edited river, keeping its element (and its editor handlers) in place */
export function redrawRiver(river: River): void {
  const shape = buildShape(river);
  if (!shape || !scene.valid) return;
  scene.set(shape);
  leadRivers(Array.from(scene.values()));
  if (shape.id !== editedRiverId) tile();
  layer.render();
}

export function setEditedRiver(riverId: number | null): void {
  editedRiverId = riverId === null ? null : `river${riverId}`;
  if (editedRiverId) shapedId = editedRiverId;
  tile();
  layer.render();
  handBack();
}

/** The river last edited stays a shape until the tiles show it again: it would be gone meanwhile */
function handBack(): void {
  if (editedRiverId || !shapedId) return;
  if (!Tiles.isSettled()) return void requestAnimationFrame(handBack);
  shapedId = null;
  layer.render();
}

/** the rivers that may pass a box, drawn or not */
export function getRiversIn(box: Box): RiverShape[] {
  if (scene.valid) return Array.from(scene.values()).filter(shape => boundsIntersect(shape, box));
  const isNear = (cellId: number) => {
    const [x, y] = pack.cells.p[cellId] ?? [Infinity, Infinity];
    return x > box.x0 - NEAR && x < box.x1 + NEAR && y > box.y0 - NEAR && y < box.y1 + NEAR;
  };
  const near = pack.rivers.filter(({ cells }) => cells?.some(isNear)).flatMap(river => buildShape(river) ?? []);
  leadRivers(near);
  return near.filter(shape => boundsIntersect(shape, box));
}

/** Bounding box of the rendered river, available whether or not the river is currently materialized */
export function getRiverBox(riverId: number): DOMRect | null {
  const shape = scene.get(`river${riverId}`);
  return shape ? new DOMRect(shape.x0, shape.y0, shape.x1 - shape.x0, shape.y1 - shape.y0) : null;
}

export function toggleBasinHighlight(): boolean {
  basinColors = basinColors ? null : getBasinColors();
  tile();
  layer.render();
  return basinColors !== null;
}

const BASIN_COLORS = [
  "#1f77b4",
  "#ff7f0e",
  "#2ca02c",
  "#d62728",
  "#9467bd",
  "#8c564b",
  "#e377c2",
  "#7f7f7f",
  "#bcbd22",
  "#17becf"
];

function getBasinColors(): Map<string, string> {
  const basins = [...new Set(pack.rivers.map(river => river.basin))];
  const colorByBasin = new Map(basins.map((basin, index) => [basin, BASIN_COLORS[index % BASIN_COLORS.length]]));
  return new Map(pack.rivers.map(river => [`river${river.i}`, colorByBasin.get(river.basin)!]));
}

function buildShape(river: River): RiverShape | null {
  const { i, cells, widthFactor, sourceWidth } = river;
  if (!cells || cells.length < 2) return null;

  let points: Point[] | undefined = river.points;
  if (points && points.length !== cells.length) {
    ERROR &&
      console.error(`River ${i} has ${cells.length} cells, but only ${points.length} points. Resetting points data`);
    points = undefined;
  }

  const meanderedPoints = Rivers.addMeandering(cells, points);
  const path = Rivers.getRiverPath(meanderedPoints, widthFactor, sourceWidth);

  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let maxFlux = 0;
  const course = new Float64Array(meanderedPoints.length * COURSE_STEP);
  const burgs = cells.map(cellId => pack.burgs?.[pack.cells.burg?.[cellId]]).filter(burg => burg?.i && !burg.removed);
  for (const [index, [x, y, flux]] of meanderedPoints.entries()) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
    if (flux > maxFlux) maxFlux = flux;
    const half = Rivers.getOffset({ flux: maxFlux, pointIndex: index, widthFactor, startingWidth: sourceWidth });
    // a river narrows where it passes a burg: the burg stands on its bank
    let real = (Rivers.getRealWidth(half) * 500) / getMetersInMapUnit();
    for (const burg of burgs) real = Math.min(real, Math.sqrt((burg.x - x) ** 2 + (burg.y - y) ** 2) * BANK);
    const at = index * COURSE_STEP;
    [course[at], course[at + 1], course[at + 2], course[at + 3]] = [x, y, half, real];
  }

  // the polygon is the course inflated by its width, which peaks at the mouth
  const halfWidth = Rivers.getOffset({
    flux: maxFlux,
    pointIndex: meanderedPoints.length - 1,
    widthFactor,
    startingWidth: sourceWidth
  });

  return {
    id: `river${i}`,
    path,
    course,
    x0: x0 - halfWidth,
    y0: y0 - halfWidth,
    x1: x1 + halfWidth,
    y1: y1 + halfWidth
  };
}

/** Show the rivers as tiles where they can be. The tiles go under the shapes: a river left a shape shows over them */
function tile(): void {
  const group = document.getElementById("rivers");
  if (!group || !scene.valid || !Layers.isOn("rivers")) return;
  if (!Tiles.show(SURFACE, "rivers", () => describeRivers(group))) return;
  const tiles = group.querySelector(":scope > .tiles");
  if (tiles && tiles !== group.firstElementChild) group.prepend(tiles);
}

/** the rivers as fills cut by the land mask, which the tiles carry; a filter has to work on them before the mask cuts */
function describeRivers(group: Element): SurfaceParams | null {
  if (!scene.valid || styles.rivers.attrs.filter) return null;
  const fill = styles.rivers.attrs.fill ?? getComputedStyle(group).fill;
  const tiled = Array.from(scene.values()).filter(shape => shape.id !== editedRiverId);
  const ops: PaintOp[] = tiled.map(({ id }) => ({ shape: id, fill: basinColors?.get(id) ?? fill, rule: "nonzero" }));
  return {
    group,
    shapes: [...tiled.map(getRiverShape), ...getLandShapes()],
    ops: [...ops, { mask: getLandCover("#000") }],
    masked: true,
    hit: "fill"
  };
}

function reconcileRivers({ root, bounds }: ViewportRenderContext): void {
  if (!scene.valid || !Layers.isOn("rivers")) return;
  const container = root.querySelector<SVGGElement>("#rivers");
  if (!container) return;

  const visible: RiverShape[] = [];
  for (const shape of scene.values()) {
    if (shape.id === editedRiverId || boundsIntersect(shape, bounds)) visible.push(shape);
  }
  const visibleIds = new Set(visible.map(shape => shape.id));

  const elements = new Map<string, Element>();
  for (const child of container.querySelectorAll(":scope > path")) {
    if (visibleIds.has(child.id))
      elements.set(child.id, child); // the tiles of the layer stay
    else child.remove();
  }

  for (const shape of visible) {
    let element = elements.get(shape.id);
    if (!element) {
      element = container.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
      element.id = shape.id;
      container.appendChild(element);
    }

    const fill = basinColors?.get(shape.id) ?? null;
    const previous = rendered.get(element);
    if (previous?.shape !== shape) element.setAttribute("d", shape.path);
    if (!previous || previous.fill !== fill) {
      if (fill) element.setAttribute("fill", fill);
      else element.removeAttribute("fill");
    }
    element.toggleAttribute("data-shaped", root === document && shape.id === shapedId);
    rendered.set(element, { shape, fill });
  }
}
