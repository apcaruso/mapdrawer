// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setViewportSize, setViewportTransform } from "@/components/viewport";
import type { Route } from "@/generators/routes-generator";
import { ViewportLayers } from "@/renderers/viewport/viewport-renderer";

const mocks = vi.hoisted(() => ({
  layerOn: true,
  tiled: false, // whether the tile engine takes the groups
  settled: true,
  described: new Map<string, () => SurfaceParams | null>()
}));
vi.mock("@/components/layers", () => ({ Layers: { isOn: () => mocks.layerOn } }));
vi.mock("@/renderers/tiles/line-style", () => ({ getLineStyle: () => ({ stroke: "#d06324", width: 0.7 }) }));
vi.mock("@/renderers/tiles/tiles", () => ({
  Tiles: {
    show: (id: string, _layer: string, describe: () => SurfaceParams | null) => {
      mocks.described.set(id, describe);
      const params = mocks.tiled ? describe() : null;
      if (params && !params.group.querySelector(".tiles")) params.group.insertAdjacentHTML("beforeend", TILES);
      return params !== null;
    },
    hide: (id: string) => document.querySelector(`#${id.slice(7)} > .tiles`)?.remove(),
    isSettled: () => mocks.settled
  }
}));

import type { SurfaceParams } from "@/renderers/tiles/tiles";

import "@/generators/styles";
import { drawRoutes, getRouteBox, redrawRoute, removeRoutes, setEditedRoute, setTempRoute } from "./draw-routes";

const TILES = '<g class="tiles"><clipPath><path></path></clipPath></g>';

function route(i: number, x: number, group = "roads"): Route {
  return {
    i,
    group,
    feature: 1,
    points: [
      [x, 10, 1],
      [x + 40, 50, 2]
    ]
  };
}

const getPath = vi.fn(({ points }: { points: number[][] }) => `M${points.map(([x, y]) => `${x},${y}`).join("L")}`);

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  Object.assign(mocks, { layerOn: true, tiled: false, settled: true });
  mocks.described.clear();
  styles.routes.groups.roads.attrs.filter = null;
  document.body.innerHTML = /* html */ `<svg id="map">
      <g id="routes"><g id="roads"></g><g id="trails"></g><g id="searoutes"></g></g>
    </svg>`;
  globalThis.pack = { routes: [route(1, 0), route(2, 500), route(3, 0, "trails")] } as never;
  globalThis.Routes = { getPath } as never;
  getPath.mockClear();
  setViewportSize(100, 100);
  setViewportTransform(1, 0, 0);
  setEditedRoute(null);
  setTempRoute(null);
});

test("routes are materialized into their own group and culled on panning", () => {
  drawRoutes();
  expect(document.querySelector("#roads > #route1")).not.toBeNull();
  expect(document.querySelector("#trails > #route3")).not.toBeNull();
  expect(document.getElementById("route2")).toBeNull();
  expect(document.getElementById("routes")!.getAttribute("fill")).toBe("none");
  expect(document.getElementById("roads")!.dataset.group).toBe("roads");

  const first = document.getElementById("route1");
  ViewportLayers.renderNow();
  expect(document.getElementById("route1")).toBe(first);
  expect(getPath).toHaveBeenCalledTimes(3); // paths are built once, not per frame

  setViewportTransform(1, -500, 0);
  ViewportLayers.renderNow();
  expect(document.getElementById("route1")).toBeNull();
  expect(document.querySelector("#roads > #route2")?.getAttribute("d")).toBe("M500,10L540,50");
  expect(getPath).toHaveBeenCalledTimes(3);
});

test("the edited route stays rendered off-screen and follows a group change", () => {
  drawRoutes();
  setEditedRoute(2);
  expect(document.querySelector("#roads > #route2")).not.toBeNull();

  pack.routes[1].group = "searoutes";
  redrawRoute(pack.routes[1]);
  expect(document.querySelector("#roads > #route2")).toBeNull();
  expect(document.querySelector("#searoutes > #route2")).not.toBeNull();

  setEditedRoute(null);
  ViewportLayers.renderNow();
  expect(document.getElementById("route2")).toBeNull();
});

test("editing a visible route updates its path in place", () => {
  drawRoutes();
  const edited = document.getElementById("route1");
  pack.routes[0].points = [
    [0, 10, 1],
    [30, 30, 2]
  ];
  redrawRoute(pack.routes[0]);
  expect(document.getElementById("route1")).toBe(edited);
  expect(edited?.getAttribute("d")).toBe("M0,10L30,30");
});

test("the creator's temporary route renders in the selected group and never in an export", () => {
  drawRoutes();
  setTempRoute({
    group: "trails",
    points: [
      [0, 0, 1],
      [10, 10, 2]
    ]
  });
  expect(document.querySelector("#trails > #routeTemp")?.getAttribute("d")).toBe("M0,0L10,10");

  const clone = document.getElementById("map")!.cloneNode(true) as SVGSVGElement;
  ViewportLayers.renderTo(clone);
  expect(clone.querySelector("#routeTemp")).toBeNull();
  expect(clone.querySelectorAll("#routes path")).toHaveLength(3);

  setTempRoute(null);
  expect(document.getElementById("routeTemp")).toBeNull();
});

test("redraw picks up new paths and removed routes", () => {
  drawRoutes();
  pack.routes = [pack.routes[0]];
  drawRoutes();
  expect(document.querySelectorAll("#routes path")).toHaveLength(1);
  expect(getRouteBox(3)).toBeNull();

  const box = getRouteBox(1)!;
  expect(box.x).toBe(-0.7); // the course inflated by the group stroke width
  expect(box.width).toBeCloseTo(41.4);
});

test("erasing the layer keeps the groups, which carry the user's styles", () => {
  drawRoutes();
  removeRoutes();
  expect(document.querySelectorAll("#routes path")).toHaveLength(0);
  expect(document.querySelectorAll("#routes > g")).toHaveLength(3);

  ViewportLayers.renderNow();
  expect(document.querySelectorAll("#routes path")).toHaveLength(0); // invalidated: nothing to reconcile against
  drawRoutes();
  expect(document.querySelectorAll("#routes path")).toHaveLength(2);
});

test("viewport rendering leaves a disabled layer empty", () => {
  drawRoutes();
  mocks.layerOn = false;
  document.getElementById("roads")!.replaceChildren(); // the layer registry erases the content when hidden
  ViewportLayers.renderNow();
  expect(document.getElementById("route1")).toBeNull();

  mocks.layerOn = true;
  ViewportLayers.renderNow();
  expect(document.getElementById("route1")).not.toBeNull();
});

test("the tiles are told the routes of each group as one line, and the shapes in view stay for the pointer", () => {
  mocks.tiled = true;
  drawRoutes();

  expect(mocks.described.get("routes-roads")!()).toMatchObject({
    shapes: [["routes:roads", "M0,10L40,50M500,10L540,50"]],
    ops: [{ shape: "routes:roads", stroke: "#d06324", width: 0.7 }],
    hit: "stroke"
  });
  expect(mocks.described.get("routes-searoutes")!()).toBeNull(); // no route, no tiles
  expect(Array.from(document.getElementById("roads")!.children, child => child.id || child.tagName)).toEqual([
    "g",
    "route1"
  ]);

  styles.routes.groups.roads.attrs.filter = "url(#blur1)";
  expect(mocks.described.get("routes-roads")!()).toBeNull(); // a filter works on the shapes
});

test("the tiles of a group stay through a pan, a redraw and an erase of the routes", () => {
  mocks.tiled = true;
  drawRoutes();
  const tiles = document.querySelector("#roads > .tiles");

  setViewportTransform(1, -500, 0);
  ViewportLayers.renderNow();
  drawRoutes();
  expect(document.querySelector("#roads > .tiles")).toBe(tiles);
  expect(document.getElementById("roads")!.firstElementChild).toBe(tiles);
  expect(tiles!.querySelector("path")).not.toBeNull(); // the path of its clip is no route
  expect(document.querySelectorAll("#roads > path")).toHaveLength(1);

  removeRoutes();
  expect(document.querySelectorAll("#routes > g")).toHaveLength(3);
  expect(document.querySelectorAll("#routes path, #routes .tiles")).toHaveLength(0);
});

test("the route being edited or drawn is a shape over the tiles, which leave the edited one out", () => {
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  const runFrame = () =>
    vi
      .mocked(requestAnimationFrame)
      .mock.calls.splice(0)
      .forEach(([callback]) => void callback(0));
  const getTiled = () => mocks.described.get("routes-roads")!()!.shapes;
  mocks.tiled = true;
  drawRoutes();

  setEditedRoute(1);
  expect(getTiled()).toEqual([["routes:roads", "M500,10L540,50"]]);
  expect(document.getElementById("route1")!.hasAttribute("data-shaped")).toBe(true);

  setTempRoute({
    group: "roads",
    points: [
      [0, 0, 1],
      [10, 10, 2]
    ]
  });
  expect(document.getElementById("routeTemp")!.hasAttribute("data-shaped")).toBe(true);
  setTempRoute(null);

  const clone = document.getElementById("map")!.cloneNode(true) as SVGSVGElement;
  ViewportLayers.renderTo(clone);
  expect(clone.querySelector("[data-shaped]")).toBeNull(); // a file tells nothing of the editing

  mocks.settled = false; // the tiles have the route back, but do not show it yet
  setEditedRoute(null);
  expect(getTiled()).toEqual([["routes:roads", "M0,10L40,50M500,10L540,50"]]);
  runFrame();
  expect(document.getElementById("route1")!.hasAttribute("data-shaped")).toBe(true);

  mocks.settled = true;
  runFrame();
  expect(document.getElementById("route1")!.hasAttribute("data-shaped")).toBe(false);
});
