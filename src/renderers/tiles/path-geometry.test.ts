import { curveBasisClosed, curveLinearClosed, line } from "d3";
import { describe, expect, it } from "vitest";
import { getBox, getChangedBox, getLineIn, getRings } from "./path-geometry";

const square = (x: number, y: number, size: number) =>
  `M${x},${y}L${x + size},${y}L${x + size},${y + size}L${x},${y + size}Z`;

/** a closed curve through points on a circle, the way the heightmap and the ocean rings are written */
function blob(cx: number, cy: number, radius: number, count = 40, bump?: { at: number; by: number }): string {
  const points = Array.from({ length: count }, (_, i): [number, number] => {
    const r = radius + (bump && Math.abs(i - bump.at) <= 1 ? bump.by : 0);
    const angle = (i / count) * Math.PI * 2;
    return [Math.round((cx + r * Math.cos(angle)) * 10) / 10, Math.round((cy + r * Math.sin(angle)) * 10) / 10];
  });
  return line().curve(curveBasisClosed)(points)!;
}

describe("getRings", () => {
  it("splits a path at its moves and boxes each outline", () => {
    const rings = getRings(square(0, 0, 10) + square(20, 30, 5))!;
    expect(rings.map(ring => ring.box)).toEqual([
      { x0: 0, y0: 0, x1: 10, y1: 10 },
      { x0: 20, y0: 30, x1: 25, y1: 35 }
    ]);
    expect(rings.map(ring => ring.d).join("")).toBe(square(0, 0, 10) + square(20, 30, 5));
  });

  it("reads pairs that follow a command without a letter, signs and exponents", () => {
    expect(getBox("M-1.5,2 3,4 5,-6.25Z")).toEqual({ x0: -1.5, y0: -6.25, x1: 5, y1: 4 });
    expect(getBox("M1e1,2L3-4")).toEqual({ x0: 3, y0: -4, x1: 10, y1: 2 });
    expect(getBox("M0,0H7V-3")).toEqual({ x0: 0, y0: -3, x1: 7, y1: 0 });
  });

  it("holds the control points of a curve", () => {
    expect(getBox("M0,0C10,20,30,-5,40,0Q50,9,60,0")).toEqual({ x0: 0, y0: -5, x1: 60, y1: 20 });
  });

  it("gives no outline for an empty path and gives up on commands it does not follow", () => {
    expect(getRings("")).toEqual([]);
    expect(getBox("")).toBeNull();
    expect(getRings("M0,0A5,5,0,0,1,10,10")).toBeUndefined();
    expect(getRings("M0,0S5,5,9,9")).toBeUndefined();
    expect(getRings("m0,0L5,5")).toBeUndefined();
    expect(getRings("L5,5")).toBeUndefined();
  });

  it("follows commands that count from the pen", () => {
    expect(getBox("M10,10l5,5h-20v3")).toEqual({ x0: -5, y0: 10, x1: 15, y1: 18 });
    expect(getBox("M10,10c1,2,3,4,5,0 1,-3,2,-3,3,0")).toEqual({ x0: 10, y0: 7, x1: 18, y1: 14 });
    expect(getBox("M10,10l5,5z l-2,0")).toEqual({ x0: 8, y0: 10, x1: 15, y1: 15 });
  });

  it("mirrors the control point of the curve before a smooth one", () => {
    expect(getBox("M0,10q1,2 2,0t2,0t2,0")).toEqual({ x0: 0, y0: 8, x1: 6, y1: 12 }); // a wavy dash
    expect(getBox("M0,10Q1,12,2,10T4,10")).toEqual({ x0: 0, y0: 8, x1: 4, y1: 12 });
    expect(getBox("M0,10L2,10T4,10")).toEqual({ x0: 0, y0: 10, x1: 4, y1: 10 }); // nothing to mirror: a line
  });

  it("boxes each dash of a path of many", () => {
    const rings = getRings("M0,0h3M10,5q1,2 2,0t2,0")!;
    expect(rings.map(ring => ring.box)).toEqual([
      { x0: 0, y0: 0, x1: 3, y1: 0 },
      { x0: 10, y0: 3, x1: 14, y1: 7 }
    ]);
  });
});

describe("getLineIn", () => {
  const ring = (d: string) => getRings(d)![0];
  const moves = (d: string) => d.split("M").length - 1;
  const around = (x: number, y: number, by: number) => ({ x0: x - by, y0: y - by, x1: x + by, y1: y + by });
  const open = blob(500, 500, 400, 400); // starts and ends at the right, runs clockwise by the bottom
  const circle = `${open}Z`;

  it("is the outline itself when it is short or all of it reaches the box", () => {
    const short = square(0, 0, 10);
    expect(getLineIn(ring(short), around(5, 5, 1))).toBe(short);
    expect(getLineIn(ring(circle), around(500, 500, 500))).toBe(circle);
  });

  it("is nothing when no stretch of the outline reaches the box", () => {
    expect(getLineIn(ring(circle), around(2000, 2000, 10))).toBeNull();
    expect(getLineIn(ring(circle), around(500, 500, 100))).toBeNull(); // inside the circle, away from its line
  });

  it("is the stretch of a long outline that passes the box", () => {
    const cut = getLineIn(ring(circle), around(500, 900, 20))!; // the bottom
    expect(moves(cut)).toBe(1);
    expect(cut.length).toBeLessThan(circle.length / 5);
    const box = getBox(cut)!;
    expect(box.x0).toBeLessThan(480);
    expect(box.x1).toBeGreaterThan(520);
    expect(box.y0).toBeGreaterThan(800);
  });

  it("draws a closed outline through the point it starts and closes at", () => {
    const cut = getLineIn(ring(circle), around(900, 500, 20))!; // the right: the last stretch, then the first
    expect(moves(cut)).toBe(1);
    const box = getBox(cut)!;
    expect(box.y0).toBeLessThan(480);
    expect(box.y1).toBeGreaterThan(520);
    expect(box.x0).toBeGreaterThan(800);
    expect(moves(getLineIn(ring(open), around(900, 500, 20))!)).toBe(2); // not closed: two ends that meet
  });

  it("writes out the line that closes an outline", () => {
    const points = Array.from({ length: 100 }, (_, i) => `L${i + 1},${(i % 2) * 3}`).join("");
    const zigzag = `M0,50${points}`; // to the right, closed by a long line back to the start
    const cut = getLineIn(ring(`${zigzag}Z`), { x0: 40, y0: 20, x1: 60, y1: 60 })!;
    expect(cut).toBe("M100,3L0,50");
    expect(getLineIn(ring(`${zigzag}Z`), { x0: -5, y0: 40, x1: 5, y1: 60 })).toMatch(/^M100,3L0,50L1,0L2,3/);
    expect(getLineIn(ring(zigzag), { x0: 40, y0: 20, x1: 60, y1: 60 })).toBeNull(); // not closed: no line back
  });

  it("draws the stretches apart when the outline leaves the box between them", () => {
    const cut = getLineIn(ring(circle), { x0: 0, y0: 480, x1: 1000, y1: 520 })!; // a band across: left and right
    expect(moves(cut)).toBe(2);
  });

  it("leaves whole an outline it cannot cut", () => {
    const odd = `${circle}L5,5`; // goes on after it closes
    expect(getLineIn(ring(odd), around(500, 900, 20))).toBe(odd);
    const loose = `M0,0${"l10,0".repeat(100)}`; // counted from the pen: a stretch of it cannot stand alone
    expect(getLineIn(ring(loose), around(500, 0, 20))).toBe(loose);
  });
});

describe("getChangedBox", () => {
  it("is null for the same outlines, in any order", () => {
    const [a, b] = [square(0, 0, 10), blob(50, 50, 20)];
    expect(getChangedBox(a + b, a + b)).toBeNull();
    expect(getChangedBox(a + b, b + a)).toBeNull();
  });

  it("is the box of an outline that came or went", () => {
    const [a, b] = [square(0, 0, 10), square(40, 40, 5)];
    expect(getChangedBox(a, a + b)).toEqual({ x0: 40, y0: 40, x1: 45, y1: 45 });
    expect(getChangedBox(a + b, b)).toEqual({ x0: 0, y0: 0, x1: 10, y1: 10 });
    expect(getChangedBox("", b)).toEqual({ x0: 40, y0: 40, x1: 45, y1: 45 });
  });

  it("is the place where a long outline was edited, not the whole outline", () => {
    const before = blob(500, 500, 400, 400);
    const after = blob(500, 500, 400, 400, { at: 100, by: 15 }); // a bump at the bottom
    const box = getChangedBox(before, after)!;
    expect(box.x1 - box.x0).toBeLessThan(80);
    expect(box.y1 - box.y0).toBeLessThan(80);
    expect(box.y0).toBeGreaterThan(850); // angle 90 degrees: the bottom of the circle
    expect(box.x0).toBeLessThan(500);
    expect(box.x1).toBeGreaterThan(500);
  });

  it("holds the edit whichever point the outline starts from", () => {
    const points = Array.from({ length: 60 }, (_, i): [number, number] => {
      const angle = (i / 60) * Math.PI * 2;
      return [Math.round(300 + 200 * Math.cos(angle)), Math.round(300 + 200 * Math.sin(angle))];
    });
    const edited = points.map((point, i): [number, number] => (i === 15 ? [point[0], point[1] + 30] : point));
    const rotated = [...edited.slice(40), ...edited.slice(0, 40)];
    const toPath = line().curve(curveLinearClosed);
    const box = getChangedBox(toPath(points)!, toPath(rotated)!)!;
    expect(box).toEqual({ x0: points[16][0], y0: points[14][1], x1: points[14][0], y1: points[15][1] + 30 });
  });

  it("holds the edit of a closed curve started from another point", () => {
    const ring = (shiftBy: number, bump: number) => {
      const points = Array.from({ length: 80 }, (_, i): [number, number] => {
        const angle = (i / 80) * Math.PI * 2;
        const r = 200 + (i === 20 ? bump : 0);
        return [Math.round(300 + r * Math.cos(angle)), Math.round(300 + r * Math.sin(angle))];
      });
      return line().curve(curveBasisClosed)([...points.slice(shiftBy), ...points.slice(0, shiftBy)])!;
    };
    expect(getChangedBox(ring(0, 0), ring(33, 0))).toBeNull();
    const box = getChangedBox(ring(0, 0), ring(33, 25))!;
    expect(box.y0).toBeGreaterThan(450);
    expect(box.x1 - box.x0).toBeLessThan(100);
  });

  it("sees an edit at the very start or end of an outline", () => {
    const before = "M0,0L10,0L10,10L0,10Z";
    expect(getChangedBox(before, "M0,0L10,0L10,10L0,12Z")).toEqual({ x0: 0, y0: 0, x1: 10, y1: 12 });
    expect(getChangedBox(before, "M0,0L12,0L10,10L0,10Z")).toEqual({ x0: 0, y0: 0, x1: 12, y1: 10 });
    expect(getChangedBox(before, "M1,0L10,0L10,10L0,10Z")).toEqual({ x0: 0, y0: 0, x1: 10, y1: 10 });
  });

  it("tells two outlines that start at the same point apart from one edited", () => {
    const before = square(0, 0, 10) + square(0, 0, 4);
    const after = square(0, 0, 10) + square(0, 0, 6);
    expect(getChangedBox(before, after)).toEqual({ x0: 0, y0: 0, x1: 6, y1: 6 });
  });

  it("reads an edit between outlines the paths start and end alike with", () => {
    const [head, tail] = [blob(200, 200, 100, 120), blob(900, 900, 100, 120)]; // longer than a block of the comparison
    expect(head.length).toBeGreaterThan(2048);
    const before = head + square(500, 500, 10) + tail;
    expect(getChangedBox(before, head + square(500, 500, 14) + tail)).toEqual({ x0: 500, y0: 500, x1: 514, y1: 514 });
    expect(getChangedBox(before, head + tail)).toEqual({ x0: 500, y0: 500, x1: 510, y1: 510 });
    expect(getChangedBox(head + tail, before)).toEqual({ x0: 500, y0: 500, x1: 510, y1: 510 });
    expect(getChangedBox(before, before + square(40, 40, 5))).toEqual({ x0: 40, y0: 40, x1: 45, y1: 45 });
    expect(getChangedBox(before, square(40, 40, 5) + before)).toEqual({ x0: 40, y0: 40, x1: 45, y1: 45 });
  });

  it("reads an outline that grew where the next one starts", () => {
    const before = "M0,0L10,0L10,10ZM50,50L60,50L60,60Z";
    const after = "M0,0L10,0L10,10L0,10ZM50,50L60,50L60,60Z";
    expect(getChangedBox(before, after)).toEqual({ x0: 0, y0: 0, x1: 10, y1: 10 });
    expect(getChangedBox(after, before)).toEqual({ x0: 0, y0: 0, x1: 10, y1: 10 });
  });

  it("is the whole of an edited outline when asked: a dashed line along it changes all the way", () => {
    const [head, tail] = [blob(200, 200, 100, 120), square(900, 900, 10)];
    const before = head + blob(500, 500, 40, 40) + tail;
    const after = head + blob(500, 500, 40, 40, { at: 10, by: 5 }) + tail;
    const part = getChangedBox(before, after)!;
    const whole = getChangedBox(before, after, true)!;
    expect(part.x1 - part.x0).toBeLessThan(40);
    expect(whole.x0).toBeLessThan(465);
    expect(whole.x1).toBeGreaterThan(535);
    expect(whole.y0).toBeLessThan(465);
    expect(getChangedBox(before, before, true)).toBeNull();
  });

  it("takes the dashes of a path written from the pen whole: the ones that came, went or changed", () => {
    const dashes = ["M0,0q5,5 10,0t10,0", "M40,40h10", "M80,80l5,5"];
    const before = dashes.join("");
    expect(getChangedBox(before, before)).toBeNull();
    expect(getChangedBox(before, `${before}M100,100h5`)).toEqual({ x0: 100, y0: 100, x1: 105, y1: 100 });
    expect(getChangedBox(before, dashes[0] + dashes[2])).toEqual({ x0: 40, y0: 40, x1: 50, y1: 40 });
    expect(getChangedBox(before, before.replace("h10", "h12"))).toEqual({ x0: 40, y0: 40, x1: 52, y1: 40 });
  });

  it("gives up on a path it does not follow", () => {
    expect(getChangedBox(square(0, 0, 10), "M0,0a5,5,0,0,1,10,10")).toBeUndefined();
    expect(getChangedBox(square(0, 0, 10), `${square(0, 0, 12)}m5,5L9,9`)).toBeUndefined();
    expect(getChangedBox("M0,0l5,5", "M0,0m5,6l5,5")).toBeUndefined();
  });
});
