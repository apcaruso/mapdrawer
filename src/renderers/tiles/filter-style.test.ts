// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { getFilter, getShadow, readShadow } from "./filter-style";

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

describe("getShadow", () => {
  const group = (filter: string | null): Element => {
    const element = document.createElementNS(SVG, "g");
    if (filter !== null) element.setAttribute("filter", filter);
    document.body.append(element);
    return element;
  };

  it("is null for a group with no filter", () => {
    expect(getShadow(group(null))).toBeNull();
    expect(getShadow(group("none"))).toBeNull();
  });

  it("reads the filter the group names", () => {
    addFilter("dropShadow05", BLUR + OFFSET + MERGE);
    expect(getShadow(group("url(#dropShadow05)"))).toEqual({ blur: 0.5, dx: 0.5, dy: 0.7 });
    expect(getShadow(group('url("#dropShadow05")'))).toEqual({ blur: 0.5, dx: 0.5, dy: 0.7 });
  });

  it("gives up on a filter it cannot find or paint", () => {
    addFilter("splotch", "<feTurbulence />");
    expect(getShadow(group("url(#splotch)"))).toBeUndefined();
    expect(getShadow(group("url(#gone)"))).toBeUndefined();
    expect(getShadow(group("blur(5px)"))).toBeUndefined();
  });

  it("finds the filter of the page a group names, whatever it does", () => {
    const splotch = addFilter("splotch", "<feTurbulence />");
    expect(getFilter(group("url(#splotch)"))).toBe(splotch);
    expect(getFilter(group(null))).toBeNull();
    expect(getFilter(group("url(#gone)"))).toBeUndefined();
  });
});
