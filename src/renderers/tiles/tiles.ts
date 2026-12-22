// The tile engine. The layers handed to it are painted by workers into one mosaic of the map, and the mosaic is shown on
// a canvas under the page's own map: zooming and panning then only move pictures around. Each zoom level has its own
// tiles, twice as fine as the one below; coarser ones show wherever finer ones are not painted yet
import { type LayerId, Layers } from "@/components/layers";
import { getHold, viewport } from "@/components/viewport";
import { Styles } from "@/generators/styles";
import { getLandShapes } from "@/renderers/draw-landmass";
import { ViewportLayers } from "@/renderers/viewport/viewport-renderer";
import { getCityBox, isCity } from "./city-painter";
import { getCountryChange, isCountryside } from "./countryside";
import { readEffects } from "./group-effects";
import { getIconsBox, getIconsChange, isIconList, isSameIcons } from "./icon-list";
import { createMapScreen, type MapScreen, type Placed } from "./map-screen";
import { BEND_REACH, getPath, getPullsChange, isNaturalShape, isSameNatural } from "./natural-shape";
import { type Box, getBox, getChangedBox, intersects, pad, shift, union } from "./path-geometry";
import { getReliefChange, isReliefField } from "./relief-field";
import type { Drawing } from "./symbol-drawing";
import {
  getDensity,
  getLevel,
  getSpan,
  getTileBox,
  getTileKey,
  getTiles,
  isPainting,
  type MapSize,
  type Tile
} from "./tile-grid";
import { getCastReach, getLineReach, type PaintOp, type Sheet } from "./tile-painter";
import type { Shape, TileMessage, TileReply } from "./tile-worker";
import { FARTHEST } from "./waterfront";

export interface SurfaceParams {
  group: Element; // the layer group the tiles show
  shapes: Iterable<readonly [id: string, shape: Shape]>; // the outlines and icons the ops name
  symbols?: Iterable<readonly [id: string, drawing: Drawing]>; // what the icons draw; the same object while it is
  ops: PaintOp[];
  under?: Sheet[]; // sheets of their own, laid under the ops
  masked?: boolean; // the ops carry the mask of the group, or of its layer
  from?: number; // the first level that shows anything: nothing is painted before
  getOpacity?: () => number; // beside the one of its style: what else the map shows may tell it
  hit?: "stroke" | "fill"; // the shapes stay in the group, unseen, for the pointer to find: by their outline or inside
  drawShapes?: (group: Element) => void; // the same picture as SVG shapes, for a file; not for shapes that stay
}

/** What a layer shows as tiles under its current style: null for nothing, a group that has to be drawn as shapes */
type Describe = () => SurfaceParams | Element | null;

interface TileState extends Tile {
  key: string;
  box: Box;
  wanted: number; // the version of the mosaic the tile has to show
  shown: number; // the one it shows, -1 before its first paint
  pending: number; // the one being painted, -1 for none
  picture: unknown; // on the screen, null when nothing is there
  arrived: { bitmap: ImageBitmap | null; version: number } | null; // painted, not yet on the graphics card
  since: number; // when it was first shown
  seen: number; // the last frame that asked for it
}

interface FlatOp {
  key: string;
  shape?: string;
  dx: number;
  dy: number;
  reach: number; // how far from the shape the op paints
  isDashed: boolean; // a change of an outline shows all along it
  from: number; // the first level that shows anything of it
}

/** A group shown as tiles */
interface Member {
  id: string;
  layer: LayerId;
  describe: Describe;
  params: SurfaceParams;
}

/** A group drawn as shapes for its style */
interface Declined {
  layer: LayerId;
  describe: Describe;
  group: Element | null;
}

interface PoolWorker {
  worker: Worker;
  job: { id: number; tile: TileState; version: number } | null;
}

/** the layers shown as tiles: drawn again when tiles are turned on or off */
export const TILED_LAYERS: LayerId[] = [
  "ocean",
  "landmass",
  "texture",
  "heightmap",
  "countryside",
  "cities",
  "coastline",
  "borders",
  "relief",
  "rivers",
  "biomes",
  "religions",
  "cultures",
  "states",
  "provinces",
  "routes",
  "lakes",
  "ice"
];
const GROUND: LayerId[] = ["ocean", "landmass", "heightmap", "biomes"]; // solid: drawn as shapes they hide the tiles

const TILE_MARKS = ["data-tiles", "data-tiles-hit"]; // what a group shown as tiles is told by
const BASE_LEVEL = 0; // the whole map, always kept
const BACKDROP = 3; // levels under the one in view: a few tiles that show wherever the view gets to first
const FINER = 2; // levels over it that still show as the view is zoomed out
const SHOWN_AT = 1.6; // tiles show from half their density up to it: their lines are sized for a scale in between
const FADE_MS = 160; // a finer tile comes up over a coarser one
const LOAD_MS = 5; // of a frame, for new pictures on their way to the graphics card
const STILL_MS = 120; // without a change of the scale: the tiles around the view are painted too
const KEPT_TILES = 160; // a megabyte each
const SLOW_COARSER = 1.5; // pixels of the page in one of a map drawn by the processor, as long as it moves
const EVERYWHERE = "everywhere";
type Change = { box: Box | typeof EVERYWHERE; from: number };

const shapes = new Map<string, { d: Shape; bounds?: { box: Box | null | undefined } }>();
const symbols = new Map<string, Drawing>();
const members = new Map<string, Member>();
const declined = new Map<string, Declined>();
const tiles = new Map<string, TileState>();
let sheets: Sheet[] = []; // the mosaic: what the workers paint, from the bottom up
let ops: FlatOp[] = [];
let floor: Element | null = null; // the lowest group of the ground drawn as shapes: what lies over it is shapes, too
let isDirty = false; // the sheets have to be put together again
let version = 0;
let painted = ""; // the size of the map the tiles are of, and the pixel ratio of the screen
let pool: PoolWorker[] | null = null;
let jobs = 0;
let screen: MapScreen | null = null;
let canvas: HTMLCanvasElement | null = null;
let frame = 0;
let frames = 0;
let viewScale = 0;
let scaledAt = 0; // when the scale last changed
let movedAt = 0; // when the view last did
let viewAt = "";
let stillTimer = 0;
let wanted: TileState[] = []; // the tiles the view asks for, the ones needed most first
let broken = false; // no worker or canvas to be had: every layer is drawn as shapes from then on
let drawnOn: boolean | null = null; // whether tiles were on at the last draw
let isListening = false;
let isBaseNew = false; // the whole map shows something new
const listeners = new Set<() => void>(); // told of it

const isSupported = (): boolean =>
  typeof Worker === "function" && typeof OffscreenCanvas === "function" && typeof Path2D === "function";

/** Whether layers are shown as tiles: off in the heightmap editor, which works on the shapes */
function isOn(): boolean {
  return !broken && isSupported() && options.app.performance.tiles && customization !== 1;
}

/** Whether a layer shown as tiles hides what is drawn over it as shapes, or the other way round */
const isOver = (element: Element, other: Element): boolean =>
  Boolean(other.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);

/** Show a layer as tiles. False when it cannot be: the caller then draws it as shapes */
function show(id: string, layer: LayerId, describe: Describe): boolean {
  listen();
  drawnOn = isOn();
  const params = drawnOn ? describe() : null;
  const group = params && ("group" in params ? params.group : params);
  const isShown =
    params !== null &&
    "group" in params &&
    readEffects(params.group, params.masked) !== undefined &&
    !(floor && isOver(params.group, floor));
  if (!isShown) {
    hide(id);
    if (drawnOn) declined.set(id, { layer, describe, group });
    return false;
  }
  declined.delete(id);

  const known = members.get(id);
  if (known && known.params.group !== params.group) hide(id);
  const drawn: [string, Drawing][] = [];
  for (const [key, drawing] of params.symbols ?? []) {
    if (symbols.get(key) === drawing) continue;
    if (symbols.has(key)) invalidate({ box: EVERYWHERE, from: BASE_LEVEL }); // another drawing: rare
    symbols.set(key, drawing);
    drawn.push([key, drawing]);
  }
  if (drawn.length) broadcast({ type: "symbols", symbols: drawn });
  tell(params.shapes);

  members.set(id, { id, layer, describe, params });
  params.group.setAttribute("data-tiles", "");
  if (params.hit) params.group.setAttribute("data-tiles-hit", params.hit);
  else params.group.removeAttribute("data-tiles-hit");
  refresh();
  return true;
}

/** Stop showing a layer as tiles */
function hide(id: string): void {
  if (declined.delete(id)) refresh();
  const member = members.get(id);
  if (!member) return;
  members.delete(id);
  for (const name of TILE_MARKS) member.params.group.removeAttribute(name);
  refresh();
}

/** The mosaic is put together again at the next frame */
function refresh(): void {
  isDirty = true;
  request();
}

/** tell the workers of the shapes they do not know as they are */
function tell(given: Iterable<readonly [string, Shape]>): void {
  const sent: [string, Shape][] = [];
  for (const [key, d] of given) {
    if (isSameShape(shapes.get(key)?.d, d)) continue;
    sent.push([key, d]);
    setShapeData(key, d);
  }
  if (sent.length) broadcast({ type: "shapes", shapes: sent });
}

/** A shape changed on its own: the tiles of every layer that fills it follow */
function setShape(key: string, d: Shape): void {
  if (!shapes.has(key)) return;
  tell([[key, d]]);
  request();
}

const isSameShape = (a: Shape | undefined, b: Shape): boolean =>
  a === b ||
  (isIconList(a) && isIconList(b) && isSameIcons(a, b)) ||
  (isNaturalShape(a) && isNaturalShape(b) && isSameNatural(a, b)) ||
  (isCountryside(a) && isCountryside(b) && getCountryChange(a, b) === null) ||
  (isCity(a) && isCity(b) && a.key === b.key);

/** where a shape shows another picture than before; undefined: that cannot be told, or is everywhere */
function getShapeChange(before: Shape, after: Shape, isWhole: boolean): Box | null | undefined {
  if (isIconList(before)) return isIconList(after) ? getIconsChange(before, after) : undefined;
  if (isCountryside(before)) return isCountryside(after) ? getCountryChange(before, after) : undefined;
  if (isCity(before)) return isCity(after) ? union(getCityBox(before), getCityBox(after)) : undefined;
  if (isReliefField(before)) return isReliefField(after) ? getReliefChange(before, after) : undefined;
  if (isIconList(after) || isCountryside(after) || isCity(after) || isReliefField(after)) return undefined;
  if (isNaturalShape(before) !== isNaturalShape(after)) return undefined;
  const change = getChangedBox(getPath(before)!, getPath(after)!, isWhole);
  if (change === undefined || !isNaturalShape(before) || !isNaturalShape(after)) return change;
  return union(change && pad(change, BEND_REACH + FARTHEST), getPullsChange(before, after));
}

function setShapeData(key: string, d: Shape): void {
  const known = shapes.get(key);
  if (known) {
    const changes = new Map<boolean, Box | null | undefined>(); // where the shape changed, and its dashed lines
    for (const op of ops) {
      if (op.shape !== key) continue;
      if (!changes.has(op.isDashed)) changes.set(op.isDashed, getShapeChange(known.d, d, op.isDashed));
      invalidate(getPainted(op, changes.get(op.isDashed)));
    }
  }
  shapes.set(key, { d });
}

/** where an op paints what lies in the box, null for nowhere; undefined is everywhere */
const getPainted = ({ dx, dy, reach, from }: FlatOp, box: Box | null | undefined): Change | null =>
  box === null ? null : { box: box ? pad(shift(box, dx, dy), reach) : EVERYWHERE, from };

function invalidate(change: Change | null): void {
  if (!change) return;
  version++;
  const isNeeded = new Set(wanted);
  for (const tile of [...tiles.values()]) {
    if (tile.level < change.from || (change.box !== EVERYWHERE && !isPainting(tile, change.box))) continue;
    if (isNeeded.has(tile)) tile.wanted = version;
    else discard(tile); // left from another view
  }
  request();
}

/** The style of the layers changed: a layer that paints its colours into the tiles repaints, or goes back to shapes */
function restyle(): void {
  refresh();
  for (const { id, layer, describe } of [...members.values()]) {
    if (members.get(id)?.describe !== describe) continue; // drawn again meanwhile
    if (!show(id, layer, describe)) Layers.draw(layer);
  }
  for (const [id, { layer, describe }] of [...declined]) {
    if (declined.get(id)?.describe === describe && describe()) Layers.draw(layer); // its style may allow tiles again
  }
}

/** a layer turned off is told no more of; one moved lies elsewhere in the mosaic */
function followLayers(): void {
  for (const { id, layer } of [...members.values()]) if (!Layers.isOn(layer)) hide(id);
  refresh();
}

function listen(): void {
  if (isListening) return;
  isListening = true;
  Styles.onWrite(restyle); // the colours of a layer are painted into the tiles
  Layers.subscribe(followLayers);
}

/** Whether the layers were last drawn with tiles the other way round: they have to be drawn again */
const isStale = (): boolean => drawnOn !== null && drawnOn !== isOn();

/** Take what the engine leaves on the map out of a copy of it */
function strip(root: ParentNode): void {
  for (const anchor of root.querySelectorAll(".anchor")) anchor.remove();
  for (const name of [...TILE_MARKS, "data-shaped"]) {
    for (const marked of root.querySelectorAll(`[${name}]`)) marked.removeAttribute(name);
  }
}

/** In a copy of the map, draw as shapes what the map shows as tiles */
function drawShapesIn(root: ParentNode): void {
  strip(root);
  for (const { params } of members.values()) {
    const { id } = params.group; // a group with no name keeps its shapes
    const group = params.drawShapes && id ? root.querySelector(`#${CSS.escape(id)}`) : null;
    if (group) params.drawShapes?.(group);
  }
}

/** Whether every tile in view shows the layers as they are now */
const isSettled = (): boolean =>
  !members.size || (!isDirty && wanted.every(tile => tile.shown === tile.wanted || !isInView(tile)));

/** Run once they do: what stands in for a layer meanwhile, a preview or its own shapes, is taken away then */
function whenSettled(run: () => void): void {
  if (isSettled()) run();
  else requestAnimationFrame(() => whenSettled(run));
}

// --- the mosaic

/** the lowest group of the ground that is drawn as shapes, if any */
function findFloor(): Element | null {
  let lowest: Element | null = null;
  for (const { layer, group } of declined.values()) {
    if (!group?.isConnected || !GROUND.includes(layer) || !Layers.isOn(layer)) continue;
    if (floor && group !== floor && isOver(group, floor) && floor.isConnected) continue; // a shape for the floor alone
    if (!lowest || isOver(lowest, group)) lowest = group;
  }
  return lowest;
}

/** Put the sheets of all the groups together, in the order they lie in the map */
function compose(): void {
  if (!isDirty) return;
  isDirty = false;
  for (const { id, params } of [...members.values()]) if (!params.group.isConnected) hide(id); // of a map gone since
  isDirty = false;

  const known = floor;
  floor = findFloor();
  if (floor !== known) {
    const shown = [...members.values()].filter(({ params }) => floor && isOver(params.group, floor));
    const layers = new Set([...shown, ...declined.values()].map(({ layer }) => layer));
    queueMicrotask(() => Layers.draw(...layers));
  }

  const next: Sheet[] = [];
  let isMasked = false;
  const order = [...members.values()].sort((a, b) => (isOver(a.params.group, b.params.group) ? 1 : -1));
  for (const { params } of order) {
    const effects = readEffects(params.group, params.masked);
    if (!effects?.opacity) continue;
    if (effects.ops.some(op => "mask" in op)) isMasked = true;
    for (const sheet of [...(params.under ?? []), { ops: params.ops }]) {
      if (!sheet.ops.length) continue;
      const opacity = (sheet.opacity ?? 1) * effects.opacity * (params.getOpacity?.() ?? 1);
      const { blend = effects.blend, from = params.from } = sheet;
      next.push({ ops: [...sheet.ops, ...effects.ops], opacity, blend, from });
    }
  }
  if (isMasked) tell(getLandShapes());
  const flat = next.flatMap(flatten);
  const changes = getOpsChanges(ops, flat);
  [sheets, ops] = [next, flat];
  dropUnusedShapes();
  if (!changes.length) return;
  broadcast({ type: "sheets", sheets });
  for (const change of changes) invalidate(change);
}

function flatten({ ops: list, opacity = 1, blend = "source-over", from = BASE_LEVEL }: Sheet): FlatOp[] {
  const cast = getCastReach(list); // what is cast paints as far as it falls
  const whole = list.flatMap(op => ("mask" in op ? [] : "shadow" in op || "filter" in op ? [JSON.stringify(op)] : []));
  const prefix = `${opacity} ${blend} ${whole.join()} `;
  const still = { dx: 0, dy: 0, reach: cast, isDashed: false, from };
  const toFlat = (op: Exclude<PaintOp, { mask: unknown }>, part = ""): FlatOp => {
    const made: FlatOp = { ...still, key: `${prefix}${part}${JSON.stringify(op)}` };
    if ("relief" in op) return { ...made, shape: op.relief };
    if ("country" in op) return { ...made, shape: op.country };
    if ("city" in op) return { ...made, shape: op.city };
    if ("icons" in op) return { ...made, shape: op.icons };
    if ("fill" in op) return { ...made, shape: op.shape, dx: op.dx ?? 0, dy: op.dy ?? 0 };
    if ("stroke" in op)
      return { ...made, shape: op.shape, reach: cast + getLineReach(op), isDashed: Boolean(op.dash?.length) };
    return made;
  };
  return list.flatMap(op => ("mask" in op ? op.mask.map(part => toFlat(part, "mask ")) : [toFlat(op)]));
}

function getShapeBox(key: string): Box | null | undefined {
  const shape = shapes.get(key);
  if (!shape) return null;
  if (isCountryside(shape.d) || isReliefField(shape.d)) return undefined;
  if (isCity(shape.d)) return getCityBox(shape.d);
  shape.bounds ??= { box: isIconList(shape.d) ? getIconsBox(shape.d) : getBox(getPath(shape.d)!) };
  return shape.bounds.box;
}

/** where the mosaic changes when its ops do: the shapes of the ones that came or went */
function getOpsChanges(before: FlatOp[], after: FlatOp[]): Change[] {
  const everywhere = [{ box: EVERYWHERE, from: BASE_LEVEL } as const];
  if (before.length === after.length && before.every((op, index) => op.key === after[index].key)) return [];
  const old = new Set(before.map(op => op.key));
  const now = new Set(after.map(op => op.key));
  if (old.size !== before.length || now.size !== after.length) return everywhere;

  const stayed = before.filter(op => now.has(op.key));
  const kept = after.filter(op => old.has(op.key));
  if (stayed.some((op, index) => op.key !== kept[index].key)) return everywhere; // painted in another order

  const boxes = new Map<number, Box | null>(); // by the level it shows from
  for (const op of [...before.filter(op => !now.has(op.key)), ...after.filter(op => !old.has(op.key))]) {
    const change = getPainted(op, op.shape === undefined ? undefined : getShapeBox(op.shape));
    if (change?.box === EVERYWHERE && op.from === BASE_LEVEL) return everywhere;
    if (change) boxes.set(op.from, change.box === EVERYWHERE ? WHOLE : union(boxes.get(op.from) ?? null, change.box));
  }
  // what is gone or new where nothing is to be seen changes the sheets all the same
  if (!boxes.size) boxes.set(BASE_LEVEL, null);
  return Array.from(boxes, ([from, box]) => ({ box: box ?? NOWHERE, from }));
}

const WHOLE: Box = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
const NOWHERE: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };

function dropUnusedShapes(): void {
  const used = new Set<string>();
  const use = (op: PaintOp) => {
    if ("mask" in op) op.mask.forEach(use);
    if ("shape" in op && op.shape !== undefined) used.add(op.shape);
    if ("clip" in op && op.clip !== undefined) used.add(op.clip);
    if ("icons" in op) used.add(op.icons);
    if ("relief" in op) used.add(op.relief);
    if ("country" in op) used.add(op.country);
    if ("city" in op) used.add(op.city);
  };
  for (const sheet of sheets) sheet.ops.forEach(use);
  for (const { params } of members.values()) for (const [key] of params.shapes) used.add(key);
  const dropped = [...shapes.keys()].filter(key => !used.has(key));
  for (const key of dropped) shapes.delete(key);
  if (dropped.length) broadcast({ type: "shapes", shapes: dropped.map(key => [key, null]) });
}

// --- the tiles

function discard(tile: TileState): void {
  if (tile.picture) screen?.free(tile.picture);
  tile.arrived?.bitmap?.close();
  tiles.delete(tile.key);
}

const getMapSize = (): MapSize => ({ width: options.map.graph.width, height: options.map.graph.height });
const getRatio = (): number => window.devicePixelRatio || 1;
const isInView = (tile: Tile): boolean => intersects(getTileBox(tile), ViewportLayers.getVisibleBounds());

/** The tiles the view needs, the ones needed most first, and the ones to let go of */
function plan(now: number): void {
  const map = getMapSize();
  const size = `${map.width}x${map.height}@${getRatio()}`;
  if (size !== painted) for (const tile of [...tiles.values()]) discard(tile);
  painted = size;
  const view = ViewportLayers.getVisibleBounds();
  if (view.scale !== viewScale) {
    [viewScale, scaledAt] = [view.scale, now];
    clearTimeout(stillTimer);
    stillTimer = window.setTimeout(request, STILL_MS);
  }
  const level = getLevel(view.scale, getRatio());
  const [x, y] = [(view.x0 + view.x1) / 2, (view.y0 + view.y1) / 2];
  const byDistance = (a: Tile, b: Tile) => getDistance(a) - getDistance(b);
  const getDistance = (tile: Tile) => {
    const box = getTileBox(tile);
    return Math.hypot((box.x0 + box.x1) / 2 - x, (box.y0 + box.y1) / 2 - y);
  };

  const base = getTiles({ x0: 0, y0: 0, x1: map.width, y1: map.height }, BASE_LEVEL, map);
  const behind = level - BACKDROP > BASE_LEVEL ? getTiles(pad(view, getSpan(level)), level - BACKDROP, map) : [];
  const top = getTiles(view, level, map).sort(byDistance);
  const isStill = now - scaledAt >= STILL_MS;
  const around = isStill ? getTiles(pad(view, getSpan(level) / 2), level, map).sort(byDistance) : [];

  frames++;
  const needed = new Map<string, TileState>();
  for (const tile of [...base, ...behind, ...top, ...around]) {
    const key = getTileKey(tile);
    if (needed.has(key)) continue;
    const state = tiles.get(key) ?? createTile(tile, key);
    state.seen = frames;
    needed.set(key, state);
  }
  wanted = [...needed.values()];
  if (tiles.size <= Math.max(KEPT_TILES, 2 * wanted.length)) return;
  const spare = [...tiles.values()].filter(tile => tile.seen !== frames).sort((a, b) => a.seen - b.seen);
  for (const tile of spare.slice(0, tiles.size - KEPT_TILES)) discard(tile);
}

function createTile(tile: Tile, key: string): TileState {
  const state = { picture: null, arrived: null, since: 0, seen: 0, wanted: version, shown: -1, pending: -1 };
  const made: TileState = { ...tile, key, box: getTileBox(tile), ...state };
  tiles.set(key, made);
  return made;
}

/** Hand the idle workers the tiles that need paint most: the ones that show nothing yet, then the ones out of date */
function pump(): void {
  if (!sheets.length) return;
  const idle = getPool().filter(entry => !entry.job);
  if (!idle.length) return;
  const isDue = (tile: TileState) => tile.shown !== tile.wanted && tile.pending !== tile.wanted;
  const waiting = wanted.filter(isDue).sort((a, b) => Number(a.shown >= 0) - Number(b.shown >= 0) || getTurn(a, b));
  for (const [index, entry] of idle.entries()) {
    const tile = waiting[index];
    if (!tile) return;
    tile.pending = tile.wanted;
    entry.job = { id: ++jobs, tile, version: tile.wanted };
    const { level, column, row } = tile;
    const scale = getDensity(level) / SHOWN_AT / getRatio();
    const message = { type: "paint", job: jobs, tile: { level, column, row }, map: getMapSize(), scale } as const;
    post(entry.worker, { ...message, hold: getHold(scale) });
  }
}

/** of the ones out of date the finest first: they are the ones in sight */
const getTurn = (a: TileState, b: TileState): number => (a.shown >= 0 ? b.level - a.level : 0);

const post = (worker: Worker, message: TileMessage): void => worker.postMessage(message);

function broadcast(message: TileMessage): void {
  for (const { worker } of pool ?? []) post(worker, message);
}

function getPool(): PoolWorker[] {
  if (pool) return pool;
  const count = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1));
  pool = Array.from({ length: count }, () => {
    const worker = new Worker(new URL("./tile-worker.ts", import.meta.url), { type: "module" });
    const entry: PoolWorker = { worker, job: null };
    worker.addEventListener("message", ({ data }: MessageEvent<TileReply>) => receive(entry, data));
    worker.addEventListener("error", event => fail(event.message));
    return entry;
  });
  // born after the layers were described: they are told everything so far
  broadcast({ type: "symbols", symbols: [...symbols] });
  broadcast({ type: "shapes", shapes: Array.from(shapes, ([key, { d }]) => [key, d]) });
  broadcast({ type: "sheets", sheets });
  return pool;
}

/** there is no worker or no canvas here: the layers are drawn as shapes for the rest of the session */
function fail(reason: string): void {
  if (broken) return;
  broken = true;
  ERROR && console.error("Map tiles are off:", reason);
  for (const { worker } of pool ?? []) worker.terminate();
  const layers = new Set(Array.from(members.values(), member => member.layer));
  for (const id of [...members.keys()]) hide(id);
  Layers.draw(...layers);
}

function receive(entry: PoolWorker, { job, picture, error }: TileReply): void {
  if (entry.job?.id !== job) return;
  const { tile, version: made } = entry.job;
  entry.job = null;
  if (tile.pending === made) tile.pending = -1;
  if (error) {
    ERROR && console.error(`Tile ${tile.key} failed:`, error);
    tile.shown = made; // not asked for again until the map changes
  } else if (tiles.get(tile.key) !== tile) picture?.close();
  else {
    tile.arrived?.bitmap?.close();
    tile.arrived = { bitmap: picture, version: made }; // may be out of date: still newer than what is shown
  }
  pump();
  request();
}

// --- the screen

function getScreen(): MapScreen | null {
  if (screen) return screen;
  const map = document.getElementById("map");
  if (!map) return null;
  canvas = document.createElement("canvas");
  canvas.id = "mapScreen";
  screen = createMapScreen(canvas);
  if (!screen) {
    canvas = null;
    fail("no canvas to draw on");
    return null;
  }
  map.before(canvas);
  canvas.addEventListener("webglcontextlost", () => {
    // the graphics card was taken away, with all that was on it: another canvas starts anew
    for (const tile of [...tiles.values()]) discard(tile);
    canvas?.remove();
    [canvas, screen] = [null, null];
    request();
  });
  return screen;
}

/** Put the pictures that have come in on the graphics card, as many as a frame has time for */
function loadPictures(now: number): boolean {
  const waiting = wanted.filter(tile => tile.arrived);
  const end = performance.now() + LOAD_MS;
  let left = waiting.length;
  for (const tile of waiting) {
    if (performance.now() > end) break;
    const { bitmap, version: made } = tile.arrived!;
    if (tile.picture) screen!.free(tile.picture);
    if (tile.shown < 0) tile.since = now;
    Object.assign(tile, { picture: bitmap && screen!.load(bitmap), shown: made, arrived: null });
    if (tile.level === BASE_LEVEL) isBaseNew = true;
    left--;
  }
  if (isBaseNew && !left) {
    isBaseNew = false;
    for (const listener of listeners) queueMicrotask(listener);
  }
  return left > 0;
}

/** whether the finer tiles, up to a level, hide all of a tile that is in sight */
function isCovered({ level, column, row }: Tile, view: Box, last: number, now: number): boolean {
  if (level >= last) return false;
  return [0, 1, 2, 3].every(corner => {
    const child = { level: level + 1, column: 2 * column + (corner & 1), row: 2 * row + (corner >> 1) };
    if (!intersects(getTileBox(child), view)) return true;
    const tile = tiles.get(getTileKey(child));
    return (tile && tile.shown >= 0 && getAlpha(tile, now) === 1) || isCovered(child, view, last, now);
  });
}

const getAlpha = (tile: TileState, now: number): number => Math.min((now - tile.since) / FADE_MS, 1);

/** The tiles that show the view, from the ones at the bottom up. Coarser ones only where the finer ones have gaps */
function getShown(now: number): { shown: { tile: TileState; alpha: number }[]; isFading: boolean } {
  const view = ViewportLayers.getVisibleBounds();
  const { width, height } = getMapSize();
  const onMap = { ...view, x1: Math.min(view.x1, width), y1: Math.min(view.y1, height) };
  const level = getLevel(view.scale, getRatio());
  const top = wanted.filter(tile => tile.level === level && intersects(tile.box, view));
  const isFading = top.some(tile => tile.shown >= 0 && getAlpha(tile, now) < 1);
  const isWhole = !isFading && top.every(tile => tile.shown >= 0);
  const under = isWhole
    ? []
    : [...tiles.values()]
        .filter(tile => tile.level !== level && tile.level <= level + FINER && tile.picture)
        .filter(tile => intersects(tile.box, view) && !isCovered(tile, onMap, level + FINER, now))
        .sort((a, b) => a.level - b.level);
  const shown = under.map(tile => ({ tile, alpha: 1 }));
  const over = top.filter(tile => tile.picture).map(tile => ({ tile, alpha: under.length ? getAlpha(tile, now) : 1 }));
  return { shown: [...shown, ...over], isFading };
}

const place = ({ tile, alpha }: { tile: TileState; alpha: number }, { scale, x, y }: typeof viewport, ratio: number) =>
  ({
    picture: tile.picture,
    x: (tile.box.x0 * scale + x) * ratio,
    y: (tile.box.y0 * scale + y) * ratio,
    size: getSpan(tile.level) * scale * ratio,
    alpha
  }) satisfies Placed<unknown>;

/** Show the map as it is in view, and see to it that what is missing comes */
function draw(): void {
  cancelAnimationFrame(frame);
  frame = 0;
  const now = performance.now();
  compose();
  const isShown = members.size > 0;
  document.documentElement.toggleAttribute("data-map-screen", isShown);
  if (!isShown && !screen) return;
  if (!getScreen() || !canvas) return;

  plan(now);
  pump();
  const isLoading = loadPictures(now);
  const at = `${viewport.x} ${viewport.y} ${viewport.scale}`;
  if (at !== viewAt) [viewAt, movedAt] = [at, now];
  const isMoving = now - movedAt < STILL_MS;
  const ratio = screen!.isSlow && isMoving ? 1 / SLOW_COARSER : getRatio();
  resize(canvas, Math.round(viewport.width * ratio), Math.round(viewport.height * ratio));
  const { shown, isFading } = getShown(now);
  screen!.draw(isShown ? shown.map(entry => place(entry, viewport, ratio)) : [], canvas.width, canvas.height);
  if (isLoading || isFading || (screen!.isSlow && isMoving)) request();
}

function resize(target: HTMLCanvasElement, width: number, height: number): void {
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  const [wide, high] = [`${viewport.width}px`, `${viewport.height}px`];
  if (target.style.width !== wide) target.style.width = wide;
  if (target.style.height !== high) target.style.height = high;
  const filter = document.getElementById("map")?.getAttribute("filter") ?? "";
  if (target.dataset.filter === filter) return;
  target.dataset.filter = filter;
  target.style.filter = filter;
}

function request(): void {
  frame ||= requestAnimationFrame(draw);
}

/** the whole map on another canvas, from the base level */
function drawOverview(target: HTMLCanvasElement): void {
  const context = target.getContext("2d");
  if (!context || !screen || !canvas) return;
  const { width } = getMapSize();
  const { width: wide, height: high } = canvas;
  [canvas.width, canvas.height] = [target.width, target.height];
  const base = [...tiles.values()].filter(tile => tile.level === BASE_LEVEL && tile.picture);
  const view = { ...viewport, scale: target.width / width, x: 0, y: 0 };
  screen.draw(
    base.map(tile => place({ tile, alpha: 1 }, view, 1)),
    target.width,
    target.height
  );
  context.clearRect(0, 0, target.width, target.height);
  context.drawImage(canvas, 0, 0);
  [canvas.width, canvas.height] = [wide, high];
  draw();
}

/**
 * Keep what a group draws in one layer of the browser, for a group that is a layer of its own: without a first
 * element as large as the rest together, a browser makes a layer of each piece that lies far from the others
 */
function anchor(group: Element): Element {
  const { width, height } = options.map.graph;
  const known = group.querySelector(":scope > rect.anchor:first-child");
  const rect = known ?? document.createElementNS("http://www.w3.org/2000/svg", "rect");
  const attrs = { class: "anchor", fill: "none", "pointer-events": "none", width: `${width}`, height: `${height}` };
  for (const [name, value] of Object.entries(attrs))
    if (rect.getAttribute(name) !== value) rect.setAttribute(name, value);
  if (!known) group.prepend(rect);
  return rect;
}

ViewportLayers.register({
  id: "tiles",
  render: ({ root }) => (root === document ? request() : drawShapesIn(root)),
  isRaster: true
});

export const Tiles = {
  isOn,
  show,
  hide,
  setShape,
  isStale,
  strip,
  isSettled,
  whenSettled,
  follow: request,
  drawOverview,
  onOverview: (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  anchor
};
