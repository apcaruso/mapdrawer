// Deep in the map a browser takes seconds to tell whether the pointer is on a line as long as a coast. There it leaves
// out the lines shown as tiles (see index.css), and they are found here: by the stretches around the pointer alone
import { viewport } from "@/components/viewport";
import { Coastline } from "@/generators/coastline-generator";
import { getPointer } from "@/utils/nodeUtils";
import { getPorts } from "../waterfronts";
import { traceLine } from "./local-path";
import { getCoastWalk } from "./natural-shape";
import { type Box, getRings, getTrack, intersects, pad, type Track } from "./path-geometry";

const REACH = 5; // pixels between the pointer and a line it is on
const LINES = '[data-tiles-hit="stroke"] > :is(path[id], use[data-f])'; // the ones that stand for something

type Line = { d: string; rings: { box: Box; track: Track | undefined }[] };
const lines = new WeakMap<Element, Line>();

function getLine(element: Element): Line {
  const href = element.getAttribute("href");
  const d = (href ? document.getElementById(href.slice(1)) : element)?.getAttribute("d") ?? "";
  const known = lines.get(element);
  if (known?.d === d) return known;
  const line = { d, rings: (getRings(d) ?? []).map(({ d, box }) => ({ box, track: getTrack(d) })) };
  lines.set(element, line);
  return line;
}

const pen = { moveTo() {}, lineTo() {}, bezierCurveTo() {}, closePath() {} };

function isLineIn(element: Element, box: Box): boolean {
  const { width, height } = options.map.graph;
  const frame = { x: box.x0, y: box.y0, density: viewport.scale, map: { width, height } };
  const feature = pack.features[Number(element.getAttribute("data-f"))];
  const walk = feature && Coastline.isNatural(feature) ? getCoastWalk(frame, getPorts().get(feature.i)) : undefined;
  return getLine(element).rings.some(
    ({ box: around, track }) =>
      track && intersects(around, pad(box, walk?.reach ?? 0)) && traceLine(track, box, frame, pen, walk)
  );
}

/** What the pointer is on: what the browser says, unless a line over it passes by */
export function findTarget(event: Event): Element | null {
  const target = event.target instanceof Element ? event.target : null;
  const viewbox = target?.closest("#viewbox[data-held]");
  if (!target || !viewbox) return target;

  const [x, y] = getPointer(event, viewbox);
  const reach = REACH / viewport.scale;
  const box = { x0: x - reach, y0: y - reach, x1: x + reach, y1: y + reach };
  const isOver = (line: Element) => target.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING;
  const found = Array.from(viewbox.querySelectorAll(LINES)).findLast(
    line => isOver(line) && line.parentElement!.checkVisibility() && isLineIn(line, box)
  );
  return found ?? target;
}
