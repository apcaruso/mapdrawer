// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Layer } from "@/components/layers";
import { drawRelief, isReliefShaded, removeRelief } from "./draw-relief";
import { drawReliefIcons, removeReliefIcons } from "./draw-relief-icons";
import { buildReliefField } from "./tiles/relief-field";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

vi.mock("@/components/layers", () => ({ Layers: { isOn: vi.fn(() => true) } }));
vi.mock("./draw-landmass", () => ({
  getLandShapes: () => [["feature:1", "M0,0H9V9Z"]],
  getLandCover: (fill: string) => [{ shape: "feature:1", fill }]
}));
vi.mock("./draw-relief-icons", () => ({ drawReliefIcons: vi.fn(), removeReliefIcons: vi.fn() }));
vi.mock("./tiles/tiles", () => ({ Tiles: { show: vi.fn(() => true), hide: vi.fn() } }));
vi.mock("./tiles/shade-painter", () => ({ getShade: () => new Uint8ClampedArray(4) }));
vi.mock("./tiles/relief-field", () => ({
  buildReliefField: vi.fn(() => ({ rough: new Uint8Array(1), heights: new Float32Array(1), step: 10 }))
}));

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
let layer: Layer;
let maps = 0;

const getShown = (): SurfaceParams | null =>
  (vi.mocked(Tiles.show).mock.calls.at(-1)?.[2]() as SurfaceParams | undefined) ?? null;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(Tiles.show).mockReturnValue(true);
  document.body.innerHTML = '<svg><g id="terrain"></g></svg>';
  layer = { getEl: () => document.getElementById("terrain") } as unknown as Layer;
  globalThis.options = { map: { seed: `map ${maps++}`, graph: { width: 100, height: 100 } } } as typeof options;
  globalThis.styles = { relief: { options: { look: "shaded", shade: 0.8 } } } as typeof styles;
  const cells = {
    p: [
      [10, 10],
      [50, 50]
    ],
    h: Uint8Array.from([10, 60])
  };
  globalThis.pack = { cells, rivers: [{ cells: [1, 0], discharge: 5 }] } as unknown as typeof pack;
  globalThis.Rivers = {
    addMeandering: () => [
      [50, 50, 1],
      [10, 10, 2]
    ]
  } as unknown as typeof Rivers;
});

describe("the relief", () => {
  it("is the shade of the land, on the land alone", async () => {
    drawRelief(layer);
    expect(Tiles.show).not.toHaveBeenCalled(); // the land is being worked out
    await settle();
    expect(getShown()?.ops).toEqual([
      { relief: "relief-field", strength: 0.8 },
      { mask: [{ shape: "feature:1", fill: "#000" }], name: "land" }
    ]);
    expect(vi.mocked(buildReliefField).mock.calls[0][0]).toMatchObject({
      cells: Float64Array.from([10, 10, 10, 50, 50, 60]),
      rivers: [Float64Array.from([50, 50, 10, 10])]
    });
    expect(removeReliefIcons).toHaveBeenCalled();
    expect(isReliefShaded()).toBe(true);
  });

  it("works the land out again only when it changed", async () => {
    drawRelief(layer);
    await settle();
    removeRelief();
    drawRelief(layer);
    await settle();
    expect(buildReliefField).toHaveBeenCalledTimes(1);
    expect(Tiles.show).toHaveBeenCalledTimes(2);

    pack.cells.h[0] = 40;
    drawRelief(layer);
    expect(Tiles.show).toHaveBeenCalledTimes(3); // the hills as they were, meanwhile
    await settle();
    expect(buildReliefField).toHaveBeenCalledTimes(2);
  });

  it("takes in what changed while it was at work, once", async () => {
    drawRelief(layer);
    for (const height of [30, 40, 50]) {
      pack.cells.h[0] = height;
      drawRelief(layer);
    }
    await settle();
    expect(buildReliefField).toHaveBeenCalledTimes(2);
    expect(vi.mocked(buildReliefField).mock.calls[1][0].cells[2]).toBe(50);
  });

  it("never shows the hills of another map", async () => {
    drawRelief(layer);
    await settle();
    vi.mocked(Tiles.show).mockClear();
    options.map.seed = "elsewhere";
    drawRelief(layer);
    expect(Tiles.hide).toHaveBeenCalledWith("relief-shade");
    expect(Tiles.show).not.toHaveBeenCalled();
  });

  it("is a picture of the whole map where there are no tiles, and in files", async () => {
    vi.stubGlobal("ImageData", class {});
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AA");
    vi.mocked(Tiles.show).mockReturnValue(false);
    drawRelief(layer);
    await settle();
    const image = document.querySelector("#terrain > image")!;
    expect(image.getAttribute("mask")).toBe("url(#land)");
    expect(image.getAttribute("href")).toBe("data:image/png;base64,AA");
    removeRelief();
    expect(document.querySelector("#terrain")!.childNodes).toHaveLength(0);
  });

  it("is icons where the style says so", () => {
    styles.relief.options.look = "icons";
    drawRelief(layer);
    expect(drawReliefIcons).toHaveBeenCalled();
    expect(Tiles.hide).toHaveBeenCalledWith("relief-shade");
    expect(isReliefShaded()).toBe(false);
  });
});
