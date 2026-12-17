import { polygonArea, select } from "d3";
import { Layers } from "@/components/layers";
import type { Ice } from "@/generators/ice-generator";
import { rn } from "@/utils";
import { getShadow } from "./tiles/filter-style";
import { getLineStyle } from "./tiles/line-style";
import type { PaintOp } from "./tiles/tile-painter";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

const SHAPE = "ice";
let isEdited = false; // the editor moves the polygons themselves: the ice is drawn as shapes meanwhile

export const drawIce = (): void => {
  TIME && console.time("drawIce");

  const group = document.getElementById("ice");
  for (const drawn of group?.querySelectorAll(":scope > polygon") ?? []) drawn.remove(); // the tiles of the layer stay
  group?.insertAdjacentHTML(
    "beforeend",
    pack.ice.map((ice: Ice) => (ice.type === "glacier" ? getGlacierHtml(ice) : getIcebergHtml(ice))).join("")
  );
  tile();

  TIME && console.timeEnd("drawIce");
};

/** The ice editor is open or closed. Closed, the shapes stay seen until the tiles show them */
export function setIceEdited(edited: boolean): void {
  isEdited = edited;
  const group = document.getElementById("ice");
  group?.toggleAttribute("data-shaped", !edited);
  tile();
  handBack();
}

function handBack(): void {
  if (isEdited) return;
  if (!Tiles.isSettled()) return void requestAnimationFrame(handBack);
  document.getElementById("ice")?.removeAttribute("data-shaped");
}

/** Show the ice as tiles where it can be. The tiles go under the polygons, which stay for the pointer to find */
function tile(): void {
  const group = document.getElementById("ice");
  if (!group || !Layers.isOn("ice")) return;
  if (!Tiles.show("ice", "ice", () => describeIce(group))) return;
  const tiles = group.querySelector(":scope > .tiles");
  if (tiles && tiles !== group.firstElementChild) group.prepend(tiles);
}

/** the outline of a piece of ice where it is drawn, wound like the others: where two overlap there is no hole */
function toPath({ points, offset: [dx, dy] = [0, 0] }: Ice): string {
  const ring = polygonArea(points) < 0 ? [...points].reverse() : points;
  return `M${ring.map(([x, y]) => `${rn(x + dx, 2)},${rn(y + dy, 2)}`).join("L")}Z`;
}

/** the ice as one shape, filled and outlined, over the shadow of its filter: the tiles carry that filter */
function describeIce(group: Element): SurfaceParams | null {
  const style = getComputedStyle(group);
  const line = getLineStyle(group);
  const shadow = getShadow(group);
  const isPlain = line !== undefined && shadow !== undefined && !style.fill.includes("url(");
  if (isEdited || !pack.ice.length || !isPlain) return null;

  const ops: PaintOp[] = [];
  if (style.fill !== "none")
    ops.push({ shape: SHAPE, fill: style.fill, alpha: Number(style.fillOpacity), rule: "nonzero" });
  if (line) ops.push({ shape: SHAPE, ...line });
  if (shadow && ops.length) ops.push({ shadow });
  return { group, shapes: [[SHAPE, pack.ice.map(toPath).join("")]], ops, hit: "fill", filtered: Boolean(shadow) };
}

export const redrawIceberg = (id: number): void => {
  const iceberg = pack.ice.find((element: Ice) => element.i === id);
  let el = select("#ice").selectAll<SVGPolygonElement, unknown>(`polygon[data-id="${id}"]:not([type="glacier"])`);
  if (!iceberg && !el.empty()) {
    el.remove();
  } else if (iceberg) {
    if (el.empty()) {
      // Create new element if it doesn't exist
      const polygon = getIcebergHtml(iceberg);
      select<SVGGElement, unknown>("#ice").node()?.insertAdjacentHTML("beforeend", polygon);
      el = select("#ice").selectAll<SVGPolygonElement, unknown>(`polygon[data-id="${id}"]:not([type="glacier"])`);
    }
    el.attr("points", iceberg.points.toString());
    el.attr("transform", iceberg.offset ? `translate(${iceberg.offset[0]},${iceberg.offset[1]})` : null);
  }
  tile();
};

export const redrawGlacier = (id: number): void => {
  const glacier = pack.ice.find((element: Ice) => element.i === id);
  let el = select("#ice").selectAll<SVGPolygonElement, unknown>(`polygon[data-id="${id}"][type="glacier"]`);
  if (!glacier && !el.empty()) {
    el.remove();
  } else if (glacier) {
    if (el.empty()) {
      // Create new element if it doesn't exist
      const polygon = getGlacierHtml(glacier);
      select<SVGGElement, unknown>("#ice").node()?.insertAdjacentHTML("beforeend", polygon);
      el = select("#ice").selectAll<SVGPolygonElement, unknown>(`polygon[data-id="${id}"][type="glacier"]`);
    }
    el.attr("points", glacier.points.toString());
    el.attr("transform", glacier.offset ? `translate(${glacier.offset[0]},${glacier.offset[1]})` : null);
  }
  tile();
};

function getGlacierHtml(glacier: Ice): string {
  return /*html*/ `<polygon points="${glacier.points.toString()}" type="glacier" data-id="${glacier.i}" ${glacier.offset ? `transform="translate(${glacier.offset[0]},${glacier.offset[1]})"` : ""}/>`;
}

function getIcebergHtml(iceberg: Ice): string {
  return /*html*/ `<polygon points="${iceberg.points.toString()}" data-id="${iceberg.i}" ${iceberg.offset ? `transform="translate(${iceberg.offset[0]},${iceberg.offset[1]})"` : ""}/>`;
}
