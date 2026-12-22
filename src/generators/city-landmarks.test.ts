import { polygonContains } from "d3";
import { describe, expect, it } from "vitest";
import { getArea } from "@/utils/convexUtils";
import { getLandmark, LANDMARK_KINDS } from "./city-landmarks";

describe("getLandmark", () => {
  it("draws each building within its yard, where it is told to and the way it looks", () => {
    for (const kind of LANDMARK_KINDS) {
      const { rings, yard } = getLandmark({ kind, x: 500, y: -200, turn: 1 });
      expect(getArea(yard)).toBeGreaterThan(100);
      expect(rings.flat().every(point => polygonContains(yard, point))).toBe(true);
      expect(polygonContains(yard, [500, -200])).toBe(true);
    }
  });

  it("turns a building around its middle", () => {
    const [ahead, aside] = [0, Math.PI / 2].map(turn => getLandmark({ kind: "church", x: 0, y: 0, turn }).rings[0]);
    for (const [i, [x, y]] of ahead.entries()) expect(aside[i]).toEqual([-y, x].map(value => expect.closeTo(value, 6)));
  });
});
