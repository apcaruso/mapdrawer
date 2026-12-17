import { ensureEl, getIsolines } from "@/utils";
import { buildFillPaths, drawFillPaths } from "./isoline-fills";

export function drawBiomes(): void {
  TIME && console.time("drawBiomes");

  const isolines = getIsolines(pack, cellId => pack.cells.biome[cellId], { fill: true, waterGap: true, shore: true });
  drawFillPaths(
    ensureEl("biomes"),
    buildFillPaths("biome", isolines, index => pack.biomes[index].color)
  );

  TIME && console.timeEnd("drawBiomes");
}
