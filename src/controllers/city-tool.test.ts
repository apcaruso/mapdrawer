// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Point } from "@/types/global";

const mocks = vi.hoisted(() => ({ city: undefined as unknown, redrawn: 0, goals: [] as unknown[][] }));
vi.mock("@/components/viewbox-events", () => ({ applyDefaultViewboxEvents: vi.fn() }));
vi.mock("@/components/dialog/dialog-helpers", () => ({ refreshEditors: vi.fn() }));
vi.mock("@/components/layers", () => ({ Layers: { show: vi.fn(), draw: vi.fn() } }));
vi.mock("@/renderers/tiles/tiles", () => ({ Tiles: { whenSettled: (run: () => void) => run() } }));
vi.mock("@/renderers/draw-cities", () => ({
  getShownCity: (id: number) => (id === 1 ? mocks.city : undefined),
  redrawCity: (burg: { sketch?: object; walls?: number }) => {
    const { site } = mocks.city as { site: object };
    const next = { ...site, sketch: burg.sketch, hasWalls: Boolean(burg.walls) };
    mocks.city = { key: String(++mocks.redrawn), site: next };
  }
}));

import "@/generators/styles";
import { UndoHistory } from "@/components/undo-history";
import type { Burg } from "@/generators/burgs-generator";
import { CityTool } from "./city-tool";

const MIDDLE = 500; // of the city, a unit of the map to a metre
let burg: Burg;

/** press, move and release the pointer at places of the city, in metres from its middle */
async function drag(...places: Point[]): Promise<void> {
  const view = document.defaultView!;
  const send = (target: EventTarget, type: string, [x, y]: Point) => {
    const event = new view.MouseEvent(type, { bubbles: true, clientX: MIDDLE + x, clientY: MIDDLE + y });
    Object.defineProperty(event, "view", { value: view });
    target.dispatchEvent(event);
  };
  send(document.getElementById("viewbox")!, "mousemove", places[0]);
  send(document.getElementById("viewbox")!, "mousedown", places[0]);
  for (const place of places.slice(1)) send(view, "mousemove", place);
  send(view, "mouseup", places.at(-1)!);
  await new Promise(resolve => setTimeout(resolve)); // d3 holds back the click that follows a drag
}

const pick = (mode: string) => document.querySelector<HTMLElement>(`#toolOptions [data-mode=${mode}]`)!.click();
const choose = (id: string, value: string) => {
  const select = document.getElementById(id) as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event("change"));
};

beforeEach(() => {
  document.body.innerHTML = /* html */ `<div id="tooltip"></div><svg id="map"><g id="viewbox"><g id="debug"></g></g></svg>`;
  options.map.units.population = { scale: 1000, urbanization: { rate: 1, density: 10 } } as never;
  Object.assign(options.map.units.distance, { unit: "km", scale: 0.001 });
  burg = { i: 1, x: MIDDLE, y: MIDDLE, name: "Aba", population: 9, walls: 0 } as Burg;
  const site = { seed: 7, people: 9000, hasPlaza: true, roads: [], shores: [] };
  Object.assign(mocks, { city: { key: `start ${++mocks.redrawn}`, site }, goals: [] });
  Object.assign(globalThis, {
    customization: 0,
    pack: { burgs: [0, burg], cells: {} },
    zoomTo: (...goal: unknown[]) => mocks.goals.push(goal)
  });
  UndoHistory.clear();
  CityTool.start();
});

describe("CityTool", () => {
  it("paints the wards the pointer passes, and gives them back", async () => {
    pick("wards");
    choose("cityToolWard", "park");
    await drag([-200, 0], [200, 0]);
    const count = burg.sketch!.wards!.length;
    expect(count).toBeGreaterThan(2);
    expect(new Set(burg.sketch!.wards!.map(({ kind }) => kind))).toEqual(new Set(["park"]));

    choose("cityToolWard", "field");
    await drag([-200, 0]);
    expect(burg.sketch!.wards).toHaveLength(count); // another mark for the same ward takes its place
    choose("cityToolWard", "auto");
    await drag([-200, 0], [200, 0]);
    expect(burg.sketch).toBeUndefined();
  });

  it("draws streets, and nothing for a mere click", async () => {
    pick("streets");
    await drag([0, 0], [5, 0]);
    expect(burg.sketch).toBeUndefined();
    await drag([-100, 50], [0, 60], [100, 50]);
    expect(burg.sketch!.streets).toEqual([
      [
        [-100, 50],
        [0, 60],
        [100, 50]
      ]
    ]);
  });

  it("raises walls: a ring takes the place of the ones it meets, and stands beside the others", async () => {
    pick("walls");
    const ring = (x: number, half: number) =>
      drag([x - half, -half], [x + half, -half], [x + half, half], [x - half, half]);
    await ring(0, 100);
    expect(burg.walls).toBe(1);
    await ring(50, 100);
    expect(burg.sketch!.walls).toHaveLength(1);
    await ring(400, 60);
    expect(burg.sketch!.walls).toHaveLength(2);
    UndoHistory.undo();
    UndoHistory.undo();
    UndoHistory.undo();
    expect([burg.walls, burg.sketch]).toEqual([0, undefined]);
  });

  it("places a building the way it is dragged, moves it and takes it away", async () => {
    pick("buildings");
    choose("cityToolBuilding", "castle");
    await drag([100, 100], [100, 160]);
    expect(burg.sketch!.landmarks).toEqual([{ kind: "castle", x: 100, y: 100, turn: expect.closeTo(Math.PI / 2, 2) }]);
    await drag([110, 100], [10, 50]);
    expect(burg.sketch!.landmarks).toEqual([{ kind: "castle", x: 0, y: 50, turn: expect.closeTo(Math.PI / 2, 2) }]);
    pick("erase");
    await drag([0, 50]);
    expect(burg.sketch).toBeUndefined();
    UndoHistory.undo();
    expect(burg.sketch!.landmarks).toHaveLength(1);
  });

  it("places nothing on the water", async () => {
    const land = [
      [-900, -900],
      [200, -900],
      [200, 900],
      [-900, 900]
    ] as Point[];
    const { site } = mocks.city as { site: object };
    mocks.city = { key: "coast", site: { ...site, shores: [{ rings: [land] }] } };
    pick("buildings");
    await drag([300, 0]);
    expect(burg.sketch).toBeUndefined();
    await drag([100, 0]);
    expect(burg.sketch!.landmarks).toHaveLength(1);
    await drag([100, 0], [300, 0]);
    expect(burg.sketch!.landmarks![0].x).toBe(100);
  });

  it("takes away the walls a city has by itself, too", async () => {
    burg.walls = 1;
    const { site } = mocks.city as { site: object };
    mocks.city = { key: "walled", site: { ...site, hasWalls: true } };
    pick("erase");
    for (let x = 0; x < 900 && burg.walls; x += 5) await drag([x, 0]);
    expect([burg.walls, burg.sketch]).toEqual([0, undefined]);
  });

  it("takes away all that is drawn at once", async () => {
    pick("streets");
    await drag([-100, 50], [100, 50]);
    await drag([-100, -50], [100, -50]);
    document.getElementById("cityToolReset")!.click();
    expect(burg.sketch).toBeUndefined();
  });

  it("goes to the city that is clicked on when none is near enough to draw", async () => {
    mocks.city = undefined;
    expect(CityTool.getStatus()).toContain("zoom in");
    await drag([10, 0]);
    expect(mocks.goals[0].slice(0, 2)).toEqual([MIDDLE, MIDDLE]);
  });
});
