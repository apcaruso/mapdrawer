// The relief: the light and the shade of the land itself or, by its style, icons of mountains, hills and trees
import { type Layer, Layers } from "@/components/layers";
import { seedOfText } from "@/utils/noiseUtils";
import { getLandCover, getLandShapes } from "./draw-landmass";
import { drawReliefIcons, removeReliefIcons } from "./draw-relief-icons";
import { buildReliefField, type Land, type ReliefField } from "./tiles/relief-field";
import { getShade } from "./tiles/shade-painter";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

const SURFACE = "relief-shade";
const FIELD = "relief-field";
const FILE_PIXELS = 2; // of the picture in a file, between two nodes of the field

let field: ReliefField | null = null;
let fieldOf = ""; // the land the field was made of
let mapOf = ""; // the map it is of
let isDue = false; // the land changed since
let isBuilding = false;
let picture: { field: ReliefField; url: string } | null = null; // of the whole map, for files

/** Whether the hills show by their shade: nothing else has to shade them then */
export const isReliefShaded = (): boolean => Layers.isOn("relief") && styles.relief.options.look === "shaded";

export function drawRelief(layer: Layer): void {
  if (!isReliefShaded()) {
    removeShade();
    drawReliefIcons();
    return;
  }
  removeReliefIcons();
  const { width, height } = options.map.graph;
  const map = `${options.map.seed} ${width} ${height} ${pack.cells.h.length}`;
  if (map !== mapOf) {
    removeShade();
    [mapOf, field, fieldOf] = [map, null, ""]; // the hills were those of another map
  }
  if (field) showShade(layer);
  isDue = getLandDigest() !== fieldOf;
  if (isDue && !isBuilding) buildShade(layer);
}

export function removeRelief(): void {
  removeReliefIcons();
  removeShade();
}

function removeShade(): void {
  Tiles.hide(SURFACE);
  document.querySelector("#terrain > image")?.remove();
  isDue = false; // the land may be gone
}

/** the hills stay as they were until the new ones are there */
async function buildShade(layer: Layer): Promise<void> {
  isBuilding = true;
  while (isDue) {
    isDue = false;
    const [digest, map] = [getLandDigest(), mapOf];
    const made = await build(readLand());
    if (map !== mapOf) continue;
    [field, fieldOf] = [made, digest];
    if (isReliefShaded()) showShade(layer);
  }
  isBuilding = false;
}

function build(land: Land): Promise<ReliefField> {
  if (typeof Worker !== "function") return Promise.resolve(land).then(buildReliefField);
  const worker = new Worker(new URL("./tiles/relief-worker.ts", import.meta.url), { type: "module" });
  const made = new Promise<ReliefField>((resolve, reject) => {
    worker.addEventListener("message", ({ data }: MessageEvent<ReliefField>) => resolve(data));
    worker.addEventListener("error", reject);
    worker.postMessage(land);
  });
  return made.catch(() => buildReliefField(land)).finally(() => worker.terminate());
}

function showShade(layer: Layer): void {
  const group = layer.getEl();
  if (Tiles.show(SURFACE, "relief", () => describeShade(group))) group.replaceChildren();
  else drawPicture(group);
}

function describeShade(group: Element): SurfaceParams | null {
  if (!field) return null;
  return {
    group,
    shapes: [[FIELD, field], ...getLandShapes()],
    ops: [
      { relief: FIELD, strength: styles.relief.options.shade },
      { mask: getLandCover("#000"), name: "land" }
    ],
    masked: true,
    drawShapes: drawPicture
  };
}

/** the shade of the whole map as one picture */
function drawPicture(group: Element): void {
  const { width, height } = options.map.graph;
  if (!field) return;
  if (picture?.field !== field) picture = { field, url: paintPicture(field, width, height) };
  const image = /* html */ `<image href="${picture.url}" width="${width}" height="${height}" preserveAspectRatio="none"
    opacity="${styles.relief.options.shade}" mask="url(#land)" pointer-events="none"/>`;
  group.innerHTML = image;
}

function paintPicture(field: ReliefField, width: number, height: number): string {
  const canvas = document.createElement("canvas");
  const gap = field.step / FILE_PIXELS;
  [canvas.width, canvas.height] = [Math.round(width / gap), Math.round(height / gap)];
  const points = { x0: gap / 2, y0: gap / 2, gap, width: canvas.width, height: canvas.height };
  canvas.getContext("2d")?.putImageData(new ImageData(getShade(field, points, 1), canvas.width), 0, 0);
  return canvas.toDataURL();
}

const getRivers = () => [...pack.rivers].sort((a, b) => b.discharge - a.discharge);

function readLand(): Land {
  const { p, h } = pack.cells;
  const { width, height } = options.map.graph;
  const cells = new Float64Array(h.length * 3);
  for (let i = 0; i < h.length; i++) cells.set([p[i][0], p[i][1], h[i]], i * 3);
  const rivers = getRivers().map(({ cells, points }) =>
    Float64Array.from(Rivers.addMeandering(cells, points).flatMap(point => [point[0], point[1]]))
  );
  return { width, height, cells, rivers, seed: seedOfText(String(options.map.seed)) };
}

/** what the lie of the land is told by, as a number */
function getLandDigest(): string {
  let digest = 0x811c9dc5;
  const mix = (value: number) => {
    digest = Math.imul(digest ^ value, 0x01000193);
  };
  const { p, h } = pack.cells;
  for (let i = 0; i < h.length; i++) {
    mix(h[i]);
    mix(p[i][0] * 100);
    mix(p[i][1] * 100);
  }
  for (const { cells, points } of pack.rivers) {
    mix(-1);
    cells.forEach(mix);
    for (const [x, y] of points ?? []) mix(x * 1000 + y);
  }
  return `${pack.rivers.length} ${digest >>> 0}`;
}
