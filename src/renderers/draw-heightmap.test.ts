// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import defaults from "@/generators/default-styles.json";

let Terrain: typeof import("@/generators/terrain").Terrain;
let drawHeightmap: typeof import("./draw-heightmap").drawHeightmap;

beforeAll(async () => {
  await import("@/generators");
  ({ Terrain } = await import("@/generators/terrain"));
  ({ drawHeightmap } = await import("./draw-heightmap"));
});

beforeEach(async () => {
  const { BlankWorldPipeline } = await import("@/generators/blank-world");
  options = Options.getDefaultOptions();
  options.map.seed = "heights";
  options.map.graph = { width: 400, height: 300, points: 2000, stable: true };
  globalThis.grid = {} as typeof grid;
  globalThis.pack = {} as typeof pack;
  await BlankWorldPipeline.run({});

  document.body.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg">
    <g id="terrs"><g id="oceanHeights"></g><g id="landHeights"></g></g>
  </svg>`;
  const styles = structuredClone(defaults);
  styles.heightmap.oceanHeights.options.render = true;
  vi.stubGlobal("styles", styles);
  vi.stubGlobal("customization", 0);
  vi.stubGlobal("getColorScheme", () => (t: number) => `rgb(${Math.round(t * 255)},0,0)`);
  vi.stubGlobal("getColor", (height: number) => `rgb(0,${height},0)`);
});

afterEach(() => vi.unstubAllGlobals());

/** heights for the cells within a radius of a point: a cone, so many levels are drawn */
function cone(x: number, y: number, radius: number, peak: number): Map<number, number> {
  return new Map(
    Pack.findAll(x, y, radius).map(cell => {
      const [cx, cy] = pack.cells.p[cell];
      return [cell, Math.round(peak - ((peak - 22) * Math.hypot(cx - x, cy - y)) / radius)];
    })
  );
}

const terrs = () => document.getElementById("terrs")!;
const level = (height: number) => terrs().querySelector(`#landHeights path[data-height="${height}"]`);
const levels = () =>
  Array.from(terrs().querySelectorAll("#landHeights path"), path => Number(path.getAttribute("data-height")));

test("after an edit the fills are those of a draw from nothing, and the untouched heights are not rewritten", () => {
  Terrain.setHeights(cone(200, 150, 90, 80));
  drawHeightmap();
  const top = Math.max(...levels());
  expect(top).toBeGreaterThan(40);
  const high = level(top)!;

  Terrain.setHeights(cone(90, 150, 40, 30)); // new lowland: the heights from the sea up to 30
  const setAttribute = vi.spyOn(high, "setAttribute");
  drawHeightmap();
  const reused = terrs().innerHTML;

  expect(level(top)).toBe(high);
  expect(setAttribute).not.toHaveBeenCalled();

  grid.vertices = { ...grid.vertices }; // another graph, as far as the renderer knows: nothing is reused
  drawHeightmap();
  expect(terrs().innerHTML).toBe(reused);
});

test("a height that empties loses its fill, one that appears gains it", () => {
  Terrain.setHeights(cone(200, 150, 60, 60));
  drawHeightmap();
  const top = Math.max(...levels());
  expect(top).toBeGreaterThan(40);

  Terrain.setHeights(new Map(Pack.findAll(200, 150, 60).map(cell => [cell, 35])));
  drawHeightmap();

  expect(level(top)).toBeNull();
  expect(level(35)).not.toBeNull();
  const reused = terrs().innerHTML;
  grid.vertices = { ...grid.vertices };
  drawHeightmap();
  expect(terrs().innerHTML).toBe(reused);
});
