// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/renderers/draw-landmass", () => ({
  getLandCover: (fill: string) => [{ shape: "land", fill }],
  getWaterCover: (fill: string) => [{ fill }]
}));

import { readEffects } from "./group-effects";

const LAND = { mask: [{ shape: "land", fill: "#000" }], name: "land" };

/** a group in a layer of a map, each with attributes of its own */
function createGroup(attrs: string, layer = "", id = "roads"): Element {
  document.body.innerHTML = /* html */ `<svg><filter id="splotch"><feTurbulence /></filter>
    <g id="viewbox" opacity="0.1"><g id="layer" ${layer}><g id="${id}" ${attrs}></g></g></g></svg>`;
  return document.getElementById(id)!;
}

beforeEach(() => {
  // jsdom does not compute the style attributes stand for
  vi.stubGlobal("getComputedStyle", (element: Element) => ({
    opacity: element.getAttribute("opacity") ?? "1",
    display: element.getAttribute("display") ?? "inline",
    mixBlendMode: element.getAttribute("blend") ?? "normal",
    clipPath: element.getAttribute("clip-path") ?? "none"
  }));
});
afterEach(() => vi.unstubAllGlobals());

test("a group fades with the ones around it, up to the map", () => {
  expect(readEffects(createGroup(""))).toEqual({ opacity: 1, ops: [] });
  expect(readEffects(createGroup('opacity="0.5"', 'opacity="0.5" blend="multiply"'))).toEqual({
    opacity: 0.25,
    blend: "multiply",
    ops: []
  });
  expect(readEffects(createGroup("", 'display="none"'))?.opacity).toBe(0);
});

test("each group filters what is in it before its mask cuts it, and before the group around does", () => {
  const group = createGroup('filter="blur(2px)" mask="url(#land)"', 'filter="blur(1px)"');
  expect(readEffects(group)?.ops).toEqual([{ filter: { blur: 2 } }, LAND, { filter: { blur: 1 } }]);
  expect(readEffects(group, true)?.ops).toHaveLength(2); // the ops of the group have its mask
});

test("a mask that the stylesheet gives counts, the ones of attributes first", () => {
  expect(readEffects(createGroup("", "", "rivers"))?.ops).toEqual([LAND]);
  expect(readEffects(createGroup("", "", "countryside"))?.ops).toEqual([LAND]); // no woods at sea
  expect(readEffects(createGroup('mask="url(#water)"', "", "rivers"))?.ops).toMatchObject([{ name: "water" }]);
});

test("what cannot be painted leaves the group to its shapes", () => {
  for (const attrs of ['filter="url(#splotch)"', 'mask="url(#fog)"', 'clip-path="url(#some)"'])
    expect(readEffects(createGroup("", attrs))).toBeUndefined();
});
