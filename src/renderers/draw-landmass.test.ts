// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import type { Layer } from "@/components/layers";
import { drawLandmass } from "./draw-landmass";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

vi.mock("./tiles/tiles", () => ({ Tiles: { show: vi.fn(() => true), setShape: vi.fn() } }));

const layer = { getEl: () => document.getElementById("landmass") } as unknown as Layer;

beforeEach(() => {
  document.body.innerHTML = /* html */ `<svg><defs><g id="featurePaths"></g><mask id="land"></mask>
    <mask id="water"></mask></defs><g id="landmass"></g></svg>`;
  Object.assign(globalThis, {
    TIME: false,
    options: { map: { graph: { width: 100, height: 50 } } },
    styles: { landmass: { attrs: { fill: "#eee" } } },
    pack: { features: [0] }
  });
});

it("keeps its cover under the tiles, for the pointer to find where nothing else is", () => {
  drawLandmass(layer);
  drawLandmass(layer);
  const covers = document.querySelectorAll("#landmass > rect");
  expect(covers).toHaveLength(1);
  expect(covers[0].getAttribute("width")).toBe("100");
  expect((vi.mocked(Tiles.show).mock.calls[0][2]() as SurfaceParams).hit).toBe("fill");
});
