import { type D3ZoomEvent, interpolateZoom, select, type ZoomView, zoom, zoomIdentity, zoomTransform } from "d3";
import { holdSizes } from "@/components/held-sizes";
import { Layers } from "@/components/layers";
import { HELD_FROM, isWindowCovered, setMapPictured, setViewportTransform, viewport } from "@/components/viewport";
import { Tiles } from "@/renderers/tiles/tiles";
import { ViewportLayers } from "@/renderers/viewport/viewport-renderer";
import { ensureEl, findEl } from "@/utils/nodeUtils";
import { rn } from "@/utils/numberUtils";

const DEFAULT_SCALE_EXTENT: [number, number] = [1, 20];
// how far a picture of the map is scaled before the map is drawn again: up until it blurs, down while its
// surroundings, which are drawn as fine as the picture, stay few
const PICTURE_REACH = { in: 4, out: 2 };
const HELD_ID = "mapHeld"; // the copies of what a zoom in flight holds still
const PAN_ID = "mapPan"; // the group around the map, which moves it
const zoomBehavior = zoom<SVGSVGElement, unknown>()
  .scaleExtent(DEFAULT_SCALE_EXTENT)
  .wheelDelta(getWheelDelta)
  .interpolate(constrainedFlight);

interface View {
  scale: number;
  x: number;
  y: number;
}

export function applyZoomBehavior(): void {
  const map = select<SVGSVGElement, unknown>("#map").call(zoomBehavior.on("zoom", onZoom).on("end", handleZoomEnd));
  keepPointerUnits(map.node());
  map.node()?.addEventListener("wheel", easeWheel, { capture: true, passive: false });
}

const EASE_MS = 60; // the time in which a turn of the wheel goes two thirds of its way
let turn: { left: number; at: { clientX: number; clientY: number }; time: number } | null = null; // still to go

/** A turn of the wheel comes as one jump: d3 is given it bit by bit, a frame at a time. A pinch follows the fingers */
export function easeWheel(event: WheelEvent): void {
  if (!event.isTrusted) return; // a bit of ours
  if (event.ctrlKey) turn = null;
  if (event.ctrlKey || options.app.performance.zoom !== "smooth") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const { clientX, clientY, deltaY, deltaMode } = event;
  const isIdle = !turn;
  const left = (turn?.left ?? 0) + deltaY * (deltaMode === 1 ? 25 : deltaMode ? 500 : 1);
  turn = { left, at: { clientX, clientY }, time: turn?.time ?? performance.now() - 16 };
  if (isIdle) requestAnimationFrame(turnBit);
}

function turnBit(time: number): void {
  if (!turn) return;
  const { left, at } = turn;
  const isLast = Math.abs(left) < 1;
  const deltaY = isLast ? left : left * (1 - Math.exp(-Math.max(time - turn.time, 1) / EASE_MS));
  Object.assign(turn, { left: left - deltaY, time });
  if (isLast) turn = null;
  else requestAnimationFrame(turnBit);
  findEl("map")?.dispatchEvent(new WheelEvent("wheel", { ...at, deltaY, cancelable: true }));
}

/** Doublings of the scale for a turn of the wheel: d3's own, and twice as many deep down, where the way is long */
function getWheelDelta({ deltaY, deltaMode, ctrlKey }: WheelEvent): number {
  const unit = deltaMode === 1 ? 0.05 : deltaMode ? 1 : 0.002;
  const pace = ctrlKey ? 10 : viewport.scale > HELD_FROM ? 2 : 1; // with ctrl it is a pinch, which follows the fingers
  return -deltaY * unit * pace;
}

let frameId: number | null = null;
let landingFrameId: number | null = null;
let pendingScaleChange = false;
let pendingPositionChange = false;
let isViewChanged = false;
let pictured: View | null = null; // the view the map on screen is drawn for, while a zoom in flight scales it
let sharpenFrameId = 0;
let scaleBarTimer = 0;
const drawnViews = new WeakMap<Element, View>(); // none for a map just loaded
const moving = new WeakMap<Element, Animation>(); // the still animations that mark elements as moving

function onZoom(event: D3ZoomEvent<SVGSVGElement, unknown>): void {
  const { k, x, y } = event.transform;

  const isScaleChanged = viewport.scale !== k;
  const isPositionChanged = viewport.x !== x || viewport.y !== y;
  if (!isScaleChanged && !isPositionChanged) return;
  isViewChanged = true;
  if (landingFrameId !== null) {
    cancelAnimationFrame(landingFrameId);
    landingFrameId = null;
  }

  setViewportTransform(k, x, y);
  Tiles.follow(); // in the same frame as the map itself

  pendingScaleChange = pendingScaleChange || isScaleChanged;
  pendingPositionChange = pendingPositionChange || isPositionChanged;
  if (frameId !== null) return;

  frameId = requestAnimationFrame(() => {
    frameId = null;
    handleZoomPerFrame();
  });
}

/** Per-frame view tracking. Keep this cheap */
function handleZoomPerFrame(isLanding = false): void {
  const didScaleChange = pendingScaleChange;
  const didPositionChange = pendingPositionChange;
  pendingScaleChange = false;
  pendingPositionChange = false;
  if (!didScaleChange && !didPositionChange && !(isLanding && pictured)) return;

  if (isLanding || !scalePicture(didScaleChange)) drawView(didScaleChange || pictured !== null);
  markMapMoving(); // a map loaded since is another element

  if (didPositionChange) Layers.draw("coordinates");

  window.updateMinimap?.();
  redrawTracedImage();
  if (!pictured && options.app.performance.viewportRedraw === "continuous") ViewportLayers.schedule();
}

/** Draw the map for the view */
function drawView(didScaleChange: boolean): void {
  dropPicture();
  const [pan, viewbox] = [getPan(), ensureEl<SVGGElement>("viewbox")];
  const [shift, scale] = [writePan(viewport), `scale(${viewport.scale})`];
  const isDeep = viewport.scale > HELD_FROM;
  pan.toggleAttribute("data-deep", isDeep);
  writeTransform(pan, isDeep ? shift : `${shift} ${scale}`);
  writeTransform(viewbox, isDeep ? scale : null);
  drawnViews.set(ensureEl<SVGSVGElement>("map"), { scale: viewport.scale, x: viewport.x, y: viewport.y });
  if (!didScaleChange) return;

  holdSizes(true);

  sharpen();
  clearTimeout(scaleBarTimer);
  scaleBarTimer = window.setTimeout(() => Layers.draw("scaleBar"), 0); // it measures itself: once the map is laid out
  if (options.map.labels.resizeOnZoom) applyLabelsZoomSize();
}

const FAR = 2 ** 16; // pixels

/**
 * A browser reads the numbers of an attribute in 24 bits: deep in the map a pan would go by half pixels. A long way is
 * written as two, a round one and the rest, which the browser adds up exactly
 */
export function writePan({ x, y }: Pick<View, "x" | "y">): string {
  const [farX, farY] = [x, y].map(way => Math.trunc(way / FAR) * FAR);
  const far = farX || farY ? `translate(${farX} ${farY}) ` : "";
  return `${far}translate(${x - farX} ${y - farY})`;
}

function writeTransform(element: Element, transform: string | null): void {
  if (transform === null) element.removeAttribute("transform");
  else if (element.getAttribute("transform") !== transform) element.setAttribute("transform", transform);
}

/**
 * The map is moved by a group around it, made here and kept out of files. Deep in the map the group pans it and the map
 * scales itself: a browser counts the tiles of a layer in the units of the first thing drawn in it, and a map unit
 * covers the screen many times over there. So the group starts with an empty drawing as large as any map, in pixels.
 * Further up it does both: were the two apart, Chromium would work out the layers again on every frame of a pan
 */
function getPan(): Element {
  const viewbox = ensureEl<SVGGElement>("viewbox");
  if (viewbox.parentElement?.id === PAN_ID) return viewbox.parentElement;
  const pan = document.createElementNS("http://www.w3.org/2000/svg", "g");
  pan.id = PAN_ID;
  viewbox.replaceWith(pan);
  pan.innerHTML = `<rect width="${2 ** 25}" height="${2 ** 25}" fill="none" pointer-events="none"/>`;
  pan.append(viewbox);
  return pan;
}

/** A copy of the map as it is drawn for the view right now, with nothing in it that is for the screen alone */
export function copyMap(): SVGSVGElement {
  landZoom();
  const copy = ensureEl<SVGSVGElement>("map").cloneNode(true) as SVGSVGElement;
  const [pan, viewbox] = [copy.querySelector(`#${PAN_ID}`), copy.querySelector("#viewbox")];
  if (!pan || !viewbox) return copy;
  const transforms = [pan, viewbox].map(group => group.getAttribute("transform")).filter(Boolean);
  if (transforms.length) viewbox.setAttribute("transform", transforms.join(" "));
  pan.replaceWith(viewbox);
  return copy;
}

/**
 * A browser keeps a layer hinted to move as it was last drawn, whatever its scale since: the map would stay as blurred
 * as the picture of it was. The hint is off for the frame the map is drawn in, so that it is drawn at its new scale
 */
function sharpen(): void {
  if (options.app.performance.zoom !== "smooth") return;
  const root = document.documentElement;
  root.setAttribute("data-zoom-landed", "");
  cancelAnimationFrame(sharpenFrameId);
  // two frames on: the first may be the one this is called before
  sharpenFrameId = requestAnimationFrame(() => {
    sharpenFrameId = requestAnimationFrame(() => root.removeAttribute("data-zoom-landed"));
  });
}

/**
 * Chromium works out the layers of the whole page again whenever a transform changes, some ms for every hundred
 * labels on screen, unless the element is animated: then it moves the layer and nothing else. A paused animation that
 * adds nothing to the transform is animation enough, and asks for no frames. Other browsers are left alone: the
 * trick is untried there
 */
function markMoving(element: Element, isOn: boolean): void {
  const mark = moving.get(element);
  if (!isOn) {
    mark?.cancel();
    moving.delete(element);
  } else if (mark?.playState !== "paused" && /Chrome\/\d/.test(navigator.userAgent)) {
    const still = { transform: ["none", "none"] };
    const animation = element.animate(still, { duration: 1000, iterations: Infinity, composite: "add" });
    animation.pause();
    moving.set(element, animation);
  }
}

/** The map and the group that moves it are marked as moving while the zoom is smooth */
export function markMapMoving(isOn = options.app.performance.zoom === "smooth"): void {
  const map = findEl("map");
  if (!map) return;
  markMoving(map, isOn);
  markMoving(getPan(), isOn);
}

/**
 * A zoom in flight scales the map already on screen, as a picture: the browser moves it without drawing anything,
 * and the map is drawn once, on landing. False when the map has to be drawn instead: a pan, which moves the map
 * itself, a picture scaled too far to be looked at, or a map window inside the browser's, which the picture would
 * spill out of
 */
function scalePicture(didScaleChange: boolean): boolean {
  if (options.app.performance.zoom !== "smooth" || !isWindowCovered() || !(pictured || didScaleChange)) return false;
  const map = ensureEl<SVGSVGElement>("map");
  const drawn = pictured ?? drawnViews.get(map) ?? { scale: 1, x: 0, y: 0 };
  const stretch = viewport.scale / drawn.scale;
  if (stretch > PICTURE_REACH.in || stretch < 1 / PICTURE_REACH.out) return false;

  if (!pictured) holdOverlays(map);
  pictured = drawn;
  setMapPictured(true);

  const [x, y] = [viewport.x - stretch * drawn.x, viewport.y - stretch * drawn.y];
  map.style.transform = `translate(${x}px, ${y}px) scale(${stretch})`;
  if (didScaleChange) holdSizes(false);
  return true;
}

/**
 * What is not part of the map stays where it is on screen: copies of it are shown above the map, and the page hides
 * the originals (and fades the vignette, which covers the screen) while the mark is on. Scaled back inside the map
 * instead, their text would be laid out and drawn again on every frame
 */
function holdOverlays(map: SVGSVGElement): void {
  const held = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  held.id = HELD_ID;
  for (const name of ["width", "height", "filter"]) {
    const value = map.getAttribute(name);
    if (value !== null) held.setAttribute(name, value);
  }
  for (const overlay of getOverlays(map)) {
    if (overlay.id !== "vignette" && overlay.firstElementChild) held.append(overlay.cloneNode(true));
  }
  for (const copy of held.querySelectorAll("[id]")) copy.removeAttribute("id"); // the originals keep their names
  findEl(HELD_ID)?.remove();
  map.after(held);
  document.documentElement.setAttribute("data-map-pictured", "");
}

function dropPicture(): void {
  if (!pictured) return;
  pictured = null;
  setMapPictured(false);

  const map = ensureEl<SVGSVGElement>("map");
  map.style.removeProperty("transform");
  if (!map.getAttribute("style")) map.removeAttribute("style");
  findEl(HELD_ID)?.remove();
  document.documentElement.removeAttribute("data-map-pictured");
}

const getOverlays = (map: SVGSVGElement) =>
  map.querySelectorAll<SVGElement>(`:scope > :not(defs, #viewbox, #${PAN_ID})`);

/** d3 finds the pointer through the map element: the answer stays in screen units while the element is scaled */
function keepPointerUnits(map: SVGSVGElement | null): void {
  if (!map?.getScreenCTM) return;
  map.getScreenCTM = () => {
    const matrix = SVGSVGElement.prototype.getScreenCTM.call(map);
    if (!pictured || !matrix) return matrix;
    const stretch = viewport.scale / pictured.scale;
    const unscaled = map.createSVGMatrix().scale(1 / stretch);
    return matrix.multiply(unscaled.translate(stretch * pictured.x - viewport.x, stretch * pictured.y - viewport.y));
  };
}

/** Draw the map for the view right now: a copy of the map must not catch it scaled */
export function landZoom(): void {
  if (pictured) drawView(true);
}

/**
 * A gesture has ended. After the wheel, the landing of a flight waits for the next frame: steps held up by a slow
 * frame reach the page there, after d3 has given the gesture up, and they keep the flight going
 */
function handleZoomEnd(event: D3ZoomEvent<SVGSVGElement, unknown>): void {
  if (!isViewChanged) return;
  if (pictured && event.sourceEvent?.type === "wheel") landingFrameId ??= requestAnimationFrame(land);
  else land();
}

/** Rewrite map content once zoom gesture settles */
function land(): void {
  landingFrameId = null;
  isViewChanged = false;

  if (frameId !== null) {
    cancelAnimationFrame(frameId);
    frameId = null;
  }
  handleZoomPerFrame(true);

  invokeActiveZooming();
}

/** Mirror the map transform onto the heightmap tracing canvas */
function redrawTracedImage(): void {
  if (customization !== 1) return;
  const canvas = findEl<HTMLCanvasElement>("canvas");
  if (!canvas || canvas.style.opacity === "0") return;
  const image = findEl<HTMLImageElement>("imageToConvert");
  const context = image && canvas.getContext("2d");
  if (!context) return;

  context.clearRect(0, 0, canvas.width, canvas.height);
  context.setTransform(viewport.scale, 0, 0, viewport.scale, viewport.x, viewport.y);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
}

function applyLabelsZoomSize(): void {
  const fontSize = Math.max(Math.round(((100 + 100 / viewport.scale) / 2) * 100) / 100, 1);
  select("#labels").attr("font-size", `${fontSize}px`);
}

export function invokeActiveZooming(): void {
  if (options.map.labels.resizeOnZoom) applyLabelsZoomSize();
  ViewportLayers.renderNow();

  const statesHalo = select<SVGGElement, unknown>("#statesHalo");
  if (!customization && options.app.performance.stateHalos && !statesHalo.node()?.hasAttribute("data-tiles")) {
    const desired = styles.states.statesHalo.options.width;
    const haloSize = rn(desired / viewport.scale ** 0.8, 2);
    statesHalo.attr("stroke-width", haloSize).style("display", haloSize > 0.1 ? "block" : "none");
  }
}

/** Zoom to a specific point, centred where the extents allow */
export function zoomTo(x: number, y: number, z = 8, duration = 2000): void {
  const [min, max] = zoomBehavior.scaleExtent();
  const k = Math.min(Math.max(z, min), max);
  const transform = constrainTransform(
    zoomIdentity.translate(x * -k + viewport.width / 2, y * -k + viewport.height / 2).scale(k)
  );
  const selection = select<SVGSVGElement, unknown>("#map");

  if (duration) selection.transition().duration(duration).call(zoomBehavior.transform, transform);
  else zoomBehavior.transform(selection, transform);
}

/** Pull a transform inside the scale and translate extents: d3 does this for gestures, not for `transform` */
function constrainTransform(transform: ReturnType<typeof zoomIdentity.scale>) {
  return zoomBehavior.constrain()(
    transform,
    [
      [0, 0],
      [viewport.width, viewport.height]
    ],
    zoomBehavior.translateExtent()
  );
}

/** d3 plans a fly-over between two views that dips below the cover scale; keep every frame inside the extents */
function constrainedFlight(a: ZoomView, b: ZoomView) {
  const flight = interpolateZoom(a, b);
  const constrained = (t: number) => constrainView(flight(t));
  constrained.duration = flight.duration;
  return constrained;
}

/** A view is the map point under the viewport centre and the viewport's longer side in map units */
function constrainView([cx, cy, span]: ZoomView): ZoomView {
  const { width, height } = viewport;
  const side = Math.max(width, height);
  const [min, max] = zoomBehavior.scaleExtent();
  const k = Math.min(Math.max(side / span, min), max);
  const { x, y } = constrainTransform(zoomIdentity.translate(width / 2 - cx * k, height / 2 - cy * k).scale(k));
  return [(width / 2 - x) / k, (height / 2 - y) / k, side / k];
}

/** Reset zoom to the initial view: the map origin at the smallest scale the extents allow */
export function resetZoom(duration = 1000): void {
  const [min] = zoomBehavior.scaleExtent();
  const transform = zoomIdentity.scale(min);
  const selection = select<SVGSVGElement, unknown>("#map");

  if (duration) selection.transition().duration(duration).call(zoomBehavior.transform, transform);
  else zoomBehavior.transform(selection, transform); // no transition: the caller redraws right after
}

export function panMap(x: number, y: number): void {
  zoomBehavior.translateBy(select<SVGSVGElement, unknown>("#map"), x, y);
}

export function setMapZoom(value: number): void {
  zoomBehavior.scaleTo(select<SVGSVGElement, unknown>("#map"), value);
}

export function changeMapZoom(factor: number): void {
  zoomBehavior.scaleBy(select<SVGSVGElement, unknown>("#map"), factor);
}

export function setZoomExtent(min: number, max: number): void {
  zoomBehavior.scaleExtent([min, max]);
}

/**
 * Pull the current view back inside the extents. d3 applies them to gestures only, so a scale or a
 * translate that a new viewport or a new map has put out of bounds stays there until asked
 */
export function constrainZoom(): void {
  const node = findEl<SVGSVGElement>("map");
  if (!node || !("__zoom" in node)) return; // no zoom behavior on the element yet
  zoomBehavior.scaleTo(select<SVGSVGElement, unknown>(node), zoomTransform(node).k);
}

export function setTranslateExtent(x0: number, y0: number, x1: number, y1: number): void {
  zoomBehavior.translateExtent([
    [x0, y0],
    [x1, y1]
  ]);
}

type ZoomTo = typeof zoomTo;
type ResetZoom = typeof resetZoom;
type InvokeActiveZooming = typeof invokeActiveZooming;

declare global {
  // biome-ignore lint/suspicious/noRedeclare: the bridges registered just below
  var zoomTo: ZoomTo;
  // biome-ignore lint/suspicious/noRedeclare: the bridges registered just below
  var resetZoom: ResetZoom;
  // biome-ignore lint/suspicious/noRedeclare: the bridges registered just below
  var invokeActiveZooming: InvokeActiveZooming;
}

// Bridges for classic public/ code. These take numbers only, never a selection: the behavior is
// d3 v7 while `public/` still speaks the global d3 v5, and the two must not meet.
window.zoomTo = zoomTo;
window.setZoomExtent = setZoomExtent;
window.setTranslateExtent = setTranslateExtent;
window.resetZoom = resetZoom;
window.invokeActiveZooming = invokeActiveZooming;
window.setMapZoom = setMapZoom;
