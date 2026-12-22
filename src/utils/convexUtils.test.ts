import { describe, expect, it } from "vitest";
import { cut, divide, getArea, getMiddle, inset, type Point } from "./convexUtils";

const square: Point[] = [
  [0, 0],
  [100, 0],
  [100, 100],
  [0, 100]
];

describe("convex outlines", () => {
  it("tells the area and the middle", () => {
    expect(getArea(square)).toBe(10000);
    expect(getMiddle(square)).toEqual([50, 50]);
  });

  it("cuts one in two that make up the whole", () => {
    const [one, other] = [cut(square, [30, 0], 1, 0), cut(square, [30, 0], -1, 0)];
    expect(getArea(one) + getArea(other)).toBeCloseTo(10000);
    expect([getArea(one), getArea(other)].sort((a, b) => a - b)).toEqual([3000, 7000]);
  });

  it("moves each side in by its own width, down to nothing", () => {
    expect(getArea(inset(square, () => 10))).toBeCloseTo(6400);
    expect(getArea(inset(square, index => (index ? 0 : 20)))).toBeCloseTo(8000);
    expect(inset(square, () => 60).length < 3 || getArea(inset(square, () => 60)) < 1).toBe(true);
  });

  it("divides one into parts small enough, a gap apart", () => {
    let drawn = 0;
    const random = () => {
      drawn += 0.37;
      return drawn % 1;
    };
    const parts = divide(square, 1500, 4, random);
    expect(parts.length).toBeGreaterThan(3);
    expect(Math.max(...parts.map(getArea))).toBeLessThan(3000);
    const covered = parts.reduce((sum, part) => sum + getArea(part), 0);
    expect(covered).toBeGreaterThan(8000);
    expect(covered).toBeLessThan(9900);
  });
});
