// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { buildFillPaths, describeFills, drawFillPaths, recolorFillPaths, removeFillPaths } from "./isoline-fills";
import type { SurfaceParams } from "./tiles/tiles";

const colors = ["#000000", "#abcdef", "url(#hatch1)"];
const build = (isolines: Parameters<typeof buildFillPaths>[1]) =>
  buildFillPaths("biome", isolines, index => colors[index]);

describe("buildFillPaths", () => {
  test("renders fills and water gaps with the area color", () => {
    expect(build({ 1: { fill: "M1,1Z", waterGap: "M1,2L3,4" }, 2: { fill: "M5,5Z" } })).toBe(
      '<path d="M1,1Z" fill="#abcdef" id="biome1" />' +
        '<path d="M1,2L3,4" fill="none" stroke="#abcdef" stroke-width="3" id="biome-gap1" />' +
        '<path d="M5,5Z" fill="url(#hatch1)" id="biome2" />'
    );
  });

  test("draws the shores of all areas under every fill", () => {
    expect(build({ 1: { fill: "M1,1Z", shore: "M0,0Z" }, 2: { fill: "M5,5Z", shore: "M6,6Z" } })).toBe(
      '<path d="M0,0Z" fill="#abcdef" id="biome-shore1" />' +
        '<path d="M6,6Z" fill="url(#hatch1)" id="biome-shore2" />' +
        '<path d="M1,1Z" fill="#abcdef" id="biome1" />' +
        '<path d="M5,5Z" fill="url(#hatch1)" id="biome2" />'
    );
  });

  test("does not emit paths for an empty isoline", () => {
    expect(build({ 1: {} })).toBe("");
  });
});

const computed = {
  fillRule: "evenodd",
  stroke: "none",
  strokeWidth: "1px",
  strokeDasharray: "none",
  strokeDashoffset: "0px",
  strokeLinecap: "butt",
  strokeLinejoin: "round",
  strokeMiterlimit: "4",
  strokeOpacity: "1",
  vectorEffect: "none"
};
type Areas = Parameters<typeof buildFillPaths>[1];
const areas: Areas = { 0: { fill: "M5,5Z" }, 1: { fill: "M1,1Z", shore: "M0,0Z", waterGap: "M1,2L3,4" } };

/** a group of areas in a map, styled by its attributes and by what its style computes to */
function createGroup(id: string, attrs = "", style: Partial<typeof computed> = {}, isolines = areas): Element {
  document.body.innerHTML = /* html */ `<svg>
    <g id="viewbox"><g id="${id}" ${attrs}></g></g>
  </svg>`;
  globalThis.pack = { features: [] } as unknown as typeof globalThis.pack;
  vi.stubGlobal("getComputedStyle", () => ({ ...computed, ...style }));
  const group = document.getElementById(id)!;
  drawFillPaths(group, build(isolines));
  return group;
}

afterEach(() => vi.unstubAllGlobals());

describe("drawFillPaths", () => {
  test("recolours and removes an area in place", () => {
    const group = createGroup("cults");
    recolorFillPaths(group, "biome", 1, "#123456");
    expect(["#biome1", "#biome-shore1"].map(id => group.querySelector(id)?.getAttribute("fill"))).toEqual([
      "#123456",
      "#123456"
    ]);
    expect(group.querySelector("#biome-gap1")?.getAttribute("stroke")).toBe("#123456");
    removeFillPaths(group, "biome", 1);
    expect(Array.from(group.children, child => child.id)).toEqual(["biome0"]);
  });
});

describe("describeFills", () => {
  const describeAreas = (group: Element) => describeFills(group) as SurfaceParams | null; // of areas the tiles can show
  const paint = (group: Element) => describeAreas(group)?.ops.map(op => JSON.stringify(op));

  test("paints each area in turn, side by side, the gaps as lines", () => {
    const params = describeAreas(createGroup("cults"));
    expect(params?.ops.map(op => JSON.stringify(op))).toEqual([
      '{"shape":"cults:biome-shore1","fill":"#abcdef","rule":"evenodd","joined":true}',
      '{"shape":"cults:biome0","fill":"#000000","rule":"evenodd","joined":true}',
      '{"shape":"cults:biome1","fill":"#abcdef","rule":"evenodd","joined":true}',
      '{"stroke":"#abcdef","width":3,"alpha":1,"cap":"butt","join":"round","shape":"cults:biome-gap1"}'
    ]);
    expect(Array.from(params!.shapes)).toContainEqual(["cults:biome-gap1", "M1,2L3,4"]);
  });

  test("outlines every area the way the group does, whatever outline an editor gave one", () => {
    const group = createGroup("cults", "", { stroke: "rgb(119, 119, 119)", strokeWidth: "0.5px" });
    group.querySelector("#biome0")!.setAttribute("stroke", "#d0240f");
    expect(paint(group)?.slice(2, 4)).toEqual([
      '{"shape":"cults:biome0","fill":"#000000","rule":"evenodd","joined":true}',
      '{"stroke":"rgb(119, 119, 119)","width":0.5,"alpha":1,"cap":"butt","join":"round","shape":"cults:biome0"}'
    ]);
  });

  test("leaves a hatched area, and an outline the tiles cannot draw, to the shapes", () => {
    const hatched = createGroup("cults", "", {}, { 1: { fill: "M5,5Z" }, 2: { fill: "M6,6Z" } });
    expect(describeFills(hatched)).toBe(hatched);
    const moved = createGroup("cults", "", { strokeDashoffset: "2px" });
    expect(describeFills(moved)).toBe(moved);
    expect(describeFills(createGroup("cults", "", {}, {}))).toBeNull();
  });
});
