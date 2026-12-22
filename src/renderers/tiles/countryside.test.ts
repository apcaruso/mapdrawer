import { describe, expect, it } from "vitest";
import {
  CELL_STEP,
  type CountryOp,
  type Countryside,
  getCountryChange,
  isCountryside,
  paintCountryside,
  TOWN_STEP,
  WATER
} from "./countryside";
import type { Canvas2D } from "./tile-painter";

const SPACING = 10;
const METER = 1 / 4828; // map units in a metre at the default scale
const [WOODS, FIELD, LANE, ROOF] = ["woods", "field", "lane", "roof"];
const op: CountryOp = { country: "country", woods: WOODS, fields: [FIELD], lanes: LANE, roofs: ROOF, shade: 0 };

type Land = [woods: number, fields: number, height: number];

/** cells in rows, ten units apart, from 0 to 200 either way */
function createCountry(getLand: (x: number, y: number) => Land, towns: number[] = [], seed = 5): Countryside {
  const cells: number[] = [];
  for (let x = 0; x <= 200; x += SPACING) for (let y = 0; y <= 200; y += SPACING) cells.push(x, y, ...getLand(x, y));
  return { cells: Float64Array.from(cells), towns: Float64Array.from(towns), spacing: SPACING, meter: METER, seed };
}

interface Drawn {
  color: string;
  alpha: number;
  points: [number, number][]; // on the map
  area: number; // in square map units, holes left out
}

/** the area of rings, the ones that turn the other way taken off */
function getArea(rings: [number, number][][]): number {
  let area = 0;
  for (const ring of rings)
    for (const [index, [x, y]] of ring.entries()) {
      const [nextX, nextY] = ring[(index + 1) % ring.length];
      area += (x * nextY - nextX * y) / 2;
    }
  return Math.abs(area);
}

/** what is painted on a tile, by its place on the map */
function paint(country: Countryside, level: number, column: number, row: number, given = op) {
  const density = 2 ** level;
  const span = 512 / density;
  const frame = {
    x: column * span - 1 / density,
    y: row * span - 1 / density,
    density,
    map: { width: 200, height: 200 }
  };
  const drawn: Drawn[] = [];
  const pictures: Uint8ClampedArray[] = [];
  const write = (path: unknown, color: unknown, alpha: number) => {
    const rings = (path as { rings: [number, number][][] }).rings.map(ring =>
      ring.map(([x, y]): [number, number] => [frame.x + x / density, frame.y + y / density])
    );
    if (rings.length) drawn.push({ color: String(color), alpha, points: rings.flat(), area: getArea(rings) });
  };
  const canvas = {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    setLineDash: () => {},
    drawImage: () => {},
    save: () => {},
    restore: () => {},
    translate: () => {},
    clip: () => {},
    fill: (path: unknown) => write(path, canvas.fillStyle, canvas.globalAlpha),
    stroke: (path: unknown) => write(path, canvas.strokeStyle, canvas.globalAlpha)
  };
  const createPath = () => {
    const rings: [number, number][][] = [];
    const add = (x: number, y: number) => void rings[rings.length - 1].push([x, y]);
    const moveTo = (x: number, y: number) => void rings.push([[x, y]]);
    const quadraticCurveTo = (_x: number, _y: number, x: number, y: number) => add(x, y);
    return { rings, moveTo, lineTo: add, quadraticCurveTo } as unknown as Path2D;
  };
  const createPicture = (pixels: Uint8ClampedArray<ArrayBuffer>) => {
    pictures.push(pixels);
    return {} as CanvasImageSource;
  };
  const edge = 2 / density;
  const box = {
    x0: column * span - edge,
    y0: row * span - edge,
    x1: (column + 1) * span + edge,
    y1: (row + 1) * span + edge
  };
  const tools = { createPath, createPicture };
  const isPainted = paintCountryside(canvas as unknown as Canvas2D, country, given, box, frame, tools);
  const getPoints = (color: string) => drawn.filter(one => one.color === color).flatMap(one => one.points);
  return { isPainted, drawn, pictures, getPoints };
}

const lush = createCountry(() => [0.5, 0.6, 0.2]);
const LEVELS = [6, 7, 8, 9, 11, 13];
const at = (level: number, place: number) => Math.floor((place * 2 ** level) / 512);

describe("paintCountryside", () => {
  it("paints the same along the edge two tiles share", () => {
    const country = createCountry(() => [0.8, 0.8, 0.2]);
    const seen = new Set<string>();
    // at level 9 a few edges run through a village
    const places = [
      ...LEVELS.map(level => [level, 99.9]),
      ...[91, 92, 93, 94, 95, 96, 97, 98].map(place => [9, place])
    ];
    for (const [level, place] of places) {
      const [column, row] = [at(level, place), at(level, 100)];
      const edge = ((column + 1) * 512) / 2 ** level;
      const near = (points: [number, number][]) =>
        points
          .filter(([x]) => Math.abs(x - edge) < 1 / 2 ** level)
          .map(([x, y]) => `${x.toFixed(6)} ${y.toFixed(6)}`)
          .sort();
      const [left, right] = [paint(country, level, column, row), paint(country, level, column + 1, row)];
      const colors = [WOODS, FIELD, ROOF].filter(color => near(left.getPoints(color)).length);
      for (const color of colors) {
        expect(near(right.getPoints(color))).toEqual(near(left.getPoints(color)));
        seen.add(color);
      }
    }
    expect([...seen].sort()).toEqual([FIELD, ROOF, WOODS]);
  });

  it("paints nothing where there is no land, and nothing on land that is bare and flat", () => {
    const sea = createCountry(() => [0, 0, WATER]);
    const bare = createCountry(() => [0, 0, 0]);
    for (const level of LEVELS) {
      expect(paint(sea, level, at(level, 100), at(level, 100), { ...op, shade: 1 }).isPainted).toBe(false);
      expect(paint(bare, level, at(level, 100), at(level, 100), { ...op, shade: 1 }).isPainted).toBe(false);
    }
  });

  it("covers more of the land with woods the more of them its cells have", () => {
    const getShare = (woods: number) => {
      const country = createCountry(() => [woods, 0, 0.2]);
      return paint(country, 6, at(6, 100), at(6, 100)).drawn.find(({ color }) => color === WOODS)!.area / 8 ** 2;
    };
    expect(getShare(0.3)).toBeGreaterThan(0.05);
    expect(getShare(0.6)).toBeGreaterThan(getShare(0.3) + 0.1);
    expect(getShare(1)).toBeGreaterThan(getShare(0.6) + 0.1);
  });

  it("keeps the woods in place from one level to the next", () => {
    // half the land has them, the other has none: at every level they end about halfway between the cells
    const country = createCountry(x => [x < 100 ? 1 : 0, 0, 0.2]);
    for (const level of [6, 7, 8]) {
      const xs = paint(country, level, at(level, 104), at(level, 100))
        .getPoints(WOODS)
        .map(([x]) => x);
      expect(xs.every(x => x < 112)).toBe(true);
    }
    expect(paint(country, 8, at(8, 85), at(8, 100)).getPoints(WOODS).length).toBeGreaterThan(0);
    expect(paint(country, 8, at(8, 125), at(8, 100)).getPoints(WOODS)).toEqual([]);
  });

  it("shows a wood as few smooth patches from afar, and tree by tree only from close by", () => {
    const country = createCountry(() => [0.8, 0, 0.2]);
    const countShapes = (level: number) =>
      paint(country, level, at(level, 100), at(level, 100)).drawn.filter(({ color }) => color === WOODS).length;
    expect(LEVELS.slice(0, 5).map(countShapes)).toEqual([1, 1, 1, 1, 1]);
    expect(countShapes(13)).toBeGreaterThan(1);
  });

  it("starts faint, so that the map stays readable where the woods appear", () => {
    const country = createCountry(() => [0.8, 0, 0.2]);
    const [first, , later, last] = LEVELS.map(
      level => paint(country, level, at(level, 100), at(level, 100)).drawn.find(({ color }) => color === WOODS)!.alpha
    );
    expect(first).toBeLessThan(0.3);
    expect(later).toBeGreaterThan(first);
    expect(last).toBeGreaterThan(0.7);
  });

  it("keeps woods, fields and houses clear of a burg, as far as its people need", () => {
    const radius = 0.12;
    const country = createCountry(() => [1, 0, 0.2], [100, 100, radius]);
    const { getPoints } = paint(country, 11, at(11, 100), at(11, 100));
    const getFar = ([x, y]: [number, number]) => Math.hypot(x - 100, y - 100);
    expect(getPoints(ROOF)).toEqual([]);
    expect(Math.min(...getPoints(WOODS).map(getFar))).toBeGreaterThan(radius * 0.7);
  });

  it("has villages only where the land is farmed", () => {
    const countRoofs = (country: Countryside) => paint(country, 7, at(7, 100), at(7, 100)).getPoints(ROOF).length;
    expect(countRoofs(lush)).toBeGreaterThan(0);
    expect(countRoofs(createCountry(() => [0.5, 0, 0.2]))).toBe(0);
  });

  it("lights the slopes that face the upper left and shades the others", () => {
    const getShade = (country: Countryside) => {
      const { pictures } = paint(country, 7, at(7, 100), at(7, 100), { ...op, shade: 1 });
      let [light, dark] = [0, 0];
      for (let i = 0; i < pictures[0].length; i += 4) {
        if (pictures[0][i]) light += pictures[0][i + 3];
        else dark += pictures[0][i + 3];
      }
      return light - dark;
    };
    expect(getShade(createCountry((x, y) => [0, 0, (x + y) / 400]))).toBeGreaterThan(0);
    expect(getShade(createCountry((x, y) => [0, 0, 1 - (x + y) / 400]))).toBeLessThan(0);
  });
});

describe("getCountryChange", () => {
  const change = (edit: (country: Countryside) => void): ReturnType<typeof getCountryChange> => {
    const after = { ...lush, cells: lush.cells.slice() };
    edit(after);
    return getCountryChange(lush, after);
  };

  it("finds none between two that say the same", () => {
    expect(change(() => {})).toBe(null);
  });

  it("reaches as far around a cell as the cell counts", () => {
    const index = lush.cells.findIndex((x, i) => i % CELL_STEP === 0 && x === 100 && lush.cells[i + 1] === 50);
    const box = change(country => (country.cells[index + 2] = 0))!;
    expect(box.x0).toBeLessThan(100 - 2 * SPACING);
    expect(box.x1).toBeGreaterThan(100 + 2 * SPACING);
    expect(box.x1).toBeLessThan(100 + 4 * SPACING);
    expect(box.y0 + box.y1).toBeCloseTo(100);
  });

  it("covers a burg that is new or gone, where it was and where it is", () => {
    const box = change(country => (country.towns = Float64Array.from([60, 60, 0.1])))!;
    expect(box.x0 + box.x1).toBeCloseTo(120);
    const moved = getCountryChange(
      { ...lush, towns: Float64Array.from([60, 60, 0.1]) },
      { ...lush, towns: Float64Array.from([90, 60, 0.1]) }
    )!;
    expect(moved.x0).toBeLessThan(40);
    expect(moved.x1).toBeGreaterThan(110);
    expect(TOWN_STEP).toBe(3);
  });

  it("can be anywhere when the seed, the scale or the cells are others", () => {
    expect(change(country => (country.seed = 6))).toBe(undefined);
    expect(change(country => (country.meter *= 2))).toBe(undefined);
    expect(change(country => (country.cells = country.cells.slice(CELL_STEP)))).toBe(undefined);
  });

  it("is asked of countrysides alone", () => {
    expect(isCountryside(lush)).toBe(true);
    expect(isCountryside("M0,0H9Z")).toBe(false);
  });
});
