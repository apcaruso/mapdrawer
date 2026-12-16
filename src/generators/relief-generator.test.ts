import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { RELIEF_ICONS, RELIEF_SETS } from "@/data/relief-icons";
import type { ReliefSet } from "@/types/relief";
import { getReliefIconId } from "./relief-generator";

afterEach(() => vi.unstubAllGlobals());

test("every relief type can switch into and out of the illustrated set without missing artwork", () => {
  const html = readFileSync("src/index.html", "utf8");
  const icons = RELIEF_ICONS.flatMap(({ set, type, variants }) =>
    variants.map(variant => ({ icon: getReliefIconId(type, variant, set), x: 10, y: 20, s: 12 }))
  );

  for (const set of Object.keys(RELIEF_SETS) as ReliefSet[]) {
    const relief = structuredClone(icons);
    vi.stubGlobal("pack", { relief });
    Relief.changeSet("illustrated");
    expect(relief.every(({ icon }) => icon.endsWith("-illustrated"))).toBe(true);
    Relief.changeSet(set);
    for (const entry of relief) {
      expect(html.includes(`<symbol id="${entry.icon}"`), entry.icon).toBe(true);
      expect({ x: entry.x, y: entry.y, s: entry.s }).toEqual({ x: 10, y: 20, s: 12 });
    }
  }
});

test("regenerating cells replaces the icons standing in them and keeps every other one", async () => {
  await import("@/generators");
  const { BlankWorldPipeline } = await import("./blank-world");
  const { Terrain } = await import("./terrain");
  options = Options.getDefaultOptions();
  options.map.seed = "relief";
  options.map.graph = { width: 400, height: 300, points: 2000, stable: true };
  globalThis.grid = {} as typeof grid;
  globalThis.pack = {} as typeof pack;
  await BlankWorldPipeline.run({});
  Terrain.setHeights(new Map(Pack.findAll(200, 150, 120).map(cell => [cell, 30 + (cell % 60)])));
  vi.stubGlobal("styles", { relief: { options: { size: 1, density: 0.3, set: Object.keys(RELIEF_SETS)[0] } } });

  Relief.generate();
  const before = pack.relief.slice();
  const edited = Pack.findAll(200, 150, 30);
  const inEdited = new Set(edited);
  const outside = before.filter(({ x, y, s }) => !inEdited.has(Pack.findCell(x + s / 2, y + s / 2)!));
  expect(outside.length).toBeGreaterThan(0);
  expect(outside.length).toBeLessThan(before.length);

  Relief.regenerateCells(edited);

  const kept = pack.relief.filter(icon => before.includes(icon));
  expect(new Set(kept)).toEqual(new Set(outside));
  const bottoms = pack.relief.map(({ y, s }) => y + s);
  expect(bottoms).toEqual([...bottoms].sort((a, b) => a - b));
});
