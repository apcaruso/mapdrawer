import { ensureEl, getIsolines } from "@/utils";
import { buildFillPaths, drawFillPaths } from "./isoline-fills";

export function drawProvinces(): void {
  TIME && console.time("drawProvinces");
  const { cells, provinces } = pack;

  const isolines = getIsolines(pack, cellId => cells.province[cellId], { fill: true, waterGap: true, shore: true });
  const layer = ensureEl("provs");
  // the group is kept from one draw to the next, with its tiles
  if (!layer.querySelector(":scope > #provincesBody")) layer.innerHTML = /* html */ `<g id="provincesBody"></g>`;
  drawFillPaths(
    layer.firstElementChild!,
    buildFillPaths("province", isolines, index => provinces[index].color!)
  );

  TIME && console.timeEnd("drawProvinces");
}
