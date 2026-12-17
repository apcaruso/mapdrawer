import { ensureEl, getIsolines } from "@/utils";
import { buildFillPaths, drawFillPaths } from "./isoline-fills";

export function drawCultures(): void {
  TIME && console.time("drawCultures");
  const { cells, cultures } = pack;

  const isolines = getIsolines(pack, cellId => cells.culture[cellId], { fill: true, waterGap: true, shore: true });
  drawFillPaths(
    ensureEl("cults"),
    buildFillPaths("culture", isolines, index => cultures[index].color!)
  );

  TIME && console.timeEnd("drawCultures");
}
