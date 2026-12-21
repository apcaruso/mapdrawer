import { Layers } from "@/components/layers";
import { getHold } from "@/components/viewport";
import type { Marker } from "@/generators/markers-generator";
import { Tiles } from "@/renderers/tiles/tiles";
import { ViewportLayers, type ViewportRenderContext } from "@/renderers/viewport/viewport-renderer";
import { isImageIcon } from "@/utils/fileUtils";
import { createEl, syncChildren } from "@/utils/nodeUtils";
import { rn } from "@/utils/numberUtils";
import { escapeHtml } from "@/utils/stringUtils";

const layer = ViewportLayers.register({ id: "markers", render: reconcileMarkers });
let editedMarker: Marker | null = null;
let visibleMarkerIds: Set<number> | null = null;
const contents = new WeakMap<Element, string>(); // what the element of a marker was filled with

const pinShapes: { [key: string]: (fill: string, stroke: string) => string } = {
  bubble: (fill: string, stroke: string) =>
    `<path d="M6,19 l9,10 L24,19" fill="${stroke}" stroke="none" /><circle cx="15" cy="15" r="10" fill="${fill}" stroke="${stroke}"/>`,
  pin: (fill: string, stroke: string) =>
    `<path d="m 15,3 c -5.5,0 -9.7,4.09 -9.7,9.3 0,6.8 9.7,17 9.7,17 0,0 9.7,-10.2 9.7,-17 C 24.7,7.09 20.5,3 15,3 Z" fill="${fill}" stroke="${stroke}"/>`,
  square: (fill: string, stroke: string) =>
    `<path d="m 20,25 -5,4 -5,-4 z" fill="${stroke}"/><path d="M 5,5 H 25 V 25 H 5 Z" fill="${fill}" stroke="${stroke}"/>`,
  squarish: (fill: string, stroke: string) =>
    `<path d="m 5,5 h 20 v 20 h -6 l -4,4 -4,-4 H 5 Z" fill="${fill}" stroke="${stroke}" />`,
  diamond: (fill: string, stroke: string) => `<path d="M 2,15 15,1 28,15 15,29 Z" fill="${fill}" stroke="${stroke}" />`,
  hex: (fill: string, stroke: string) =>
    `<path d="M 15,29 4.61,21 V 9 L 15,3 25.4,9 v 12 z" fill="${fill}" stroke="${stroke}" />`,
  hexy: (fill: string, stroke: string) =>
    `<path d="M 15,29 6,21 5,8 15,4 25,8 24,21 Z" fill="${fill}" stroke="${stroke}" />`,
  shieldy: (fill: string, stroke: string) =>
    `<path d="M 15,29 6,21 5,7 c 0,0 5,-3 10,-3 5,0 10,3 10,3 l -1,14 z" fill="${fill}" stroke="${stroke}" />`,
  shield: (fill: string, stroke: string) =>
    `<path d="M 4.6,5.2 H 25 v 6.7 A 20.3,20.4 0 0 1 15,29 20.3,20.4 0 0 1 4.6,11.9 Z" fill="${fill}" stroke="${stroke}" />`,
  pentagon: (fill: string, stroke: string) =>
    `<path d="M 4,16 9,4 h 12 l 5,12 -11,13 z" fill="${fill}" stroke="${stroke}" />`,
  heptagon: (fill: string, stroke: string) =>
    `<path d="M 15,29 6,22 4,12 10,4 h 10 l 6,8 -2,10 z" fill="${fill}" stroke="${stroke}" />`,
  circle: (fill: string, stroke: string) => `<circle cx="15" cy="15" r="11" fill="${fill}" stroke="${stroke}" />`,
  no: () => ""
};

const getPin = (shape = "bubble", fill = "#fff", stroke = "#000"): string => {
  const shapeFunction = pinShapes[shape] || pinShapes.bubble;
  return shapeFunction(fill, stroke);
};

export function setEditedMarker(marker: Marker | null): void {
  if (editedMarker && editedMarker !== marker) document.getElementById(`marker${editedMarker.i}`)?.remove(); // made anew
  editedMarker = marker;
  layer.render();
}

export const setMarkersFilter = (ids: number[] | null): void => {
  visibleMarkerIds = ids ? new Set(ids) : null;
};

export const drawMarkers = (): void => {
  TIME && console.time("drawMarkers");
  layer.render();
  TIME && console.timeEnd("drawMarkers");
};

function reconcileMarkers({ root, bounds }: ViewportRenderContext): void {
  const container = root.querySelector<SVGGElement>("#markers");
  if (!container || !Layers.isOn("markers")) return;

  const rescale = styles.markers.options.rescale;
  const anyPinned = pack.markers.some(marker => marker.pinned);
  const known = new Map(Array.from(container.children, child => [child.id, child]));
  const drawn: Element[] = [];
  let selected: Element | null = null;

  for (const marker of pack.markers) {
    const edited = root === document && marker === editedMarker;
    if (marker.hidden) continue;
    if (!edited && ((anyPinned && !marker.pinned) || (visibleMarkerIds && !visibleMarkerIds.has(marker.i)))) continue;
    const { x, y, size } = getMarkerGeometry(marker, rescale, bounds.scale);
    if (!edited && (x > bounds.x1 || y > bounds.y1 || x + size < bounds.x0 || y + size < bounds.y0)) continue;
    const element = drawMarker(marker, known.get(`marker${marker.i}`));
    const origin = `${marker.x} ${marker.y}`; // see holdSizes
    for (const [name, value] of Object.entries({ width: size, height: size, x, y, "transform-origin": origin })) {
      if (element.getAttribute(name) !== String(value)) element.setAttribute(name, String(value));
    }
    if (edited) selected = element;
    else drawn.push(element);
  }
  if (selected) drawn.push(selected);
  // markers far apart under an opacity or a filter are a browser layer each, put together on every frame
  const { opacity, filter } = styles.markers.attrs;
  if (root === document && (filter || (opacity ?? 1) < 1)) drawn.unshift(Tiles.anchor(container));
  syncChildren(container, drawn);
}

/** The element of a marker: the one there is, with its drag handlers, unless it was not made here, as in a copy */
function drawMarker(marker: Marker, known: Element | undefined): Element {
  const element = known && contents.has(known) ? known : createEl("svg", `marker${marker.i}`, { viewBox: "0 0 30 30" });
  const content = getMarkerContent(marker);
  if (contents.get(element) !== content) element.innerHTML = content;
  contents.set(element, content);
  return element;
}

function getMarkerGeometry({ x, y, size = 30 }: Marker, rescale: number, scale: number) {
  const hold = getHold(scale);
  const digits = 1 + Math.max(0, Math.ceil(Math.log10(scale))); // a tenth of a pixel at least
  const zoomSize = rn((rescale ? Math.max(rn(size / 5 + 24 / scale, 2), 1) : size) * hold, digits + 1);
  return { x: rn(x - zoomSize / 2, digits), y: rn(y - zoomSize, digits), size: zoomSize };
}

function getMarkerContent({ icon, dx = 50, dy = 50, px = 12, pin, fill, stroke }: Marker): string {
  const isExternal = isImageIcon(icon);
  return /* html */ `
      <g>${getPin(pin, fill, stroke)}</g>
      <text x="${dx}%" y="${dy}%" font-size="${px}px" >${isExternal ? "" : escapeHtml(icon)}</text>
      <image x="${dx / 2}%" y="${dy / 2}%" width="${px}px" height="${px}px" href="${isExternal ? escapeHtml(icon) : ""}" />`;
}
