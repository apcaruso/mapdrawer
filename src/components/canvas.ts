import { select } from "d3";
import { Layers } from "@/components/layers";
import { isWindowCovered, setViewportSize, viewport } from "@/components/viewport";
import { constrainZoom, setTranslateExtent, setZoomExtent } from "@/components/zoom";
import { fitLegendBox } from "@/renderers/draw-legend";
import { ViewportLayers } from "@/renderers/viewport/viewport-renderer";
import { findEl } from "@/utils/nodeUtils";
import { getMetersInMapUnit } from "@/utils/unitUtils";

/** Resize everything that covers the whole map to the graph extent */
export function applyGraphSize(): void {
  const { width, height } = options.map.graph;

  const cover = (selector: string, child: string) =>
    select(selector).selectAll(child).attr("x", 0).attr("y", 0).attr("width", width).attr("height", height);

  cover("#landmass", "rect");
  cover("#oceanPattern", "rect");
  cover("#oceanLayers", "rect");
  cover("#fogging", "rect");
  select("#deftemp").select("mask#fog > rect").attr("width", width).attr("height", height);
  select("#deftemp").select("mask#water > rect").attr("width", width).attr("height", height);
}

const MIN_DEEPEST_ZOOM = 20;
const MAX_MAP_PIXELS = 2 ** 23; // a browser draws with numbers of 24 bits: a map wider than this on screen trembles

/** How far a map is zoomed in: down to a metre a pixel, where a house is some pixels wide */
export function getDeepestZoom(): number {
  const { width, height } = options.map.graph;
  const deepest = Math.min(getMetersInMapUnit(), MAX_MAP_PIXELS / Math.max(width, height));
  return Math.max(MIN_DEEPEST_ZOOM, Math.floor(deepest));
}

/**
 * The zoom floor is the scale at which the map covers the viewport, derived from the two of them:
 * a map larger than the window zooms out until it fits, a smaller one in until it covers. It is
 * also what the panel shows, so the control never claims a limit the canvas does not enforce.
 * Rounded up, so the rounding itself cannot leave a hairline of canvas at the edge
 */
export function applyZoomExtent(): void {
  const { width, height } = options.map.graph;
  const cover = Math.ceil(Math.max(viewport.width / width, viewport.height / height) * 1000) / 1000;

  Options.set(o => (o.app.zoomExtent.min = cover));
  const deepest = options.app.zoomExtent.max ?? getDeepestZoom();
  for (const [id, value] of Object.entries({ zoomExtentMin: cover, zoomExtentMax: deepest })) {
    const input = findEl<HTMLInputElement>(id);
    if (input) input.value = String(value);
  }

  setZoomExtent(cover, deepest);
  constrainZoom(); // d3 applies a new extent to gestures only; the current view has to be pulled in
}

/** Set the map window on screen and re-fit everything drawn in screen space */
export function setViewport(width: number, height: number): void {
  setViewportSize(width, height);
  select("#map").attr("width", viewport.width).attr("height", viewport.height);
  document.documentElement.toggleAttribute("data-window-covered", isWindowCovered());

  setTranslateExtent(0, 0, options.map.graph.width, options.map.graph.height);
  applyZoomExtent();

  const showViewport = (id: string, value: number) => {
    const input = findEl<HTMLInputElement>(id);
    if (input) input.value = String(value);
  };
  showViewport("viewportWidth", viewport.width);
  showViewport("viewportHeight", viewport.height);

  Layers.draw("scaleBar");
  fitLegendBox();
  ViewportLayers.schedule(); // a larger window shows parts of the map nothing was drawn for
}

/**
 * The viewport a map opens at, and the one a window resize settles on: the size the user set if
 * they set one, otherwise the whole browser window. The extent does not bound it - a map smaller
 * than the window is scaled up to cover it, never letterboxed
 */
export function fitMapToScreen(): void {
  const kept = options.app.viewport;
  const wanted = kept ?? { width: window.innerWidth, height: window.innerHeight };

  // a hidden or headless tab reports no size, which would collapse the viewport
  const width = wanted.width > 0 ? wanted.width : options.map.graph.width;
  const height = wanted.height > 0 ? wanted.height : options.map.graph.height;
  setViewport(width, height);
}
