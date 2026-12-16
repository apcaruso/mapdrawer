import { describe, expect, it } from "vitest";
import { getIconsBox, getIconsChange, getIconsIn, type IconList, isIconList, isSameIcons } from "./icon-list";

type Icon = [symbol: string, x: number, y: number, size: number];

/** a list of the icons, its symbols in the order given or as they come */
function list(icons: Icon[], symbols: string[] = [...new Set(icons.map(([symbol]) => symbol))]): IconList {
  return {
    symbols,
    places: Float64Array.from(icons.flatMap(([symbol, ...place]) => [symbols.indexOf(symbol), ...place]))
  };
}

const hill: Icon = ["hill", 10, 20, 8];
const peak: Icon = ["peak", 100, 50, 20];
const tree: Icon = ["tree", 300, 200, 4];

describe("icon lists", () => {
  it("tells a list from an outline", () => {
    expect(isIconList(list([hill]))).toBe(true);
    expect(isIconList("M0,0h1")).toBe(false);
    expect(isIconList(null)).toBe(false);
  });

  it("boxes its icons, each a square from its corner", () => {
    expect(getIconsBox(list([hill, peak]))).toEqual({ x0: 10, y0: 20, x1: 120, y1: 70 });
    expect(getIconsBox(list([]))).toBeNull();
  });

  it("finds the icons that reach a box, in paint order, and none with no size", () => {
    const icons = list([hill, peak, tree, ["tree", 15, 25, 0]]);
    expect(getIconsIn(icons, { x0: 0, y0: 0, x1: 110, y1: 60 })).toEqual([0, 4]);
    expect(getIconsIn(icons, { x0: 18, y0: 28, x1: 99, y1: 49 })).toEqual([0]); // touching counts
    expect(getIconsIn(icons, { x0: 400, y0: 0, x1: 500, y1: 100 })).toEqual([]);
  });
});

describe("isSameIcons", () => {
  it("compares the icons, whatever number each list gives a symbol", () => {
    expect(isSameIcons(list([hill, peak]), list([hill, peak], ["peak", "tree", "hill"]))).toBe(true);
    expect(isSameIcons(list([hill, peak]), list([peak, hill]))).toBe(false);
    expect(isSameIcons(list([hill]), list([hill, peak]))).toBe(false);
    expect(isSameIcons(list([hill]), list([["hill", 10, 20, 9]]))).toBe(false);
  });
});

describe("getIconsChange", () => {
  it("is null for the same icons", () => {
    expect(getIconsChange(list([hill, peak, tree]), list([hill, peak, tree], ["tree", "peak", "hill"]))).toBeNull();
    expect(getIconsChange(list([]), list([]))).toBeNull();
  });

  it("boxes an icon added, wherever in the list", () => {
    expect(getIconsChange(list([hill, tree]), list([hill, peak, tree]))).toEqual({ x0: 100, y0: 50, x1: 120, y1: 70 });
    expect(getIconsChange(list([hill]), list([hill, tree]))).toEqual({ x0: 300, y0: 200, x1: 304, y1: 204 });
    expect(getIconsChange(list([]), list([hill]))).toEqual({ x0: 10, y0: 20, x1: 18, y1: 28 });
  });

  it("boxes an icon removed", () => {
    expect(getIconsChange(list([hill, peak, tree]), list([hill, tree]))).toEqual({ x0: 100, y0: 50, x1: 120, y1: 70 });
    expect(getIconsChange(list([hill]), list([]))).toEqual({ x0: 10, y0: 20, x1: 18, y1: 28 });
  });

  it("boxes both places of an icon that moved, and both sizes of one that grew", () => {
    const moved: Icon = ["peak", 110, 60, 20];
    expect(getIconsChange(list([hill, peak, tree]), list([hill, moved, tree]))).toEqual({
      x0: 100,
      y0: 50,
      x1: 130,
      y1: 80
    });
    expect(getIconsChange(list([hill]), list([["hill", 10, 20, 12]]))).toEqual({ x0: 10, y0: 20, x1: 22, y1: 32 });
  });

  it("boxes an icon whose symbol changed", () => {
    expect(getIconsChange(list([hill, peak]), list([hill, ["dune", 100, 50, 20]]))).toEqual({
      x0: 100,
      y0: 50,
      x1: 120,
      y1: 70
    });
  });

  it("counts icons that are alike: one more of them is a change, there", () => {
    expect(getIconsChange(list([hill, peak]), list([hill, peak, peak]))).toEqual({ x0: 100, y0: 50, x1: 120, y1: 70 });
    expect(getIconsChange(list([peak, hill, peak]), list([hill, peak]))).toEqual({ x0: 100, y0: 50, x1: 120, y1: 70 });
  });

  it("boxes all that changed in a list edited in several places", () => {
    const dune: Icon = ["dune", 500, 400, 10];
    expect(getIconsChange(list([hill, peak, tree]), list([peak, dune, tree]))).toEqual({
      x0: 10,
      y0: 20,
      x1: 510,
      y1: 410
    });
  });

  it("cannot tell where icons painted in another order show", () => {
    expect(getIconsChange(list([hill, peak, tree]), list([hill, tree, peak]))).toBeUndefined();
    expect(getIconsChange(list([hill, peak, tree]), list([tree, peak, hill]))).toBeUndefined();
  });
});
