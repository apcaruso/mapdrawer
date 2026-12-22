import { color as d3Color } from "d3";
import { ensureEl, getIsolines } from "@/utils";
import { buildFillPaths, drawFillPaths } from "./isoline-fills";
import type { PaintOp } from "./tiles/tile-painter";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

const HALO_THINS = 0.8; // the power of the scale the halos get thinner by, see invokeActiveZooming

/** the halos as tiles, each inside the state it is of */
function describeHalos(group: Element): SurfaceParams | null {
  const { width } = styles.states.statesHalo.options;
  const ops: PaintOp[] = [];
  const shapes: [string, string][] = [];
  for (const path of group.children) {
    const index = path.id.replace("state-border", "");
    const [shape, clip] = [`statesHalo:${index}`, `statesBody:state${index}`];
    const body = document.getElementById(`state${index}`)?.getAttribute("d");
    if (!body) continue;
    shapes.push([shape, path.getAttribute("d")!], [clip, body]);
    const stroke = path.getAttribute("stroke")!;
    ops.push({ shape, clip, stroke, width, thins: HALO_THINS, cap: "round", join: "round" });
  }
  return ops.length ? { group, shapes, ops } : null;
}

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

  drawFillPaths(
    ensureEl("statesBody"),
    buildFillPaths("state", isolines, index => states[index].color!)
  );
  ensureEl("statePaths").innerHTML = clipPaths.join("");
  const halo = ensureEl("statesHalo");
  halo.innerHTML = haloPaths.join("");
  Tiles.show("statesHalo", "states", () => describeHalos(halo));

  TIME && console.timeEnd("drawStates");
}
