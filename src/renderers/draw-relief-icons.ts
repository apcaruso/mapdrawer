import { Layers } from "@/components/layers";
import { tip } from "@/components/tooltips";
import { getHold, viewport } from "@/components/viewport";
import type { ReliefIcon } from "@/generators/relief-generator";
import { getReliefTiles, type ReliefTile } from "@/renderers/relief-tiles";
import { type Drawing, readSymbol } from "@/renderers/tiles/symbol-drawing";
import { type SurfaceParams, Tiles } from "@/renderers/tiles/tiles";
import { Scene, ViewportLayers, type ViewportRenderContext } from "@/renderers/viewport/viewport-renderer";
import { rn } from "@/utils/numberUtils";

interface ReliefSceneIcon {
  id: string;
  data: ReliefIcon;
}

const scene = new Scene<ReliefSceneIcon>();
const layer = ViewportLayers.register({ id: "relief", render: reconcileRelief, isRaster: true });
let frameId: number | null = null;

// On screen the icons are images: thousands of symbol instances, each its own transform and clip, made every repaint
// of the page slow, a mouse move included. They are tiles painted by workers, or, where those cannot be, SVG images
// of a part of the map each: those cover the whole map, so moving the view rebuilds none, and an edit rebuilds the
// ones it touches. The relief editor and exports get the icons as elements
const SURFACE = "relief";
const drawings = new WeakMap<Element, Drawing | undefined>(); // of the symbols read so far
let isEditing = false;
let inTiles = false; // the tile engine shows the icons
let tiles = new Map<string, { image: SVGImageElement; url: string }>(); // by what the tile shows
let stale = true; // the icons changed since the tiles were made

/** the icons can be edited only where they show */
export function showReliefIcons(): void {
  if (styles.relief.options.look !== "icons") {
    styles.relief.options.look = "icons";
    tip("The relief is now shown by icons. Style > Relief brings the shaded terrain back", false, "info", 6000);
    Layers.draw("relief");
  }
  Layers.show("relief");
}

/** individual icon elements while the relief editor works on them, images otherwise */
export function setReliefEditing(editing: boolean): void {
  if (isEditing === editing) return;
  isEditing = editing;
  stale = true;
  layer.render();
}

export const drawReliefIcons = (): void => {
  TIME && console.time("drawReliefIcons");
  if (!pack.relief?.length) Relief.generate();
  scene.replace(pack.relief.map((data, i) => ({ id: String(i), data })));
  stale = true;
  layer.render();
  TIME && console.timeEnd("drawReliefIcons");
};

export const redrawRelief = (): void => {
  if (frameId !== null) return;
  frameId = requestAnimationFrame(() => {
    frameId = null;
    Layers.draw("relief");
  });
};

export const getSceneReliefIcon = (id: string): ReliefIcon | undefined => scene.get(id)?.data;

/** the icon drawn on top at a map point: as images, the icons cannot be clicked themselves */
export function findReliefIconAt(x: number, y: number): string | undefined {
  if (isEditing || !scene.valid || !Layers.isOn("relief")) return undefined;
  const hold = getHold(viewport.scale);
  let found: string | undefined;
  for (const { id, data } of scene.values()) {
    const half = data.s / 2;
    const reach = Math.max(Math.abs(x - data.x - half), Math.abs(y - data.y - half));
    if (reach <= half * hold) found = id; // later is on top
  }
  return found;
}

export function removeReliefIcons(): void {
  if (!scene.valid) return;
  scene.invalidate();
  hideTiles();
  document.querySelector("#terrain")?.replaceChildren();
  releaseTiles();
}

function reconcileRelief(context: ViewportRenderContext): void {
  const terrain = context.root.querySelector("#terrain");
  if (!terrain || styles.relief.options.look !== "icons") return;
  const onScreen = context.root === document;
  if (onScreen && (isEditing || !scene.valid || !Layers.isOn("relief"))) {
    hideTiles();
    releaseTiles();
  }
  if (!scene.valid || !Layers.isOn("relief")) return void terrain.replaceChildren();
  if (onScreen && !isEditing) return void (showInTiles(terrain) || showAsTiles(terrain));

  const { x0, y0, x1, y1, scale } = context.bounds;
  const isHeld = onScreen || getHold(scale) < 1; // see holdSizes
  const markup: string[] = [];
  for (const { id, data } of scene.values()) {
    const { icon, x, y, s } = data;
    if (x > x1 || y > y1 || x + s < x0 || y + s < y0) continue;
    const origin = isHeld ? ` transform-origin="${rn(x + s / 2, 2)} ${rn(y + s / 2, 2)}"` : "";
    markup.push(`<use href="#${icon}" data-id="${id}" x="${x}" y="${y}" width="${s}" height="${s}"${origin}/>`);
  }
  terrain.innerHTML = markup.join("");
}

/** hand the icons to the tile engine. False when it cannot show them: a symbol it cannot draw, or tiles are off */
function showInTiles(terrain: Element): boolean {
  const wasShown = inTiles;
  if (!stale && !Tiles.isStale()) return inTiles;
  inTiles = Tiles.show(SURFACE, "relief", () => describeRelief(terrain));
  if (!inTiles) {
    if (wasShown) stale = true; // the images take over
    return false;
  }
  terrain.replaceChildren();
  releaseTiles();
  stale = false;
  return true;
}

function hideTiles(): void {
  Tiles.hide(SURFACE);
  inTiles = false;
}

function describeRelief(group: Element): SurfaceParams | null {
  const symbols: string[] = [];
  const indexes = new Map<string, number>();
  const icons = Array.from(scene.values(), ({ data }) => data);
  const places = new Float64Array(icons.length * 4);
  for (const [index, { icon, x, y, s }] of icons.entries()) {
    if (!indexes.has(icon)) indexes.set(icon, symbols.push(icon) - 1);
    places.set([indexes.get(icon)!, x, y, s], index * 4);
  }

  const drawn: [string, Drawing][] = [];
  for (const id of symbols) {
    const symbol = document.getElementById(id);
    if (!symbol) continue; // nothing is drawn for it, as SVG draws nothing
    if (!drawings.has(symbol)) drawings.set(symbol, readSymbol(symbol));
    const drawing = drawings.get(symbol);
    if (!drawing) return null;
    drawn.push([id, drawing]);
  }
  return { group, shapes: [[SURFACE, { symbols, places }]], symbols: drawn, ops: [{ icons: SURFACE }] };
}

function showAsTiles(terrain: Element): void {
  const intact = [...tiles.values()].every(({ image }) => image.parentNode === terrain);
  if (!stale && intact) return;
  if (!intact) releaseTiles(); // the layer was emptied from outside
  stale = false;

  const symbols = new Map<string, string>();
  const getSymbol = (icon: string) => {
    if (!symbols.has(icon)) symbols.set(icon, document.getElementById(icon)?.outerHTML ?? "");
    return symbols.get(icon)!;
  };

  const next: typeof tiles = new Map();
  const created: SVGImageElement[] = [];
  let previous: SVGImageElement | null = null;
  const icons = Array.from(scene.values(), ({ data }) => data);
  for (const tile of getReliefTiles(icons)) {
    const box = clipToMap(tile);
    if (!box) continue;
    const key = `${box.x} ${box.y} ${box.width} ${box.height} ${getDigest(tile.icons)}`;

    let entry = tiles.get(key);
    const isInOrder = entry && (!previous || previous.compareDocumentPosition(entry.image) & 4); // 4: follows it
    if (!entry) {
      const defs = [...new Set(tile.icons.map(({ icon }) => icon))].map(getSymbol).join("");
      const uses = tile.icons.map(
        ({ icon, x, y, s }) => `<use href="#${icon}" x="${x}" y="${y}" width="${s}" height="${s}"/>`
      );
      entry = createTile(box, `<defs>${defs}</defs>${uses.join("")}`);
      created.push(entry.image);
    }
    if (!isInOrder) {
      if (previous) previous.after(entry.image);
      else terrain.prepend(entry.image);
    }
    next.set(key, entry);
    previous = entry.image;
  }

  // what a new tile replaces stays until that tile is decoded, so the icons never blink
  const kept = new Set([...next.values()].map(({ image }) => image as Element));
  const replaced = [...terrain.children].filter(element => !kept.has(element));
  const urls = [...tiles].filter(([key]) => !next.has(key)).map(([, { url }]) => url);
  tiles = next;
  const decoded = created.map(
    image =>
      new Promise(resolve => {
        image.addEventListener("load", resolve, { once: true });
        image.addEventListener("error", resolve, { once: true });
      })
  );
  const drop = () => {
    for (const element of replaced) element.remove();
    for (const url of urls) URL.revokeObjectURL(url);
  };
  if (decoded.length) Promise.all(decoded).then(drop);
  else drop();
}

const float = new Float64Array(1);
const bits = new Uint32Array(float.buffer);
const iconCodes = new Map<string, number>();

/** what a tile shows, as two hashes of its icons: far cheaper to compare than the markup of every tile */
function getDigest(icons: readonly ReliefIcon[]): string {
  let [a, b] = [0x811c9dc5, 0x9e3779b9];
  const mix = (value: number) => {
    float[0] = value;
    a = Math.imul(a ^ bits[0], 0x01000193);
    a = Math.imul(a ^ bits[1], 0x01000193);
    b = Math.imul((b << 5) | (b >>> 27), 0x85ebca6b) ^ bits[0];
    b = Math.imul((b << 5) | (b >>> 27), 0xc2b2ae35) ^ bits[1];
  };
  for (const { icon, x, y, s } of icons) {
    if (!iconCodes.has(icon)) iconCodes.set(icon, iconCodes.size + 1);
    mix(iconCodes.get(icon)!);
    mix(x);
    mix(y);
    mix(s);
  }
  return `${icons.length} ${a >>> 0} ${b >>> 0}`;
}

/** the part of a tile on the map: an icon reaching over the edge is cut there */
function clipToMap(tile: ReliefTile): { x: number; y: number; width: number; height: number } | null {
  const x = Math.max(tile.x, 0);
  const y = Math.max(tile.y, 0);
  const width = Math.min(tile.x + tile.width, options.map.graph.width) - x;
  const height = Math.min(tile.y + tile.height, options.map.graph.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function createTile(
  { x, y, width, height }: { x: number; y: number; width: number; height: number },
  content: string
): { image: SVGImageElement; url: string } {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">${content}</svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  const image = document.createElementNS("http://www.w3.org/2000/svg", "image");
  // clicks go to the rivers and lakes beneath; an icon is found by findReliefIconAt
  for (const [name, value] of Object.entries({ href: url, x, y, width, height, "pointer-events": "none" }))
    image.setAttribute(name, String(value));
  return { image, url };
}

function releaseTiles(): void {
  for (const { url } of tiles.values()) URL.revokeObjectURL(url);
  tiles = new Map();
  stale = true;
}
