import { color as d3Color } from "d3";
import { Layers } from "@/components/layers";
import { ensureEl, getIsolines } from "@/utils";
import { getLandCover, getLandShapes } from "./draw-landmass";
import { buildFillPaths } from "./isoline-fills";
import { getFilter } from "./tiles/filter-style";
import type { PaintOp } from "./tiles/tile-painter";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

export function drawStates(): void {
  TIME && console.time("drawStates");
  const { cells, states } = pack;

  const renderHalo = options.app.performance.stateHalos;
  const isolines = getIsolines(pack, cellId => cells.state[cellId], {
    fill: true,
    waterGap: true,
    shore: true,
    halo: renderHalo
  });

  const clipPaths: string[] = [];
  const haloPaths: string[] = [];
  if (renderHalo) {
    for (const [index, { halo }] of Object.entries(isolines)) {
      const haloColor = d3Color(states[+index].color!)?.darker().hex() || "#666666";
      clipPaths.push(/* html */ `<clipPath id="state-clip${index}"><use href="#state${index}"/></clipPath>`);
      haloPaths.push(
        /* html */ `<path id="state-border${index}" d="${halo}" clip-path="url(#state-clip${index})" stroke="${haloColor}"/>`
      );
    }
  }

  const body = ensureEl("statesBody");
  for (const drawn of body.querySelectorAll(":scope > path")) drawn.remove(); // the tiles of the group stay
  body.insertAdjacentHTML(
    "afterbegin",
    buildFillPaths("state", isolines, index => states[index].color!)
  );
  ensureEl("statePaths").innerHTML = clipPaths.join("");
  ensureEl("statesHalo").innerHTML = haloPaths.join("");
  tileStates();

  TIME && console.timeEnd("drawStates");
}

/**
 * Show the fills of the states as tiles, as the group draws them now. The paths stay in it, unseen: the halos are
 * clipped by them, and what recolours them in place calls this again
 */
export function tileStates(): void {
  const group = document.getElementById("statesBody");
  if (group && Layers.isOn("states")) Tiles.show("states", "states", () => describeStates(group));
}

/** the fills as the group draws them, cut by its land mask: the tiles carry it */
function describeStates(group: Element): SurfaceParams | null {
  const paths = Array.from(group.querySelectorAll(":scope > path")).filter(path => path.getAttribute("d"));
  if (!paths.length) return null;
  const { fillRule, strokeLinejoin } = getComputedStyle(group);
  const rule = fillRule === "nonzero" ? "nonzero" : "evenodd";
  const join = strokeLinejoin === "round" || strokeLinejoin === "bevel" ? strokeLinejoin : "miter";
  const ops: PaintOp[] = [];
  const shapes = paths.map((path): [string, string] => {
    const shape = `states:${path.id}`;
    const stroke = path.getAttribute("stroke");
    if (stroke) ops.push({ shape, stroke, width: Number(path.getAttribute("stroke-width")), join });
    else ops.push({ shape, fill: path.getAttribute("fill") ?? "#000", rule });
    return [shape, path.getAttribute("d")!];
  });

  const filter = getFilter(group);
  // a filter that reads the alpha of the fills finds the seams between them, smoothed as the tiles paint them
  if (filter === undefined || filter?.querySelector("[in=SourceAlpha]")) return null;
  if (filter) return { group, shapes, ops }; // a filter works before the mask cuts: both stay with the group
  ops.push({ mask: getLandCover("#000") });
  return { group, shapes: [...shapes, ...getLandShapes()], ops, masked: true };
}
