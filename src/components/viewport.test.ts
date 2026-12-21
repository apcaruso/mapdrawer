import { expect, test } from "vitest";
import { getHold, HELD_FROM } from "./viewport";

test("what has a size of its own grows with the map up to a scale, then shrinks to half that and stays", () => {
  const getSize = (scale: number) => scale * getHold(scale);
  expect([1, 7, HELD_FROM].map(getHold)).toEqual([1, 1, 1]);
  expect(getSize(HELD_FROM * 2)).toBeCloseTo(HELD_FROM / Math.SQRT2);
  for (const scale of [80, 1000, 4828]) expect(getSize(scale)).toBeCloseTo(HELD_FROM / 2);
});
