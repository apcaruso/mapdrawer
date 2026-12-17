import { ensureEl, getIsolines } from "@/utils";
import { buildFillPaths, drawFillPaths } from "./isoline-fills";

export function drawReligions(): void {
  TIME && console.time("drawReligions");
  const { cells, religions } = pack;

  const isolines = getIsolines(pack, cellId => cells.religion[cellId], { fill: true, waterGap: true, shore: true });
  drawFillPaths(
    ensureEl("relig"),
    buildFillPaths("religion", isolines, index => religions[index].color!)
  );

  TIME && console.timeEnd("drawReligions");
}
