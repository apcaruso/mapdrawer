// The City tool: draws on the plans of the cities. What is drawn is kept in `burg.sketch`, the rest is laid out around it
import { type D3DragEvent, drag, pointer, polygonArea, polygonContains, select } from "d3";
import { Layers } from "@/components/layers";
import { hideToolOptions, showToolOptions } from "@/components/tools/tool-options";
import { clearMainTip, tip } from "@/components/tooltips";
import { UndoHistory } from "@/components/undo-history";
import { applyDefaultViewboxEvents } from "@/components/viewbox-events";
import { viewport } from "@/components/viewport";
import type { Burg } from "@/generators/burgs-generator";
import {
  type CityOutline,
  getCityPeople,
  getCityRadius,
  getCitySize,
  type OutlinedWard,
  outlineCity,
  type WardKind
} from "@/generators/city-generator";
import { type DrawnLandmark, getLandmark, LANDMARK_KINDS, type LandmarkKind } from "@/generators/city-landmarks";
import { type CitySketch, DRAWN_WARDS, type DrawnWardKind, isEmptySketch } from "@/generators/city-sketch";
import { getShownCity, redrawCity } from "@/renderers/draw-cities";
import type { City } from "@/renderers/tiles/city-painter";
import { Tiles } from "@/renderers/tiles/tiles";
import { ensureEl, rn } from "@/utils";
import { getLongestSide, type Point } from "@/utils/convexUtils";
import { getMetersInMapUnit } from "@/utils/unitUtils";

type Mode = "wards" | "streets" | "walls" | "buildings" | "erase";

const MODES: Record<Mode, { name: string; hint: string }> = {
  wards: {
    name: "Quarters",
    hint: "drag over the quarters to paint them, past the last houses to make the city larger"
  },
  streets: { name: "Streets", hint: "drag along the way of a main street" },
  walls: { name: "Walls", hint: "drag around what the walls hold: all of it becomes city" },
  buildings: { name: "Buildings", hint: "click to place a building, drag to turn it; drag a placed one to move it" },
  erase: { name: "Erase", hint: "click on what you have drawn to take it away: the city fills the place by itself" }
};

const WARDS: Record<DrawnWardKind | "auto", string> = {
  rich: "Rich houses",
  craft: "Craftsmen",
  poor: "Poor houses",
  harbour: "Warehouses",
  suburb: "Outskirts",
  park: "Park",
  plaza: "Square",
  field: "Open land",
  auto: "Automatic"
};
const WARD_COLORS: Record<DrawnWardKind | "auto", string> = {
  rich: "#d9a441",
  craft: "#c65b3c",
  poor: "#7a4a3a",
  harbour: "#4a7fa5",
  suburb: "#b79a6b",
  park: "#4f9a4f",
  plaza: "#f0e2b6",
  field: "#ffffff",
  auto: "#888888"
};

const CITY_VIEW = 0.35; // of the view a city takes on each side of its middle once shown
const AROUND = 1.6; // of the size of a city its tools reach
const GRIP = 12; // px a line is picked from
const LEAST_STREET = 40; // metres
const LEAST_WALLED = 4000; // square metres

const settings = {
  mode: "wards" as Mode,
  ward: "craft" as DrawnWardKind | "auto",
  building: "church" as LandmarkKind
};
let events: AbortController | null = null;
let space = false; // space + drag pans the map instead of drawing
let target: number | null = null; // the burg whose city was drawn or pointed at last

function start(): boolean {
  if (customization) {
    tip("Please exit the active edit mode first", false, "error");
    return false;
  }
  stop();
  Layers.show("cities", "burgIcons");
  showOptions();
  attach();
  return true;
}

function stop(): void {
  events?.abort();
  events = null;
  space = false;
  document.getElementById(DRAFT_ID)?.remove();
  hideToolOptions();
  clearMainTip();
  applyDefaultViewboxEvents();
}

const getStatus = (): string =>
  getCities().length
    ? `City: ${MODES[settings.mode].hint}`
    : "City: zoom in on a city to draw it, or click on one to go there";

const showStatus = (): void => tip(getStatus(), true);

// --- options

const getOptions = (choices: [string, string][], selected: string) =>
  choices
    .map(([value, name]) => `<option value="${value}" ${value === selected ? "selected" : ""}>${name}</option>`)
    .join("");

const toName = (kind: string) => kind[0].toUpperCase() + kind.slice(1);

function showOptions(): void {
  const { mode, ward, building } = settings;
  const modes = Object.entries(MODES)
    .map(([id, { name, hint }]) => `<button data-mode="${id}" data-tip="${name}: ${hint}">${name}</button>`)
    .join("");
  const wards = getOptions(
    [...DRAWN_WARDS, "auto" as const].map(kind => [kind, WARDS[kind]]),
    ward
  );
  const buildings = getOptions(
    LANDMARK_KINDS.map(kind => [kind, toName(kind)]),
    building
  );
  const bar = showToolOptions(
    "City",
    /* html */ `<span id="cityToolName"></span>
      <div class="toolOptionsChoice">${modes}</div>
      <label data-for="wards" data-tip="What the quarters under the pointer become"><select id="cityToolWard">${wards}</select></label>
      <label data-for="buildings" data-tip="What is built where you click"><select id="cityToolBuilding">${buildings}</select></label>
      <button id="cityToolReset" data-tip="Take away all that is drawn in this city, and leave it as it was laid out">Reset</button>`
  );
  ensureEl<HTMLSelectElement>("cityToolWard").addEventListener("change", event => {
    settings.ward = (event.currentTarget as HTMLSelectElement).value as typeof settings.ward;
  });
  ensureEl<HTMLSelectElement>("cityToolBuilding").addEventListener("change", event => {
    settings.building = (event.currentTarget as HTMLSelectElement).value as LandmarkKind;
  });
  ensureEl("cityToolReset").addEventListener("click", reset);
  bar.addEventListener("click", event => {
    const { mode } = (event.target as HTMLElement).dataset;
    if (mode) setMode(mode as Mode);
  });
  setMode(mode);
}

function setMode(mode: Mode): void {
  settings.mode = mode;
  const bar = document.getElementById("toolOptions");
  for (const button of bar?.querySelectorAll<HTMLElement>("[data-mode]") ?? [])
    button.classList.toggle("pressed", button.dataset.mode === mode);
  for (const label of bar?.querySelectorAll<HTMLElement>("[data-for]") ?? []) label.hidden = label.dataset.for !== mode;
  showTarget();
  showStatus();
  clearDraft();
}

function showTarget(): void {
  const burg = getTarget();
  ensureEl("cityToolName").textContent = burg?.name ?? "";
  ensureEl<HTMLButtonElement>("cityToolReset").disabled = !burg?.sketch;
}

// --- cities

const getTarget = (): Burg | undefined => (target ? pack.burgs[target] : undefined);
const getSize = (burg: Burg): number => getCitySize(getCityPeople(burg), burg.sketch) / getMetersInMapUnit();

/** the cities whose plans are on screen */
const getCities = (): Burg[] => pack.burgs.filter(burg => burg.i && !burg.removed && getShownCity(burg.i));

/** the city a point is in, or right outside of */
function getCityAt([x, y]: Point): Burg | undefined {
  const margin = 150 / getMetersInMapUnit();
  const getFar = (burg: Burg) => Math.hypot(x - burg.x, y - burg.y) / (getSize(burg) * AROUND + margin);
  let [nearest, least]: [Burg | undefined, number] = [undefined, 1];
  for (const burg of getCities()) if (getFar(burg) < least) [nearest, least] = [burg, getFar(burg)];
  return nearest;
}

const outlines = new Map<string, CityOutline>(); // of the cities pointed at last
const KNOWN_OUTLINES = 4;

function getOutline({ key, site }: City): CityOutline {
  const outline = outlines.get(key) ?? outlineCity(site);
  outlines.delete(key);
  outlines.set(key, outline);
  if (outlines.size > KNOWN_OUTLINES) outlines.delete(outlines.keys().next().value!);
  return outline;
}

/** show a city whole, down to its streets */
function goTo(burgId: number): void {
  const burg = pack.burgs[burgId];
  zoomTo(burg.x, burg.y, Math.max((CITY_VIEW * Math.min(viewport.width, viewport.height)) / getSize(burg), 8), 2000);
}

/** a click with no city around goes to the nearest one */
function approach([x, y]: Point): void {
  const getFar = (burg: Burg) => Math.hypot(burg.x - x, burg.y - y);
  const burgs = pack.burgs.filter(burg => burg.i && !burg.removed);
  if (!burgs.length) return void tip("There is no city yet: place one with the Burg tool", false, "warn", 4000);
  const nearest = burgs.reduce((best, burg) => (getFar(burg) < getFar(best) ? burg : best));
  if (getFar(nearest) * viewport.scale > 60) return void tip("Click on a city to go there", false, "warn", 3000);
  goTo(nearest.i);
}

// --- the pointer

/** a gesture over a city: what it does as it goes on, and in the end. Places are in metres from the middle of the city */
interface Gesture {
  move?: (place: Point) => void;
  end: (place: Point) => void;
}

const toPlace = (burg: Burg, [x, y]: Point): Point => {
  const meters = getMetersInMapUnit();
  return [(x - burg.x) * meters, (y - burg.y) * meters];
};

function attach(): void {
  events = new AbortController();
  const { signal } = events;
  const trackSpace = (event: KeyboardEvent) => {
    if (event.code === "Space") space = event.type === "keydown";
  };
  document.addEventListener("keydown", trackSpace, { signal });
  document.addEventListener("keyup", trackSpace, { signal });
  window.addEventListener("blur", () => (space = false), { signal });

  const viewbox = ensureEl<SVGGElement>("viewbox");
  let isDragging = false;
  select<SVGGElement, unknown>("#viewbox")
    .style("cursor", "crosshair")
    .on("click", null)
    .on("touchmove mousemove", (event: MouseEvent) => {
      if (!isDragging) hover(pointer(event, viewbox) as Point);
    })
    .call(
      drag<SVGGElement, unknown>()
        .container(() => viewbox)
        .filter(event => !space && !event.button)
        .on("start", (event: D3DragEvent<SVGGElement, unknown, unknown>) => {
          const point: Point = [event.x, event.y];
          const burg = getCityAt(point);
          if (!burg) {
            if (getCities().length) tip("Draw in a city, or right outside of it", false, "warn", 3000);
            else approach(point);
            return;
          }
          setTarget(burg);
          const gesture = begin(burg, toPlace(burg, point));
          if (!gesture) return;
          isDragging = true;
          event
            .on("drag", ({ x, y }) => gesture.move?.(toPlace(burg, [x, y])))
            .on("end", ({ x, y }) => {
              isDragging = false;
              gesture.end(toPlace(burg, [x, y]));
            });
        })
    );
}

function setTarget(burg: Burg): void {
  if (target === burg.i) return;
  target = burg.i;
  showTarget();
  showStatus();
}

function hover(point: Point): void {
  const burg = getCityAt(point);
  if (!burg) {
    clearDraft();
    return;
  }
  setTarget(burg);
  const [place, draft] = [toPlace(burg, point), getDraft(burg)];
  const { mode, ward, building } = settings;
  if (mode === "wards") draft.fill(getWard(burg, place)?.ring, WARD_COLORS[ward]);
  else if (mode === "buildings") {
    const held = findLandmark(burg, place);
    draft.building(held ?? { kind: building, x: place[0], y: place[1], turn: getTurn(burg, place) });
  } else if (mode === "erase") draft.mark(findDrawn(burg, place));
  else draft.clear();
}

function begin(burg: Burg, place: Point): Gesture | undefined {
  const { mode } = settings;
  if (mode === "wards") return paintWards(burg, place);
  if (mode === "streets") return drawLine(burg, place, false, line => addStreet(burg, line));
  if (mode === "walls") return drawLine(burg, place, true, line => raiseWalls(burg, line));
  if (mode === "buildings") return placeBuilding(burg, place);
  return { end: place => erase(burg, place) };
}

// --- what is drawn

const round = ([x, y]: Point): Point => [rn(x, 1), rn(y, 1)];

function startSketch(burg: Burg): CitySketch {
  const city = getShownCity(burg.i);
  const find = (kind: WardKind) => city && getOutline(city).wards.find(ward => ward.kind === kind)?.place;
  return { radius: getCityRadius(Math.round(getCityPeople(burg))), temple: find("temple"), citadel: find("citadel") };
}

/** change what is drawn in a city, as a step that can be undone */
function record(burg: Burg, label: string, change: (sketch: CitySketch) => void): void {
  const size = getSize(burg);
  let isResized = false;
  const show = () => {
    redrawCity(pack.burgs[burg.i]);
    if (isResized) Layers.draw("burgIcons", "countryside"); // both make room for the city
    if (events) showTarget();
  };
  UndoHistory.record({ label, domains: ["burgs.sketch", "burgs.walls"], layers: [], after: show }, () => {
    const sketch = structuredClone(burg.sketch) ?? startSketch(burg);
    change(sketch);
    for (const key of ["wards", "streets", "walls", "landmarks"] as const) if (!sketch[key]?.length) delete sketch[key];
    if (isEmptySketch(sketch)) delete burg.sketch;
    else burg.sketch = sketch;
    isResized = getSize(burg) !== size;
  });
  show();
  Tiles.whenSettled(clearDraft); // until then the draft shows what is coming
}

function getWalls(burg: Burg): Point[][] {
  const city = getShownCity(burg.i);
  return city ? getOutline(city).walls : [];
}

function getWard(burg: Burg, [x, y]: Point): OutlinedWard | undefined {
  const city = getShownCity(burg.i);
  const ward = city && getOutline(city).find(x, y);
  return ward?.isShore ? undefined : ward;
}

function isWater(burg: Burg, { x, y }: DrawnLandmark): boolean {
  const city = getShownCity(burg.i);
  return Boolean(city && getOutline(city).isWater(x, y));
}

function refuse(): void {
  clearDraft();
  tip("Nothing can be built on the water", false, "warn", 3000);
}

function paintWards(burg: Burg, start: Point): Gesture {
  const painted = new Set<OutlinedWard>();
  const draft = getDraft(burg);
  let last = start;
  const paint = (place: Point) => {
    const ward = getWard(burg, place);
    if (!ward || painted.has(ward)) return;
    painted.add(ward);
    draft.fill(ward.ring, WARD_COLORS[settings.ward], true);
  };
  const move = (place: Point) => {
    const steps = Math.ceil(Math.hypot(place[0] - last[0], place[1] - last[1]) / 25);
    for (let i = 1; i <= steps; i++)
      paint([last[0] + ((place[0] - last[0]) * i) / steps, last[1] + ((place[1] - last[1]) * i) / steps]);
    last = place;
  };
  draft.clear();
  paint(start);
  return {
    move,
    end: () => {
      if (!painted.size) return refuse();
      const { ward: kind } = settings;
      record(burg, "Paint quarters", sketch => {
        const kept = (sketch.wards ?? []).filter(({ x, y }) => !painted.has(getWard(burg, [x, y])!));
        const added = Array.from(painted, ({ place }) => round(place));
        sketch.wards = kind === "auto" ? kept : [...kept, ...added.map(([x, y]) => ({ kind, x, y }))];
      });
    }
  };
}

function drawLine(burg: Burg, start: Point, isClosed: boolean, onEnd: (line: Point[]) => void): Gesture {
  const line = [start];
  const draft = getDraft(burg);
  return {
    move: place => {
      line.push(place);
      draft.line(line, isClosed);
    },
    end: () => onEnd(simplify(line))
  };
}

/** the corners of a hand drawn line, a step apart */
function simplify(line: Point[], step = 12): Point[] {
  const kept = [line[0]];
  for (const [x, y] of line) {
    const [lastX, lastY] = kept[kept.length - 1];
    if (Math.hypot(x - lastX, y - lastY) >= step) kept.push([x, y]);
  }
  const last = line[line.length - 1];
  if (kept.length > 1) kept[kept.length - 1] = last;
  return kept.map(round);
}

const getLength = (line: Point[]): number =>
  line.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - line[i][0], y - line[i][1]), 0);

function addStreet(burg: Burg, line: Point[]): void {
  if (getLength(line) < LEAST_STREET) {
    clearDraft();
    return void tip("Drag along the way of the street", false, "warn", 3000);
  }
  record(burg, "Draw street", sketch => {
    sketch.streets = [...(sketch.streets ?? []), line];
  });
}

/** a ring takes the place of the ones it meets; one apart from them joins them */
function raiseWalls(burg: Burg, ring: Point[]): void {
  if (ring.length < 4 || Math.abs(polygonArea(ring)) < LEAST_WALLED) {
    clearDraft();
    return void tip("Drag around what the walls hold", false, "warn", 3000);
  }
  const isApart = (other: Point[]) =>
    !other.some(point => polygonContains(ring, point)) && !ring.some(point => polygonContains(other, point));
  record(burg, "Draw walls", sketch => {
    sketch.walls = [...(sketch.walls ?? []).filter(isApart), ring];
    burg.walls = 1;
  });
}

/** along the longest street around */
function getTurn(burg: Burg, place: Point): number {
  const ring = getWard(burg, place)?.ring;
  if (!ring) return 0;
  const side = getLongestSide(ring);
  const [[ax, ay], [bx, by]] = [ring[side], ring[(side + 1) % ring.length]];
  const turn = Math.atan2(by - ay, bx - ax);
  return Math.cos(turn) < 0 ? turn + Math.PI : turn; // looking east rather than west
}

function placeBuilding(burg: Burg, start: Point): Gesture {
  const held = findLandmark(burg, start);
  const draft = getDraft(burg);
  if (held) {
    const moved = { ...held };
    return {
      move: ([x, y]) => {
        [moved.x, moved.y] = round([held.x + x - start[0], held.y + y - start[1]]);
        draft.building(moved);
      },
      end: () => {
        if (moved.x === held.x && moved.y === held.y) return;
        if (isWater(burg, moved)) return refuse();
        record(burg, `Move ${held.kind}`, sketch => {
          sketch.landmarks = sketch.landmarks!.map(one => (isSame(one, held) ? moved : one));
        });
      }
    };
  }

  const [x, y] = round(start);
  const building: DrawnLandmark = { kind: settings.building, x, y, turn: rn(getTurn(burg, start), 3) };
  draft.building(building);
  return {
    move: place => {
      if (Math.hypot(place[0] - x, place[1] - y) < 10) return;
      building.turn = rn(Math.atan2(place[1] - y, place[0] - x), 3);
      draft.building(building);
    },
    end: () => {
      if (isWater(burg, building)) return refuse();
      record(burg, `Add ${building.kind}`, sketch => {
        sketch.landmarks = [...(sketch.landmarks ?? []), building];
      });
    }
  };
}

const isSame = (a: DrawnLandmark, b: DrawnLandmark) => a.kind === b.kind && a.x === b.x && a.y === b.y;

const findLandmark = ({ sketch }: Burg, place: Point): DrawnLandmark | undefined =>
  sketch?.landmarks?.findLast(landmark => polygonContains(getLandmark(landmark).yard, place));

type Drawn =
  | { key: "landmarks"; index: number; ring: Point[] }
  | { key: "streets" | "walls"; index: number; line: Point[]; isClosed: boolean }
  | { key: "raised"; index: number; line: Point[]; isClosed: boolean } // walls the city has by itself
  | { key: "wards"; index: number; ring: Point[] };

/** what is drawn under the pointer, what stands on the ground first */
function findDrawn(burg: Burg, place: Point): Drawn | undefined {
  const { landmarks = [], streets = [], walls = [], wards = [] } = burg.sketch ?? {};
  const held = findLandmark(burg, place);
  if (held) return { key: "landmarks", index: landmarks.indexOf(held), ring: getLandmark(held).yard };

  const grip = (GRIP / viewport.scale) * getMetersInMapUnit();
  for (const [key, lines] of Object.entries({ streets, walls }) as ["streets" | "walls", Point[][]][]) {
    const isClosed = key === "walls";
    const index = lines.findIndex(line => getDistance(place, isClosed ? [...line, line[0]] : line) < Math.max(grip, 6));
    if (index >= 0) return { key, index, line: lines[index], isClosed };
  }
  const raised = burg.walls && !walls.length ? getWalls(burg) : [];
  const index = raised.findIndex(line => getDistance(place, line) < Math.max(grip, 6));
  if (index >= 0) return { key: "raised", index, line: raised[index], isClosed: false };

  const ward = getWard(burg, place);
  const mark = ward ? wards.findLastIndex(({ x, y }) => getWard(burg, [x, y]) === ward) : -1;
  return mark >= 0 ? { key: "wards", index: mark, ring: ward!.ring } : undefined;
}

function getDistance([x, y]: Point, line: Point[]): number {
  let nearest = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [[ax, ay], [bx, by]] = [line[i - 1], line[i]];
    const [dx, dy] = [bx - ax, by - ay];
    const share = Math.min(Math.max(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0), 1);
    nearest = Math.min(nearest, Math.hypot(ax + dx * share - x, ay + dy * share - y));
  }
  return nearest;
}

const NAMES: Record<Drawn["key"], string> = {
  landmarks: "building",
  streets: "street",
  walls: "walls",
  raised: "walls",
  wards: "quarter"
};

function erase(burg: Burg, place: Point): void {
  const drawn = findDrawn(burg, place);
  if (!drawn) return void tip("There is nothing drawn here", false, "warn", 2000);
  record(burg, `Erase ${NAMES[drawn.key]}`, sketch => {
    if (drawn.key === "raised") burg.walls = 0;
    else sketch[drawn.key]!.splice(drawn.index, 1);
  });
}

function reset(): void {
  const burg = getTarget();
  if (burg?.sketch)
    record(burg, "Reset city", sketch => Object.assign(sketch, { wards: [], streets: [], walls: [], landmarks: [] }));
}

// --- the draft shown over the map

const DRAFT_ID = "cityDraft";

const clearDraft = (): void => document.getElementById(DRAFT_ID)?.replaceChildren();

/** a drawing over a city, in its own metres: map units are too coarse for a browser this deep */
function getDraft(burg: Burg) {
  const group =
    document.getElementById(DRAFT_ID) ??
    ensureEl("debug").appendChild(document.createElementNS("http://www.w3.org/2000/svg", "g"));
  group.id = DRAFT_ID;
  group.setAttribute("transform", `translate(${burg.x} ${burg.y}) scale(${1 / getMetersInMapUnit()})`);
  group.style.pointerEvents = "none";

  const add = (rings: Point[][], isClosed: boolean, style: string) => {
    const path = group.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "path"));
    path.setAttribute("d", rings.map(ring => `M${ring.map(round).join("L")}${isClosed ? "Z" : ""}`).join(""));
    path.setAttribute(
      "style",
      `vector-effect: non-scaling-stroke; stroke-linejoin: round; stroke-linecap: round; ${style}`
    );
  };
  const clear = () => group.replaceChildren();
  return {
    clear,
    fill(ring: Point[] | undefined, color: string, isAdded = false) {
      if (!isAdded) clear();
      if (ring) add([ring], true, `fill: ${color}; fill-opacity: 0.45; stroke: ${color}; stroke-width: 2`);
    },
    line(line: Point[], isClosed: boolean) {
      clear();
      const fill = isClosed ? "rgba(77, 72, 67, 0.15)" : "none";
      add([line], isClosed, `fill: ${fill}; stroke: ${isClosed ? "#4d4843" : "#fff6da"}; stroke-width: 5`);
    },
    building(building: DrawnLandmark) {
      clear();
      const { rings, yard, walls } = getLandmark(building);
      add([yard], true, "fill: #cfd3a4; fill-opacity: 0.6; stroke: #4d4843; stroke-width: 1");
      add(rings, true, "fill: #6b6f86; stroke: #333; stroke-width: 1");
      if (walls.length) add(walls, false, "fill: none; stroke: #4d4843; stroke-width: 3");
    },
    mark(drawn: Drawn | undefined) {
      clear();
      const style = "stroke: #d4321f; stroke-width: 4";
      if (!drawn) return;
      if ("ring" in drawn) add([drawn.ring], true, `fill: #d4321f; fill-opacity: 0.3; ${style}`);
      else add([drawn.line], drawn.isClosed, `fill: none; ${style}`);
    }
  };
}

export const CityTool = { start, stop, getStatus, goTo };
