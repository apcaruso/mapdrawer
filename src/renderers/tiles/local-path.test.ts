import { describe, expect, it } from "vitest";
import { type Frame, getStarts, type Pen, traceArea, traceDashes, traceLine } from "./local-path";
import { type Box, getTrack } from "./path-geometry";

const box: Box = { x0: 1000, y0: 1000, x1: 1010, y1: 1010 };
const frame: Frame = { x: 1000, y: 1000, density: 10, map: { width: 5000, height: 5000 } };

function createPen() {
  const steps: string[] = [];
  const write =
    (name: string) =>
    (...numbers: number[]) =>
      void steps.push([name, ...numbers.map(number => Math.round(number * 100) / 100)].join(" "));
  const pen: Pen = { moveTo: write("M"), lineTo: write("L"), bezierCurveTo: write("C"), closePath: write("Z") };
  return { pen, steps };
}

const area = (d: string) => {
  const { pen, steps } = createPen();
  traceArea(getTrack(d)!, box, frame, pen);
  return steps;
};
const line = (d: string) => {
  const { pen, steps } = createPen();
  return traceLine(getTrack(d)!, box, frame, pen) ? steps : null;
};
const dashes = (d: string, dash: number[], within = box) => {
  const { pen, steps } = createPen();
  const track = getTrack(d)!;
  return traceDashes(track, getStarts(track), dash, within, frame, pen) ? steps : null;
};

describe("traceArea", () => {
  it("measures the outline from the corner of the frame", () => {
    expect(area("M1001,1002L1005,1002L1005,1006Z")).toEqual(["M 10 20", "L 50 20", "L 50 60", "L 10 20", "Z"]);
  });

  it("goes straight past what winds beyond one side of the box", () => {
    const winding = "M1005,1005L1020,1005L1030,1020L1040,900L1050,1030L1020,1008L1005,1008Z";
    expect(area(winding)).toEqual(["M 50 50", "L 200 50", "L 200 80", "L 50 80", "L 50 50", "Z"]);
  });

  it("keeps the corners that go around the box", () => {
    expect(area("M900,900L1100,900L1100,1100L900,1100Z")).toEqual([
      "M -1000 -1000",
      "L 1000 -1000",
      "L 1000 1000",
      "L -1000 1000",
      "L -1000 -1000",
      "Z"
    ]);
  });

  it("cuts a long curve down to what passes by the box", () => {
    const steps = area("M1005,1005C2005,1005 3005,1005 4005,1005L4005,1006L1005,1006Z");
    const curves = steps.filter(step => step.startsWith("C"));
    expect(curves).toHaveLength(1);
    expect(Number(curves[0].split(" ")[5])).toBeLessThan(200 + 10 * 100);
    expect(steps.slice(2)).toEqual(["L 30050 60", "L 50 60", "L 50 50", "Z"]);
  });
});

describe("traceLine", () => {
  it("draws the stretches that reach the box, and nothing else", () => {
    expect(line("M1005,1005L1020,1005L1030,1005L1030,1008L1005,1008")).toEqual([
      "M 50 50",
      "L 200 50",
      "M 300 80",
      "L 50 80"
    ]);
    expect(line("M0,0L10,10")).toBeNull();
  });

  it("turns the corner where a closed outline starts", () => {
    expect(line("M1005,1005L1020,1005L1030,1020L900,1020L900,1005Z")).toEqual(["M -1000 50", "L 50 50", "L 200 50"]);
    expect(line("M1001,1001L1005,1001L1005,1005Z")).toEqual(["M 10 10", "L 50 10", "L 50 50", "L 10 10", "Z"]);
  });
});

describe("traceDashes", () => {
  it("counts the dashes from the start of the outline", () => {
    expect(dashes("M999,1005L1005,1005", [2, 1])).toEqual(
      ["M 0 50", "L 10 50", "M 20 50", "L 40 50", "M 50 50", "L 50 50"].slice(0, 4)
    );
  });

  it("carries a dash around a corner", () => {
    expect(dashes("M1001,1005L1005,1005L1005,1009", [3, 0.5])).toEqual([
      "M 10 50",
      "L 40 50",
      "M 45 50",
      "L 50 50",
      "L 50 75",
      "M 50 80",
      "L 50 90"
    ]);
  });

  it("lays them in the same places for two boxes on a curve", () => {
    const curve = "M1000,1000C1000,1030 1030,1030 1030,1000";
    const ends = (steps: string[]) => new Set(steps.filter(step => step.startsWith("M")).map(step => step.slice(2)));
    const whole = ends(dashes(curve, [0.5, 0.5], { x0: 990, y0: 990, x1: 1040, y1: 1040 })!);
    const part = [...ends(dashes(curve, [0.5, 0.5], { x0: 1010, y0: 1010, x1: 1020, y1: 1040 })!)];
    expect(part.length).toBeGreaterThan(5);
    expect(part.slice(1).filter(place => !whole.has(place))).toEqual([]);
  });

  it("shows a dash of no length as a dot", () => {
    expect(dashes("M1000,1005L1010,1005", [0, 5])).toEqual(
      ["M 0 50", "L 0.01 50", "M 50 50", "L 50.01 50", "M 100 50", "L 100 50"].slice(0, 4)
    );
  });
});

describe("getTrack", () => {
  it("reads every command it can follow as points", () => {
    const track = getTrack("M0,0H10V10Q10,20 20,20t10,10Z")!;
    const ends = Array.from({ length: track.pieces.length / 8 }, (_, i) => [
      ...track.pieces.subarray(i * 8 + 6, i * 8 + 8)
    ]);
    expect(ends).toEqual([
      [10, 0],
      [10, 10],
      [20, 20],
      [30, 30],
      [0, 0]
    ]);
    expect(track.isClosed).toBe(true);
    expect([...track.pieces.subarray(24, 32)].map(Math.round)).toEqual([20, 20, 27, 20, 30, 23, 30, 30]);
    expect(getTrack("M0,0A5,5 0 0 1 10,10")).toBeUndefined();
  });
});
