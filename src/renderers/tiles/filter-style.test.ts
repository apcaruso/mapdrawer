// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { readFilter, readShadow } from "./filter-style";

const SVG = "http://www.w3.org/2000/svg";

function addFilter(id: string, steps: string, attrs = ""): Element {
  const holder = document.createElementNS(SVG, "svg");
  holder.innerHTML = `<filter id="${id}" ${attrs}>${steps}</filter>`;
  document.body.append(holder);
  return holder.firstElementChild as Element;
}

const BLUR = '<feGaussianBlur in="SourceAlpha" stdDeviation=".5" />';
const OFFSET = '<feOffset dx=".5" dy=".7" />';
const MERGE = '<feMerge><feMergeNode /><feMergeNode in="SourceGraphic" /></feMerge>';

afterEach(() => document.body.replaceChildren());

describe("readShadow", () => {
  it("reads a drop shadow: the alpha blurred, moved, and merged under the graphic", () => {
    expect(readShadow(addFilter("shadow", BLUR + OFFSET + MERGE))).toEqual({ blur: 0.5, dx: 0.5, dy: 0.7 });
  });

  it("reads one that is not moved", () => {
    expect(readShadow(addFilter("outline", BLUR + MERGE))).toEqual({ blur: 0.5, dx: 0, dy: 0 });
  });

  it("gives up on anything else", () => {
    const blurred = '<feGaussianBlur in="SourceGraphic" stdDeviation="3" />';
    expect(readShadow(addFilter("blur", blurred))).toBeUndefined();
    expect(readShadow(addFilter("graphic", blurred + OFFSET + MERGE))).toBeUndefined();
    expect(readShadow(addFilter("unmerged", BLUR + OFFSET))).toBeUndefined();
    expect(readShadow(addFilter("units", BLUR + MERGE, 'primitiveUnits="objectBoundingBox"'))).toBeUndefined();
    expect(readShadow(addFilter("oval", BLUR.replace(".5", "1 2") + MERGE))).toBeUndefined();
    expect(readShadow(addFilter("more", `${BLUR + OFFSET}<feFlood />${MERGE}`))).toBeUndefined();
  });
});

describe("readFilter", () => {
  const read = (filter: string | null) => {
    const element = document.createElementNS(SVG, "g");
    if (filter !== null) element.setAttribute("filter", filter);
    document.body.append(element);
    return readFilter(element);
  };

  it("is nothing to paint for a group with no filter", () => {
    expect(read(null)).toEqual([]);
    expect(read("none")).toEqual([]);
  });

  it("reads the filter the group names", () => {
    addFilter("dropShadow05", BLUR + OFFSET + MERGE);
    addFilter("blur3", '<feGaussianBlur stdDeviation="3" />');
    const sepia = [0.4, 0.8, 0.2, 0, 0, 0.3, 0.7, 0.2, 0, 0, 0.3, 0.5, 0.1, 0, 0, 0, 0, 0, 1, 0];
    addFilter("sepia", `<feColorMatrix values="${sepia.join(" ")}" />`);
    expect(read("url(#dropShadow05)")).toEqual([{ shadow: { blur: 0.5, dx: 0.5, dy: 0.7 } }]);
    expect(read('url("#blur3")')).toEqual([{ filter: { blur: 3 } }]);
    expect(read("url(#sepia)")).toEqual([{ filter: { matrix: sepia } }]);
  });

  it("reads filter functions, the length of a blur aside", () => {
    expect(read("blur(5px)")).toEqual([{ filter: { blur: 5 } }]);
    expect(read("sepia(0.5) blur(2px) contrast(1.2)")).toEqual([
      { filter: { blur: 2, css: "sepia(0.5) contrast(1.2)" } }
    ]);
  });

  it("gives up on a filter it cannot find or paint", () => {
    addFilter("splotch", "<feTurbulence />");
    addFilter("fading", '<feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0.5 0" />');
    for (const filter of ["url(#splotch)", "url(#fading)", "url(#gone)", "drop-shadow(1px 1px)"])
      expect(read(filter)).toBeUndefined();
  });
});
