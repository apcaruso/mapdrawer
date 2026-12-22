// The tile engine. A layer handed to it is shown as images of the map, painted by workers: zooming and panning then
// move images around, and an edit repaints the tiles it reaches. Each zoom level has its own tiles, twice as fine as
// the one below; the whole map is kept at the base level, which shows wherever finer tiles are not painted yet
import type { LayerId } from "@/components/layers";
import { getHold, isMapPictured } from "@/components/viewport";
import { Styles } from "@/generators/styles";
import { ViewportLayers } from "@/renderers/viewport/viewport-renderer";
import { type CityOp, getCityBox, isCity } from "./city-painter";
import { type CountryOp, getCountryChange, isCountryside } from "./countryside";
import { getIconsBox, getIconsChange, isIconList, isSameIcons } from "./icon-list";
import { BEND_REACH, getPath, getPullsChange, isNaturalShape, isSameNatural } from "./natural-shape";
import { type Box, getBox, getChangedBox, intersects, pad, shift, union } from "./path-geometry";
import type { Drawing } from "./symbol-drawing";
import {
  GUTTER,
  getCover,
  getDensity,
  getLevel,
  getSeen,
  getSpan,
  getTileBox,
  getTileKey,
  getTiles,
  isPainting,
  isWithin,
  type MapSize,
  type Tile
} from "./tile-grid";
import { type FillOp, getLineReach, getShadowReach, type IconOp, type LineOp, type PaintOp } from "./tile-painter";
import { canFade, fade, getFade, getRuns } from "./tile-sharing";
import type { Shape, TileMessage, TileReply } from "./tile-worker";
import { FARTHEST } from "./waterfront";

export interface SurfaceParams {
  group: Element; // the layer group the tiles are shown in
  shapes: Iterable<readonly [id: string, shape: Shape]>; // the outlines and icons the ops name
  symbols?: Iterable<readonly [id: string, drawing: Drawing]>; // what the icons draw; the same object while it is
  ops: PaintOp[];
  masked?: boolean; // the tiles carry the mask of the group, which is taken off it meanwhile
  filtered?: boolean; // and its filter, likewise
  from?: number; // the first level that shows anything: nothing is painted before
  hit?: "stroke" | "fill"; // the shapes stay in the group, unseen, for the pointer to find: by their outline or inside
  drawShapes?: (group: Element) => void; // the same picture as SVG shapes, for a file; not for shapes that stay
}

/** What a layer shows as tiles under its current style, or null when it has to be drawn as shapes */
type Describe = () => SurfaceParams | null;

interface TileState extends Tile {
  key: string;
  box: Box;
  wanted: number; // the surface version the tile has to show
  shown: number; // the one it shows, -1 before its first paint
  pending: number; // the one being painted or loaded, -1 for none
  image: SVGImageElement | null; // none when nothing of the surface is there
  url: string;
  ready: { image: SVGImageElement | null; url: string; version: number } | null; // painted and loaded, not yet shown
}

interface FlatOp {
  key: string;
  shape?: string;
  dx: number;
  dy: number;
  reach: number; // how far from the shape the op paints
  isDashed: boolean; // a change of an outline shows all along it
}

/** A group shown as tiles: its own, or the ones it shares with its neighbours */
interface Member {
  id: string;
  layer: LayerId;
  describe: Describe;
  params: SurfaceParams;
  surface: Surface;
}

interface Surface {
  id: string;
  members: Member[]; // the groups its tiles show, in the order they are drawn
  host: Member; // the one the tiles lie in
  paint: PaintOp[]; // what the workers paint: the ops of the members, one after the other
  ops: FlatOp[];
  from: number; // see SurfaceParams
  size: string; // of the map the tiles were painted for, and the pixel ratio of the screen
  version: number;
  level: number; // the level shown on top
  tiles: Map<string, TileState>;
  container: SVGGElement;
  anchors: SVGRectElement[]; // as large as the tiles together, never changed: before and after the patches, see arrange
  patches: Map<string, SVGSVGElement>; // the parts in sight of the tiles under the top level
}

interface Job {
  id: number;
  surface: Surface;
  tile: TileState;
  version: number;
}

interface PoolWorker {
  worker: Worker;
  job: Job | null;
}

/** the layers shown as tiles: drawn again when tiles are turned on or off */
export const TILED_LAYERS: LayerId[] = [
  "ocean",
  "landmass",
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

const TILE_MARKS = ["data-tiles", "data-tiles-hit", "data-tiles-filter"]; // what a group shown as tiles is told by
const BASE_LEVEL = 0;
const SHOWN_AT = 1.6; // tiles show from half their density up to it: their lines are sized for a scale in between
const SCALE_SETTLE_MS = 80; // a zoom in flight crosses levels faster than their tiles can be painted:
const FLIGHT_REFRESH_MS = 400; // it is followed now and then, see update, and for good once it holds still
const SWAP_INTERVAL_MS = 150; // tiles are shown in batches: each batch repaints the map once
const EVERYWHERE = "everywhere";
type Change = Box | typeof EVERYWHERE | null;

const shapes = new Map<string, { d: Shape; bounds?: { box: Box | null | undefined } }>();
const symbols = new Map<string, Drawing>();
const surfaces = new Map<string, Surface>();
const members = new Map<string, Member>();
let made = 0; // surfaces so far: each has a name of its own
const declined = new Map<string, { layer: LayerId; describe: Describe }>(); // drawn as shapes for their style alone
let pool: PoolWorker[] | null = null;
let jobs = 0;
let viewLevel = -1; // the level the view asks for
let viewScale = -1;
let isStill = false; // the scale of the view has stopped moving
let followedAt = 0; // when the tiles last took up the view
let followedLevel = BASE_LEVEL; // and at which level
let settleTimer = 0;
let settleFrame = 0;
let swapTimer = 0;
let lastSwap = 0;
let isSwapHeld = false; // ready tiles wait for a zoom in flight to land
const loading = new Set<SVGImageElement>(); // images on their way in
let broken = false; // the workers failed: every layer is drawn as shapes from then on
let drawnOn: boolean | null = null; // whether tiles were on at the last draw

const isSupported = (): boolean =>
  typeof Worker === "function" && typeof OffscreenCanvas === "function" && typeof Path2D === "function";

/** Whether layers are shown as tiles: off in the heightmap editor, which works on the shapes */
function isOn(): boolean {
  return !broken && isSupported() && options.app.performance.tiles && customization !== 1;
}

/** Show a layer as tiles. False when it cannot be: the caller then draws it as shapes */
function show(id: string, layer: LayerId, describe: Describe): boolean {
  drawnOn = isOn();
  const params = drawnOn ? describe() : null;
  if (!params) {
    hide(id);
    if (drawnOn) declined.set(id, { layer, describe });
    return false;
  }
  declined.delete(id);
  Styles.onWrite(restyle); // the colours of a layer are painted into its tiles

  const known = members.get(id);
  // the layer was emptied or rebuilt from outside, or the group taken from its neighbours: nothing of it is kept
  const isMoved = known?.surface.host.params.group.parentElement !== params.group.parentElement;
  if (known && (known.params.group !== params.group || !known.surface.container.isConnected || isMoved)) hide(id);

  const drawn: [string, Drawing][] = [];
  let isRedrawn = false; // a symbol the tiles show has another drawing
  for (const [key, drawing] of params.symbols ?? []) {
    if (symbols.get(key) === drawing) continue;
    if (symbols.has(key)) isRedrawn = true;
    symbols.set(key, drawing);
    drawn.push([key, drawing]);
  }
  if (drawn.length) broadcast({ type: "symbols", symbols: drawn });

  const sent: [string, Shape | null][] = [];
  for (const [key, d] of params.shapes) {
    if (isSameShape(shapes.get(key)?.d, d)) continue;
    sent.push([key, d]);
    setShapeData(key, d);
  }

  const member = members.get(id) ?? ({ id } as Member);
  Object.assign(member, { layer, describe, params });
  members.set(id, member);
  share(params.group.parentElement, isRedrawn ? member : null);

  sent.push(...dropUnusedShapes());
  if (sent.length) broadcast({ type: "shapes", shapes: sent });
  params.group.setAttribute("data-tiles", params.masked ? "masked" : "shown");
  if (params.hit) params.group.setAttribute("data-tiles-hit", params.hit);
  else params.group.removeAttribute("data-tiles-hit");
  params.group.toggleAttribute("data-tiles-filter", params.filtered === true);
  update();
  return true;
}

/** Stop showing a layer as tiles */
function hide(id: string): void {
  declined.delete(id);
  const member = members.get(id);
  if (!member) return;
  const { surface } = member;
  // tiles taken off the page were emptied from outside with their layer: the groups that shared them go too, and
  // show their shapes until they are drawn again
  const gone = surface.container.isConnected ? [member] : surface.members;
  for (const { id, params } of gone) {
    members.delete(id);
    for (const name of TILE_MARKS) params.group.removeAttribute(name);
  }
  surface.members = surface.members.filter(other => !gone.includes(other));
  if (surface.members.length) share(surface.host.params.group.parentElement);
  else retire(surface);
  const dropped = dropUnusedShapes();
  if (dropped.length) broadcast({ type: "shapes", shapes: dropped });
}

function retire(surface: Surface): void {
  for (const tile of [...surface.tiles.values()]) discard(surface, tile);
  surface.container.remove();
  surfaces.delete(surface.id);
  broadcast({ type: "surface", id: surface.id, ops: null });
}

/** whether the tiles of a group can lie in another one: nothing but its opacity then changes what they look like */
function canShare({ params: { group, ops, masked } }: Member): boolean {
  if (masked || !canFade(ops)) return false;
  const style = getComputedStyle(group);
  const isNone = (value: string | null | undefined, none = "none") => !value || value === none;
  const isPlain = [style.filter, style.maskImage, style.clipPath, style.transform, group.getAttribute("mask")].every(
    value => isNone(value)
  );
  return isPlain && isNone(style.mixBlendMode, "normal") && style.display !== "none" && Number(style.opacity) > 0;
}

/**
 * Give the groups shown as tiles under one parent the surfaces that paint them. Neighbours with nothing drawn in
 * between share one: an image where there were several, to paint, to load and to draw. Its tiles lie in the group
 * that is least faint, and the other groups are painted fainter by as much: the opacity of a group fades all that
 * lies in it. A surface stays with the first group that had it, so that what it shows is kept while it is repainted
 */
function share(parent: Element | null, redrawn: Member | null = null): void {
  const siblings = new Map<Element, Member>();
  for (const member of members.values()) {
    if (member.params.group.parentElement === parent) siblings.set(member.params.group, member);
  }
  const slots = parent ? Array.from(parent.children, child => siblings.get(child) ?? null) : [];
  const runs = parent ? getRuns(slots, canShare) : Array.from(siblings.values(), member => [member]);

  // a group new to the tiles has no surface yet, and one whose tiles were emptied has one that is gone
  const exists = (surface: Surface | undefined): surface is Surface =>
    surface !== undefined && surfaces.get(surface.id) === surface;
  const left = new Set(Array.from(siblings.values(), member => member.surface).filter(exists));
  const taken = new Set<Surface>();
  for (const run of runs) {
    const kept = run.map(member => member.surface).find(surface => exists(surface) && !taken.has(surface));
    const surface = kept ?? createSurface(run[0]);
    taken.add(surface);
    left.delete(surface);
    compose(surface, run, !kept || (redrawn !== null && run.includes(redrawn)));
  }
  for (const surface of left) retire(surface);
}

/** what a surface paints for its groups, and where its tiles lie */
function compose(surface: Surface, run: Member[], isNew: boolean): void {
  const opacities = run.map(({ params }) => (run.length > 1 ? Number(getComputedStyle(params.group).opacity) : 1));
  const most = Math.max(...opacities);
  const host = run[opacities.indexOf(most)];
  const paint = run.flatMap(({ params }, index) => fade(params.ops, getFade(opacities[index], most)));
  const ops = flatten(paint);
  const change = isNew ? EVERYWHERE : getOpsChange(surface.ops, ops);
  invalidate(surface, change);
  const from = Math.min(...run.map(({ params }) => params.from ?? BASE_LEVEL));
  Object.assign(surface, { members: run, host, paint, ops, from });
  for (const member of run) member.surface = surface;
  const { container } = surface;
  const { group } = host.params;
  // in another group the tiles lie as in the one before: under its shapes, or over them
  if (container.parentElement && container.parentElement !== group && !container.previousElementSibling) {
    group.prepend(container);
  } else if (container.parentElement !== group) group.append(container);
  if (change) broadcast({ type: "surface", id: surface.id, ops: paint });
}

/** A shape changed on its own: the tiles of every layer that fills it follow */
function setShape(key: string, d: Shape): void {
  if (!shapes.has(key) || isSameShape(shapes.get(key)!.d, d)) return;
  setShapeData(key, d);
  broadcast({ type: "shapes", shapes: [[key, d]] });
  update();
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
  if (isIconList(after) || isCountryside(after) || isCity(after) || isNaturalShape(before) !== isNaturalShape(after))
    return undefined;
  const change = getChangedBox(getPath(before)!, getPath(after)!, isWhole);
  if (change === undefined || !isNaturalShape(before) || !isNaturalShape(after)) return change;
  return union(change && pad(change, BEND_REACH + FARTHEST), getPullsChange(before, after));
}

function setShapeData(key: string, d: Shape): void {
  const known = shapes.get(key);
  if (known && isSameShape(known.d, d)) return;
  if (known) {
    const changes = new Map<boolean, Box | null | undefined>(); // where the shape changed, and its dashed lines
    for (const surface of surfaces.values()) {
      for (const op of surface.ops) {
        if (op.shape !== key) continue;
        if (!changes.has(op.isDashed)) changes.set(op.isDashed, getShapeChange(known.d, d, op.isDashed));
        const change = changes.get(op.isDashed);
        invalidate(surface, change === undefined ? EVERYWHERE : change && getPainted(op, change));
      }
    }
  }
  shapes.set(key, { d });
}

/** where an op paints what lies in the box */
const getPainted = ({ dx, dy, reach }: FlatOp, box: Box): Box => pad(shift(box, dx, dy), reach);

/** The style of the layers changed: a layer that paints its colours into the tiles repaints, or goes back to shapes */
function restyle(): void {
  for (const { id, layer, describe } of [...members.values()]) {
    if (members.get(id)?.describe !== describe) continue; // drawn again meanwhile
    if (!show(id, layer, describe)) Layers.draw(layer);
  }
  for (const [id, { layer, describe }] of [...declined]) {
    if (declined.get(id)?.describe === describe && describe()) Layers.draw(layer); // its style allows tiles again
  }
}

/** Whether the layers were last drawn with tiles the other way round: they have to be drawn again */
const isStale = (): boolean => drawnOn !== null && drawnOn !== isOn();

/** Take the tiles out of a copy of the map: they are images of this session, of no use in a file */
function strip(root: ParentNode): void {
  for (const container of root.querySelectorAll(".tiles")) container.remove();
  for (const name of [...TILE_MARKS, "data-shaped"]) {
    for (const marked of root.querySelectorAll(`[${name}]`)) marked.removeAttribute(name);
  }
}

/** In a copy of the map, draw as shapes what the map shows as tiles */
function drawShapesIn(root: ParentNode): void {
  strip(root);
  for (const { params } of members.values()) {
    const { id } = params.group; // a group with no name keeps its shapes under its tiles
    const group = params.drawShapes && id ? root.querySelector(`#${CSS.escape(id)}`) : null;
    if (group) params.drawShapes?.(group);
  }
}

/** Whether every tile in view shows the layers as they are now */
function isSettled(): boolean {
  return [...surfaces.values()].every(
    surface =>
      surface.level === viewLevel &&
      [...surface.tiles.values()].every(tile => tile.shown === tile.wanted || !isWanted(surface, tile))
  );
}

/** Run once they do: what stands in for a layer meanwhile, a preview or its own shapes, is taken away then */
function whenSettled(run: () => void): void {
  if (isSettled()) run();
  else requestAnimationFrame(() => whenSettled(run));
}

const isWanted = (surface: Surface, tile: Tile): boolean => tile.level === BASE_LEVEL || tile.level === surface.level;

function flatten(ops: PaintOp[]): FlatOp[] {
  const still = { dx: 0, dy: 0, reach: 0, isDashed: false };
  const toFlat = (op: FillOp | LineOp | IconOp | CountryOp | CityOp, prefix: string): FlatOp => ({
    ...still,
    key: prefix + JSON.stringify(op),
    shape: "icons" in op ? op.icons : "country" in op ? op.country : "city" in op ? op.city : op.shape,
    ...("stroke" in op && { reach: getLineReach(op), isDashed: Boolean(op.dash?.length) }),
    ...("fill" in op && { dx: op.dx ?? 0, dy: op.dy ?? 0 })
  });
  // what casts a shadow paints as far as the shadow falls
  const cast = getShadowReach(ops);
  const flat = ops.flatMap(op => {
    if ("shadow" in op) return [{ ...still, key: `shadow ${JSON.stringify(op.shadow)}` }];
    return "mask" in op ? [{ ...still, key: "mask" }, ...op.mask.map(part => toFlat(part, "mask "))] : [toFlat(op, "")];
  });
  return cast ? flat.map(op => ({ ...op, reach: op.reach + cast })) : flat;
}

function getShapeBox(key: string): Box | null | undefined {
  const shape = shapes.get(key);
  if (!shape) return null;
  if (isCountryside(shape.d)) return undefined;
  if (isCity(shape.d)) return getCityBox(shape.d);
  shape.bounds ??= { box: isIconList(shape.d) ? getIconsBox(shape.d) : getBox(getPath(shape.d)!) };
  return shape.bounds.box;
}

/** where a surface changes when its fills do: the shapes of the fills that came or went, the ones kept aside */
function getOpsChange(before: FlatOp[], after: FlatOp[]): Change {
  if (before.length === after.length && before.every((op, index) => op.key === after[index].key)) return null;
  const old = new Set(before.map(op => op.key));
  const now = new Set(after.map(op => op.key));
  if (old.size !== before.length || now.size !== after.length) return EVERYWHERE;

  const stayed = before.filter(op => now.has(op.key));
  const kept = after.filter(op => old.has(op.key));
  if (stayed.some((op, index) => op.key !== kept[index].key)) return EVERYWHERE; // painted in another order

  let change: Box | null = null;
  for (const op of [...before.filter(op => !now.has(op.key)), ...after.filter(op => !old.has(op.key))]) {
    const box = op.shape === undefined ? undefined : getShapeBox(op.shape);
    if (box === undefined) return EVERYWHERE;
    change = union(change, box && getPainted(op, box));
  }
  return change;
}

function invalidate(surface: Surface, change: Change): void {
  if (!change) return;
  surface.version++;
  for (const tile of [...surface.tiles.values()]) {
    if (change !== EVERYWHERE && !isPainting(tile, change)) continue;
    if (isWanted(surface, tile)) tile.wanted = surface.version;
    else discard(surface, tile); // left from another zoom: the base level shows there instead
  }
}

function dropUnusedShapes(): [string, null][] {
  const used = new Set<string>();
  for (const surface of surfaces.values()) for (const op of surface.ops) if (op.shape !== undefined) used.add(op.shape);
  const dropped = [...shapes.keys()].filter(key => !used.has(key));
  for (const key of dropped) shapes.delete(key);
  return dropped.map(key => [key, null]);
}

const SVG = "http://www.w3.org/2000/svg";

function createSvg<T extends SVGElement>(tag: string, attrs: Record<string, string | number> = {}): T {
  const element = document.createElementNS(SVG, tag) as T;
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, String(value));
  return element;
}

/** a surface with nothing to paint yet, for the group it is named after and the ones that join it: see compose */
function createSurface(host: Member): Surface {
  // the images take no clicks: what is under the pointer is found the way it was, by the map and its tools
  const container = createSvg<SVGGElement>("g", { class: "tiles", "pointer-events": "none" });
  const anchors = [0, 1].map(() => createSvg<SVGRectElement>("rect", { fill: "none" }));
  container.append(...anchors);
  const [tiles, patches] = [new Map<string, TileState>(), new Map<string, SVGSVGElement>()];
  const surface: Surface = {
    id: `${host.id}#${++made}`,
    members: [],
    host,
    paint: [],
    ops: [],
    from: BASE_LEVEL,
    size: "",
    version: 0,
    level: BASE_LEVEL,
    tiles,
    container,
    anchors,
    patches
  };
  surfaces.set(surface.id, surface);
  return surface;
}

function discard(surface: Surface, tile: TileState): void {
  for (const { image, url } of [tile, ...(tile.ready ? [tile.ready] : [])]) {
    image?.remove();
    if (url) URL.revokeObjectURL(url);
  }
  surface.tiles.delete(tile.key);
}

/** Whether the scale holds still: for a moment and through the frame after it, as a slow frame outlasts the moment */
function followScale(scale: number): boolean {
  if (scale === viewScale) return isStill;
  [viewScale, isStill] = [scale, false];
  clearTimeout(settleTimer);
  cancelAnimationFrame(settleFrame);
  settleTimer = window.setTimeout(() => {
    settleFrame = requestAnimationFrame(() => {
      isStill = true; // unless the scale has moved again, which the update finds out
      update();
    });
  }, SCALE_SETTLE_MS);
  return false;
}

/** The tiles each layer needs for the view, and the ones it can let go of */
function update(): void {
  if (!surfaces.size) return;
  if (isSwapHeld && !isMapPictured()) showReady();
  const { bounds } = ViewportLayers.getContext();
  const map: MapSize = { width: options.map.graph.width, height: options.map.graph.height };
  const everywhere = { x0: 0, y0: 0, x1: map.width, y1: map.height };

  viewLevel = getLevel(bounds.scale, window.devicePixelRatio || 1);
  // a flight is followed where the map is drawn anyway, not while it is a picture, and toward finer levels alone:
  // workers that paint take the processors from the browser as it draws, and a coarser level adds nothing to see
  const isDue = !isMapPictured() && viewLevel >= followedLevel && performance.now() - followedAt > FLIGHT_REFRESH_MS;
  const isFollowing = followScale(bounds.scale) || isDue;
  if (isFollowing) [followedAt, followedLevel] = [performance.now(), viewLevel];

  for (const surface of [...surfaces.values()]) {
    if (!surface.container.isConnected) hide(surface.host.id); // the layer was emptied from outside
  }
  for (const surface of [...surfaces.values()]) {
    const size = `${map.width}x${map.height}@${window.devicePixelRatio}`;
    if (surface.size !== size) for (const tile of [...surface.tiles.values()]) discard(surface, tile);
    const level = isFollowing ? viewLevel : surface.level;
    const near = pad(bounds, getSpan(level));
    // of the levels left behind, the last one alone stays under the new one
    const isLeft = (tile: Tile) => tile.level !== BASE_LEVEL && tile.level !== level && tile.level !== surface.level;
    if (level !== surface.level)
      for (const tile of [...surface.tiles.values()]) if (isLeft(tile)) discard(surface, tile);
    Object.assign(surface, { size, level });

    const wanted = new Map<string, Tile>();
    const base = surface.from > BASE_LEVEL ? [] : getTiles(everywhere, BASE_LEVEL, map);
    const top = isFollowing && level >= surface.from ? getTiles(bounds, level, map) : [];
    for (const tile of [...base, ...top]) wanted.set(getTileKey(tile), tile);
    for (const [key, tile] of wanted) {
      if (surface.tiles.has(key)) continue;
      const state = { ...tile, key, box: getTileBox(tile), wanted: surface.version, shown: -1, pending: -1 };
      surface.tiles.set(key, { ...state, image: null, url: "", ready: null });
    }

    // tiles of another zoom stay until the ones of this zoom are all there, the painted ones a landing has yet to
    // show among them; the ones of this zoom, while they are near
    const isComplete = isFollowing && [...wanted.keys()].every(key => surface.tiles.get(key)!.shown >= 0);
    for (const tile of [...surface.tiles.values()]) {
      if (wanted.has(tile.key)) continue;
      const isPainted = tile.shown >= 0 || tile.ready !== null;
      const isKept = tile.level === level ? intersects(tile.box, near) : !isComplete && isPainted;
      if (!isKept) discard(surface, tile);
    }
    arrange(surface);
  }
  pump();
}

/**
 * Show each tile where no level above it is in the way: whole, or in patches all around the tiles above. One clip
 * over a level would do the same, but a browser draws again all a clip covers each time the clip changes, and the
 * whole view with it. A patch that comes or goes has it draw that patch alone.
 *
 * A level is in the way where its tiles fill a box, and shows there alone: a tile shown on its own would take a
 * patch of its own out of each level under it, and past some 250 elements changed in one frame a browser gives up
 * telling them apart and draws the whole view again.
 *
 * The anchors draw nothing and keep it so. What a browser draws first after a clip stands for all that follows: were
 * it an image, the whole view would be drawn again when that image goes. And a patch on its own, far from the rest of
 * its group, is given a layer of its own, and so is all that lies over it: the first anchor is as large as all the
 * tiles together
 */
function arrange(surface: Surface): void {
  for (const anchor of surface.anchors) place(anchor);

  const levels = new Map<number, TileState[]>();
  for (const tile of surface.tiles.values()) levels.set(tile.level, [...(levels.get(tile.level) ?? []), tile]);
  const isTop = (level: number) => Number(level === surface.level);
  const order = [...levels.keys()].sort((a, b) => isTop(b) - isTop(a) || b - a); // the top one, then finer over coarser

  const covers: Box[] = [];
  const parts = new Map<string, { tile: TileState; part: Box }>();
  for (const [index, level] of order.entries()) {
    const tiles = levels.get(level)!;
    const isLowest = index === order.length - 1; // nothing shows under it: its tiles need not fill a box
    const cover = isLowest ? null : getCover(tiles, tile => tile.shown >= 0);
    for (const tile of tiles) {
      if (!tile.image) continue;
      const isShown = isLowest || (cover !== null && isWithin(tile.box, cover));
      const painted = pad(tile.box, GUTTER / getDensity(level));
      const isWhole = isShown && getSeen(painted, covers)[0] === painted; // nothing above it took any of it
      if (isWhole) tile.image.removeAttribute("visibility");
      else if (!tile.image.hasAttribute("visibility")) tile.image.setAttribute("visibility", "hidden");
      if (isWhole || !isShown) continue;
      for (const part of getSeen(tile.box, covers)) {
        parts.set(`${tile.key} ${tile.url} ${Object.values(part)}`, { tile, part });
      }
    }
    if (cover) covers.push(cover);
  }

  for (const [key, patch] of surface.patches) {
    if (parts.has(key)) continue;
    patch.remove();
    surface.patches.delete(key);
  }
  for (const [key, { tile, part }] of parts) {
    if (surface.patches.has(key)) continue;
    const patch = createPatch(tile, part, GUTTER / getDensity(surface.level));
    surface.container.insertBefore(patch, surface.anchors[1]);
    surface.patches.set(key, patch);
  }
}

/** as large as all the tiles may cover: the base level, which reaches past the far edges of the map */
function place(anchor: SVGRectElement): void {
  const [span, reach] = [getSpan(BASE_LEVEL), GUTTER / getDensity(BASE_LEVEL)];
  const { width, height } = options.map.graph;
  const size = {
    width: Math.ceil(width / span) * span + 2 * reach,
    height: Math.ceil(height / span) * span + 2 * reach
  };
  for (const [name, value] of Object.entries({ x: -reach, y: -reach, ...size })) {
    if (anchor.getAttribute(name) !== String(value)) anchor.setAttribute(name, String(value));
  }
}

/**
 * Keep what a group draws in one layer of the browser, for a group that is a layer of its own: without a first
 * element as large as the rest together, a browser makes a layer of each piece that lies far from the others
 */
function anchor(group: Element): SVGRectElement {
  const first = group.querySelector<SVGRectElement>(":scope > rect.tiles:first-child");
  const rect = first ?? createSvg<SVGRectElement>("rect", { class: "tiles", fill: "none", "pointer-events": "none" });
  if (!first) group.prepend(rect);
  place(rect);
  return rect;
}

/** a part of a tile on its own, a pixel past its edges like the tiles themselves: no seam shows between neighbours */
function createPatch(tile: TileState, part: Box, edge: number): SVGSVGElement {
  const reach = GUTTER / getDensity(tile.level);
  const [x, y] = [Math.max(part.x0 - edge, tile.box.x0 - reach), Math.max(part.y0 - edge, tile.box.y0 - reach)];
  const width = Math.min(part.x1 + edge, tile.box.x1 + reach) - x;
  const height = Math.min(part.y1 + edge, tile.box.y1 + reach) - y;
  const patch = createSvg<SVGSVGElement>("svg", { x, y, width, height, viewBox: `${x} ${y} ${width} ${height}` });
  const image = tile.image!.cloneNode() as SVGImageElement;
  image.removeAttribute("visibility");
  patch.append(image);
  return patch;
}

/**
 * Hand the idle workers the tiles that need paint most: the base first, then the view from its middle outwards, the
 * extras after the map itself
 */
function pump(): void {
  const workers = getPool();
  const idle = workers.filter(entry => !entry.job);
  if (!idle.length) return;

  const { bounds } = ViewportLayers.getContext();
  const [x, y] = [(bounds.x0 + bounds.x1) / 2, (bounds.y0 + bounds.y1) / 2];
  const waiting: { surface: Surface; tile: TileState; rank: number }[] = [];
  for (const surface of surfaces.values()) {
    for (const tile of surface.tiles.values()) {
      if (tile.shown === tile.wanted || tile.pending === tile.wanted || !isWanted(surface, tile)) continue;
      const order = tile.level === BASE_LEVEL ? (tile.shown < 0 ? 0 : 3) : isExtra(surface) ? 2 : 1;
      const distance = Math.hypot((tile.box.x0 + tile.box.x1) / 2 - x, (tile.box.y0 + tile.box.y1) / 2 - y);
      waiting.push({ surface, tile, rank: order * 1e9 + distance });
    }
  }
  waiting.sort((a, b) => a.rank - b.rank);

  const map: MapSize = { width: options.map.graph.width, height: options.map.graph.height };
  for (const [index, entry] of idle.entries()) {
    const next = waiting[index];
    if (!next) return;
    const { surface, tile } = next;
    tile.pending = tile.wanted;
    entry.job = { id: ++jobs, surface, tile, version: tile.wanted };
    const { level, column, row } = tile;
    const hold = getHold(getDensity(level) / SHOWN_AT / (window.devicePixelRatio || 1));
    const paint = {
      type: "paint",
      job: entry.job.id,
      surface: surface.id,
      tile: { level, column, row },
      map,
      hold
    } as const;
    post(entry.worker, paint);
  }
}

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
    worker.addEventListener("error", fail);
    return entry;
  });
  // born after the layers were described: they are told everything so far
  broadcast({ type: "symbols", symbols: [...symbols] });
  broadcast({ type: "shapes", shapes: Array.from(shapes, ([key, { d }]) => [key, d]) });
  for (const { id, paint } of surfaces.values()) broadcast({ type: "surface", id, ops: paint });
  return pool;
}

/** the workers cannot run here: the layers are drawn as shapes for the rest of the session */
function fail(event: ErrorEvent): void {
  if (broken) return;
  broken = true;
  ERROR && console.error("Map tiles are off: the tile worker failed", event.message);
  for (const { worker } of pool ?? []) worker.terminate();
  Layers.draw(...new Set(Array.from(members.values(), member => member.layer)));
}

function receive(entry: PoolWorker, { job, url, error }: TileReply): void {
  const current = entry.job;
  if (current?.id !== job) return;
  entry.job = null;
  const { surface, tile, version } = current;

  if (!isLive(surface, tile)) {
    if (url) URL.revokeObjectURL(url);
  } else if (error || version !== tile.wanted) {
    if (url) URL.revokeObjectURL(url);
    if (error) ERROR && console.error(`Tile ${surface.id} ${tile.key} failed:`, error);
    // a failed tile is not asked for again until the layer changes; one the layer left behind is painted again
    Object.assign(tile, { shown: error ? version : tile.shown, pending: -1 });
  } else present(surface, tile, url, version);
  pump();
  if (!isBusy()) scheduleSwap(); // the last one of a batch held out of sight
}

const isLive = (surface: Surface, tile: TileState): boolean =>
  surfaces.get(surface.id) === surface && surface.tiles.get(tile.key) === tile;

// Whether an image loads before it is in the page: tried once, and until it does the tiles load in the page. Each
// image added there has the browser work out the layer of the map again, in a frame of its own, though it is not seen
let loadsOffPage: boolean | null = null;
const TRIAL_IMAGE = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

function tryOffPage(): void {
  loadsOffPage = false;
  const trial = createSvg<SVGImageElement>("image", { href: TRIAL_IMAGE });
  trial.addEventListener("load", () => (loadsOffPage = true), { once: true });
}

/** load a painted tile, off the page where that works: it enters and is shown with the others that are ready */
function present(surface: Surface, tile: TileState, url: string | null, version: number): void {
  const setReady = (image: SVGImageElement | null, url: string) => {
    if (tile.ready) discardImage(tile.ready);
    tile.ready = { image, url, version };
    scheduleSwap();
  };
  if (!url) return void setReady(null, "");
  if (loadsOffPage === null) tryOffPage();

  const density = getDensity(tile.level);
  const image = createSvg<SVGImageElement>("image", {
    href: url,
    x: tile.box.x0 - GUTTER / density,
    y: tile.box.y0 - GUTTER / density,
    width: getSpan(tile.level) + (2 * GUTTER) / density,
    height: getSpan(tile.level) + (2 * GUTTER) / density,
    preserveAspectRatio: "none",
    visibility: "hidden"
  });
  const finish = (loaded: boolean) => {
    loading.delete(image);
    const isCurrent = isLive(surface, tile) && tile.pending === version; // not repainted or dropped while it loaded
    if (isCurrent && loaded) return setReady(image, url);
    discardImage({ image, url });
    if (isCurrent) Object.assign(tile, { shown: version, pending: -1 });
    if (!isBusy()) scheduleSwap();
  };
  image.addEventListener("load", () => finish(true), { once: true });
  image.addEventListener("error", () => finish(false), { once: true });
  loading.add(image);
  if (!loadsOffPage) surface.container.append(image);
}

function discardImage({ image, url }: { image: SVGImageElement | null; url: string }): void {
  image?.remove();
  if (url) URL.revokeObjectURL(url);
}

/** whether tiles are on their way */
const isBusy = (): boolean => loading.size > 0 || (pool?.some(entry => entry.job) ?? false);

/** show the ready tiles: at once when nothing else is on its way, otherwise a batch at a time */
function scheduleSwap(): void {
  const wait = isBusy() ? Math.max(0, SWAP_INTERVAL_MS - (performance.now() - lastSwap)) : 0;
  if (swapTimer && wait) return; // the batch on its way takes this one along
  clearTimeout(swapTimer);
  swapTimer = window.setTimeout(() => requestAnimationFrame(swap), wait);
}

/** whether the surface adds to a map seen from close by: painted after it, and shown once all of it is there */
const isExtra = (surface: Surface): boolean => surface.from > BASE_LEVEL;

/** whether a tile that is ready would show in the view: the ones painted ahead of a pan would not */
function isReadyInSight(): boolean {
  const view = ViewportLayers.getVisibleBounds();
  for (const surface of surfaces.values()) {
    if (isExtra(surface)) continue;
    for (const tile of surface.tiles.values()) if (tile.ready && intersects(tile.box, view)) return true;
  }
  return false;
}

/**
 * Show a batch. Not while the map is a picture scaled by a zoom in flight: a new tile would have it all drawn again.
 * And a batch out of sight waits for the rest of its tiles: each batch has the browser draw the view again
 */
function swap(): void {
  swapTimer = 0;
  isSwapHeld = isMapPictured();
  if (isSwapHeld || (isBusy() && !isReadyInSight())) return;
  showReady();
  update();
}

/** each ready tile takes the place of what it replaces: nothing blinks, as the new image is loaded */
function showReady(): void {
  [isSwapHeld, lastSwap] = [false, performance.now()];
  for (const surface of surfaces.values()) {
    for (const tile of surface.tiles.values()) {
      if (!tile.ready) continue;
      const { image, url, version } = tile.ready;
      discardImage(tile);
      if (image && !image.isConnected) surface.container.append(image);
      Object.assign(tile, { image, url, shown: version, ready: null }); // made visible where it shows, by arrange
      if (tile.pending === version) tile.pending = -1;
    }
  }
}

ViewportLayers.register({
  id: "tiles",
  render: ({ root }) => (root === document ? update() : drawShapesIn(root)),
  isRaster: true
});

export const Tiles = { isOn, show, hide, setShape, isStale, strip, isSettled, whenSettled, anchor };
