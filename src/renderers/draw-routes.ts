import { Layers } from "@/components/layers";
import type { Route } from "@/generators/routes-generator";
import { getLineStyle } from "@/renderers/tiles/line-style";
import { type SurfaceParams, Tiles } from "@/renderers/tiles/tiles";
import {
  boundsIntersect,
  Scene,
  ViewportLayers,
  type ViewportRenderContext
} from "@/renderers/viewport/viewport-renderer";

interface RouteShape {
  id: string;
  group: string;
  path: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const scene = new Scene<RouteShape>();
const layer = ViewportLayers.register({ id: "routes", render: reconcileRoutes });
const rendered = new WeakMap<Element, RouteShape>();

let editedRouteId: string | null = null; // edited route is rendered even when off-screen
let shapedId: string | null = null; // the route shown as a shape over the tiles: the edited one, which they leave out
let tempRoute: RouteShape | null = null; // route being drawn in the Route Creator

const getSurfaceId = (group: Element): string => `routes-${group.id}`;
const getGroups = (root: ParentNode = document): SVGGElement[] =>
  Array.from(root.querySelectorAll<SVGGElement>("#routes > g"));

export function drawRoutes(): void {
  TIME && console.time("drawRoutes");
  const shapes: RouteShape[] = [];
  for (const route of pack.routes) {
    const shape = buildShape(route);
    if (shape) shapes.push(shape);
  }
  scene.replace(shapes);
  tile();
  layer.render();
  TIME && console.timeEnd("drawRoutes");
}

/** drop the paths, keeping the route groups: they are user data carrying the group styles */
export function removeRoutes(): void {
  scene.invalidate();
  for (const group of getGroups()) Tiles.hide(getSurfaceId(group));
  for (const path of Array.from(document.querySelectorAll("#routes > g > path"))) path.remove();
}

/** Re-render a single edited route, keeping its element (and its editor handlers) in place */
export function redrawRoute(route: Route): void {
  const shape = buildShape(route);
  if (!shape || !scene.valid) return;
  scene.set(shape);
  if (shape.id !== editedRouteId) tile();
  layer.render();
}

/** Bounding box of the rendered route, available whether or not the route is currently materialized */
export function getRouteBox(routeId: number): DOMRect | null {
  const shape = scene.get(`route${routeId}`);
  return shape ? new DOMRect(shape.x0, shape.y0, shape.x1 - shape.x0, shape.y1 - shape.y0) : null;
}

export function setEditedRoute(routeId: number | null): void {
  editedRouteId = routeId === null ? null : `route${routeId}`;
  if (editedRouteId) shapedId = editedRouteId;
  tile();
  layer.render();
  handBack();
}

/** The route last edited stays a shape until the tiles show it again: it would be gone meanwhile */
function handBack(): void {
  if (editedRouteId || !shapedId) return;
  if (!Tiles.isSettled()) return void requestAnimationFrame(handBack);
  shapedId = null;
  layer.render();
}

/** Show the routes of each group as tiles where they can be. The tiles go under the shapes: one left a shape shows */
function tile(): void {
  if (!scene.valid || !Layers.isOn("routes")) return;
  for (const group of getGroups()) {
    if (!Tiles.show(getSurfaceId(group), "routes", () => describeRoutes(group))) continue;
    const tiles = group.querySelector(":scope > .tiles");
    if (tiles && tiles !== group.firstElementChild) group.prepend(tiles);
  }
}

/** the routes of a group as one line of many stretches; a filter or a mask of the group is left to the shapes */
function describeRoutes(group: Element): SurfaceParams | null {
  const { filter, mask } = styles.routes.groups[group.id]?.attrs ?? {};
  const tiled = Array.from(scene.values()).filter(shape => shape.group === group.id && shape.id !== editedRouteId);
  const line = scene.valid && tiled.length && !filter && !mask ? getLineStyle(group) : null;
  if (!line) return null;
  const shape = `routes:${group.id}`;
  return {
    group,
    shapes: [[shape, tiled.map(({ path }) => path).join("")]],
    ops: [{ shape, ...line }],
    hit: "stroke"
  };
}

const TEMP_ID = "routeTemp";
export function setTempRoute(route: { group: string; points: number[][] } | null): void {
  tempRoute = route && route.points.length > 1 ? buildShape({ ...route, i: -1 } as Route, TEMP_ID) : null;
  layer.render();
}

function buildShape(route: Route, id = `route${route.i}`): RouteShape | null {
  const { group, points } = route;
  if (!points || points.length < 2) return null;

  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }

  const padding = styles.routes.groups[group]?.attrs["stroke-width"] ?? 1;
  return {
    id,
    group,
    path: Routes.getPath(route),
    x0: x0 - padding,
    y0: y0 - padding,
    x1: x1 + padding,
    y1: y1 + padding
  };
}

function reconcileRoutes({ root, bounds }: ViewportRenderContext): void {
  if (!scene.valid || !Layers.isOn("routes")) return;
  const container = root.querySelector<SVGGElement>("#routes");
  if (!container) return;
  container.setAttribute("fill", "none");

  const visibleByGroup = new Map<string, RouteShape[]>();
  const show = (shape: RouteShape) => {
    const shapes = visibleByGroup.get(shape.group);
    if (shapes) shapes.push(shape);
    else visibleByGroup.set(shape.group, [shape]);
  };

  for (const shape of scene.values()) {
    if (shape.id === editedRouteId || boundsIntersect(shape, bounds)) show(shape);
  }
  if (tempRoute && root === document) show(tempRoute);

  for (const group of Array.from(container.querySelectorAll<SVGGElement>(":scope > g"))) {
    // custom groups from loaded maps miss the data-group the layer registry stamps on declared ones
    group.dataset.group = group.id;
    const shapes = visibleByGroup.get(group.id) ?? [];
    const shapeIds = new Set(shapes.map(shape => shape.id));

    const elements = new Map<string, Element>();
    for (const child of group.querySelectorAll(":scope > path")) {
      if (shapeIds.has(child.id))
        elements.set(child.id, child); // the tiles of the group stay
      else child.remove();
    }

    for (const shape of shapes) {
      let element = elements.get(shape.id);
      if (!element) {
        element = container.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
        element.id = shape.id;
        group.appendChild(element);
      }
      if (rendered.get(element) !== shape) {
        element.setAttribute("d", shape.path);
        rendered.set(element, shape);
      }
      element.toggleAttribute("data-shaped", root === document && (shape.id === shapedId || shape === tempRoute));
    }
  }
}
