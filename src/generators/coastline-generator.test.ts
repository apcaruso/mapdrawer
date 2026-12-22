// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Options } from "@/components/options-model";
import { Coastline } from "./coastline-generator";
import type { Feature } from "./features-generator";

const island = {
  i: 1,
  type: "island",
  vertices: [0, 1, 2, 3]
} as unknown as Feature;

beforeEach(() => {
  localStorage.clear();
  globalThis.options = Options.getDefaultOptions();
  globalThis.options.map.seed = "1";
  globalThis.options.map.graph = { width: 100, height: 100, points: 100 };
  globalThis.options.map.coastline = Coastline.getDefaultSettings();
  globalThis.Options = Options;
  globalThis.pack = {
    vertices: {
      p: [
        [10, 10],
        [90, 10],
        [90, 90],
        [10, 90]
      ]
    }
  } as unknown as typeof globalThis.pack;
  globalThis.simplify = points => points;
});

describe("settings", () => {
  it("keeps them in options.map, so they are saved and restored with the map", () => {
    Coastline.update({ maxDepth: 2 });
    expect(options.map.coastline.maxDepth).toBe(2);

    options.map.coastline = { ...Coastline.getDefaultSettings(), maxDepth: 5 };
    expect(Coastline.settings.maxDepth).toBe(5);
  });

  it("remembers a user edit, so the next map starts from the values they picked", () => {
    Coastline.update({ baseAmplitude: 3, enabled: false });

    const expected = { ...Coastline.getDefaultSettings(), baseAmplitude: 3, enabled: false };
    expect(options.map.coastline).toEqual(expected);
    expect(options.map.coastline).toEqual(expected);
  });
});

describe("getFeaturePath", () => {
  it("reproduces the same coastline for the same seed and settings", () => {
    const path = Coastline.getFeaturePath(island);

    options.map.coastline = Coastline.getDefaultSettings(); // a reload: the settings come from the map again
    expect(Coastline.getFeaturePath(island)).toBe(path);

    for (let i = 0; i < 100; i++) Math.random(); // an own rng per feature, unaffected by what was generated before
    expect(Coastline.getFeaturePath(island)).toBe(path);

    options.map.seed = "2";
    expect(Coastline.getFeaturePath(island)).not.toBe(path);
  });

  it("reshuffles every coastline on a new variant, and comes back on the old one", () => {
    const path = Coastline.getFeaturePath(island);

    Coastline.update({ variant: 1 });
    const reshuffled = Coastline.getFeaturePath(island);
    expect(reshuffled).not.toBe(path);

    Coastline.update({ variant: 0 });
    expect(Coastline.getFeaturePath(island)).toBe(path); // a variant is a choice, not a one-way roll
  });

  it("keeps a vertex edit local: the rest of the coastline is untouched", () => {
    // a ring of vertices, so a moved one has coastline on both sides of it to disturb
    const count = 24;
    pack.vertices.p = Array.from({ length: count }, (_, i) => {
      const angle = (2 * Math.PI * i) / count;
      return [50 + 40 * Math.cos(angle), 50 + 40 * Math.sin(angle)];
    });
    const feature = { i: 1, type: "island", vertices: pack.vertices.p.map((_, i) => i) } as unknown as Feature;

    const before = Coastline.getFeaturePath(feature);
    const [x, y] = pack.vertices.p[6];
    pack.vertices.p[6] = [x + 1.5, y + 1.5];
    const after = Coastline.getFeaturePath(feature);

    expect(after).not.toBe(before);

    // the path is a list of commands: only the ones around the moved vertex may differ
    const commands = (path: string) => path.match(/[MLQC][^MLQCZ]*/g) ?? [];
    const [a, b] = [commands(before), commands(after)];
    const kept = new Set(b);
    const changed = a.filter(command => !kept.has(command));

    expect(changed.length).toBeGreaterThan(0);
    expect(changed.length).toBeLessThan(a.length / 4); // a stream-indexed noise changed every one of them
  });

  it("leaves a burg by the water on land, whatever its coast does", () => {
    const cells = { burg: [1] };
    for (const [type, x] of [
      ["island", 10.1], // the shore is at 10: a port stands right by it
      ["lake", 9.9]
    ] as const) {
      const feature = { ...island, type } as Feature;
      const burg = { i: 1, x, y: 50 };
      Object.assign(pack, { cells, burgs: [0, burg] });
      Object.assign(pack.vertices, { c: [[0], [0], [0], [0]] });
      for (let seed = 1; seed < 40; seed++) {
        options.map.seed = String(seed);
        const { points } = Coastline.getFeatureShape(feature);
        const isInside = points.reduce((inside, [ax, ay], i) => {
          const [bx, by] = points[(i + 1) % points.length];
          return ay > burg.y !== by > burg.y && burg.x < ax + ((burg.y - ay) * (bx - ax)) / (by - ay)
            ? !inside
            : inside;
        }, false);
        expect(isInside).toBe(type === "island");
        const nearest = Math.min(...points.map(point => Math.hypot(point[0] - burg.x, point[1] - burg.y)));
        expect(nearest).toBeGreaterThan(0.19);
      }
    }
  });

  it("follows a burg that moves along the shore", () => {
    const burg = { i: 1, x: 10.1, y: 50 };
    Object.assign(pack, { cells: { burg: [1] }, burgs: [0, burg] });
    Object.assign(pack.vertices, { c: [[0], [0], [0], [0]] });
    const path = Coastline.getFeaturePath(island);
    burg.y = 60;
    expect(Coastline.getFeaturePath(island)).not.toBe(path);
    burg.y = 50;
    expect(Coastline.getFeaturePath(island)).toBe(path);
  });

  it("builds a coastline once: a markup hands the same ring to a new feature object", () => {
    const fractalize = vi.spyOn(Coastline, "fractalize");
    options.map.seed = "ring";
    const path = Coastline.getFeaturePath({ ...island });

    expect(Coastline.getFeaturePath({ ...island })).toBe(path);
    expect(fractalize).toHaveBeenCalledTimes(1);

    options.map.graph.width = 80; // the map edge clips the outline
    Coastline.getFeaturePath({ ...island });
    expect(fractalize).toHaveBeenCalledTimes(2);
    fractalize.mockRestore();
  });

  it("applies the settings of the loaded map", () => {
    const rough = Coastline.getFeaturePath(island).length;

    Coastline.update({ maxDepth: 1 });
    expect(Coastline.getFeaturePath(island).length).toBeLessThan(rough);

    Coastline.update({ enabled: false }); // plain arcs between the feature vertices
    expect(Coastline.getFeaturePath(island)).toBe("M10,50Q10,10 50,10Q90,10 90,50Q90,90 50,90Q10,90 10,50Z");
  });
});
