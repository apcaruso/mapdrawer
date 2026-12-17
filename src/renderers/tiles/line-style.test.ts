import { afterEach, describe, expect, it, vi } from "vitest";
import { getLineStyle } from "./line-style";

const plain = {
  stroke: "rgb(31, 56, 70)",
  strokeWidth: "0.3px",
  strokeDasharray: "none",
  strokeDashoffset: "0px",
  strokeLinecap: "butt",
  strokeLinejoin: "round",
  strokeMiterlimit: "4",
  strokeOpacity: "1",
  vectorEffect: "none"
};

/** the line of a group whose style computes to the given values */
function lineOf(style: Partial<typeof plain>) {
  vi.stubGlobal("getComputedStyle", () => ({ ...plain, ...style }));
  return getLineStyle({} as Element);
}

afterEach(() => vi.unstubAllGlobals());

describe("getLineStyle", () => {
  it("reads a line off the style of the group", () => {
    expect(lineOf({})).toEqual({ stroke: "rgb(31, 56, 70)", width: 0.3, alpha: 1, cap: "butt", join: "round" });
    expect(lineOf({ strokeLinejoin: "miter", strokeLinecap: "round", strokeOpacity: "0.5" })).toMatchObject({
      join: "miter",
      cap: "round",
      alpha: 0.5
    });
  });

  it("reads dashes, and takes dashes of no length for a whole line", () => {
    expect(lineOf({ strokeDasharray: "2px, 1.5px" })?.dash).toEqual([2, 1.5]);
    expect(lineOf({ strokeDasharray: "0.75px 0.75px" })?.dash).toEqual([0.75, 0.75]);
    expect(lineOf({ strokeDasharray: "0px, 0px" })).not.toHaveProperty("dash");
  });

  it("draws the line of a shape that sets its own stroke and width, the rest as the group has it", () => {
    vi.stubGlobal("getComputedStyle", () => ({ ...plain, stroke: "none", strokeDasharray: "2px, 1px" }));
    expect(getLineStyle({} as Element, { stroke: "#c00", width: 3 })).toEqual({
      stroke: "#c00",
      width: 3,
      alpha: 1,
      dash: [2, 1],
      cap: "butt",
      join: "round"
    });
    expect(getLineStyle({} as Element, { stroke: "url(#hatch)", width: 3 })).toBeUndefined();
    expect(getLineStyle({} as Element, { stroke: "#c00", width: 0 })).toBeNull();
  });

  it("is null for a group that draws no line", () => {
    expect(lineOf({ stroke: "none" })).toBeNull();
    expect(lineOf({ strokeWidth: "0px" })).toBeNull();
  });

  it("is undefined for a line the tiles cannot paint", () => {
    expect(lineOf({ stroke: 'url("#pattern")' })).toBeUndefined();
    expect(lineOf({ strokeWidth: "1%" })).toBeUndefined();
    expect(lineOf({ strokeDasharray: "5%, 2px" })).toBeUndefined();
    expect(lineOf({ strokeDashoffset: "1px" })).toBeUndefined();
    expect(lineOf({ vectorEffect: "non-scaling-stroke" })).toBeUndefined();
    expect(lineOf({ strokeMiterlimit: "10" })).toBeUndefined();
  });
});
