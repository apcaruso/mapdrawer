// What a symbol of the page draws, as fills and lines a canvas can repeat: a worker has no SVG to draw the symbol with

export type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];

interface Part {
  d: string;
  matrix?: Matrix;
  alpha?: number;
}

export interface FillPart extends Part {
  fill: string;
}

export interface LinePart extends Part {
  stroke: string;
  width: number;
  cap?: CanvasLineCap;
  join?: CanvasLineJoin;
  dash?: number[];
}

export type DrawingPart = FillPart | LinePart;

export interface Drawing {
  view: [x: number, y: number, width: number, height: number]; // its viewBox: what lies outside is not shown
  parts: DrawingPart[]; // in paint order
}

/** as much of an element as is read here */
export interface SymbolNode {
  tagName: string;
  getAttributeNames: () => string[];
  getAttribute: (name: string) => string | null;
  children: ArrayLike<SymbolNode>;
}

interface Paint {
  fill: string;
  stroke: string;
  width: number;
  cap: CanvasLineCap;
  join: CanvasLineJoin;
  dash: number[];
  matrix: Matrix | null;
  alpha: number; // of the element alone: it is not handed down
}

const START: Paint = {
  fill: "#000",
  stroke: "none",
  width: 1,
  cap: "butt",
  join: "miter",
  dash: [],
  matrix: null,
  alpha: 1
};
const CAPS = ["butt", "round", "square"];
const JOINS = ["miter", "round", "bevel"];
const NO_COLOURS = ["currentcolor", "inherit", "initial", "unset", "revert"];

type Read = (name: string) => number; // a number of the element, 0 when it has none

/** the outline of each shape element, from the attributes named. An empty one draws nothing */
const SHAPES: Record<string, { names: string[]; getPath: (read: Read, node: SymbolNode) => string | undefined }> = {
  path: { names: ["d"], getPath: (_, node) => node.getAttribute("d") ?? "" },
  polygon: {
    names: ["points"],
    getPath: (_, node) => {
      const points = getNumbers(node.getAttribute("points") ?? "");
      if (!points || points.length % 2) return undefined;
      const pairs = Array.from(
        { length: points.length / 2 },
        (_, index) => `${points[2 * index]},${points[2 * index + 1]}`
      );
      return pairs.length ? `M${pairs.join("L")}Z` : "";
    }
  },
  ellipse: {
    names: ["cx", "cy", "rx", "ry"],
    getPath: read => getEllipse(read("cx"), read("cy"), read("rx"), read("ry"))
  },
  circle: { names: ["cx", "cy", "r"], getPath: read => getEllipse(read("cx"), read("cy"), read("r"), read("r")) },
  rect: {
    names: ["x", "y", "width", "height", "rx", "ry"],
    getPath: (read, node) => {
      const [x, y, width, height] = [read("x"), read("y"), read("width"), read("height")];
      if (!(width > 0 && height > 0)) return "";
      // a corner radius that is not set is the other one; neither is more than half the side
      const [rx, ry] = [
        read(node.getAttribute("rx") === null ? "ry" : "rx"),
        read(node.getAttribute("ry") === null ? "rx" : "ry")
      ];
      if (rx < 0 || ry < 0) return undefined;
      if (!rx || !ry) return `M${x},${y}h${width}v${height}h${-width}Z`;
      const [a, b] = [Math.min(rx, width / 2), Math.min(ry, height / 2)];
      const turn = (dx: number, dy: number) => `a${a},${b} 0 0,1 ${dx},${dy}`;
      const [across, down] = [width - 2 * a, height - 2 * b];
      return `M${x + a},${y}h${across}${turn(a, b)}v${down}${turn(-a, b)}h${-across}${turn(-a, -b)}v${-down}${turn(a, -b)}Z`;
    }
  }
};

const getEllipse = (cx: number, cy: number, rx: number, ry: number): string =>
  rx > 0 && ry > 0 ? `M${cx - rx},${cy}a${rx},${ry} 0 1,0 ${2 * rx},0a${rx},${ry} 0 1,0 ${-2 * rx},0Z` : "";

/** The drawing of a symbol, or undefined when the symbol uses what is not read here: it is then left to SVG */
export function readSymbol(symbol: SymbolNode): Drawing | undefined {
  const view = getNumbers(symbol.getAttribute("viewBox") ?? "");
  const isPlain = symbol.getAttributeNames().every(name => name === "id" || name === "viewBox");
  if (!isPlain || view?.length !== 4 || !(view[2] > 0 && view[3] > 0)) return undefined;
  const parts: DrawingPart[] = [];
  const isRead = Array.from(symbol.children).every(child => readNode(child, START, parts));
  return isRead ? { view: view as Drawing["view"], parts } : undefined;
}

function readNode(node: SymbolNode, inherited: Paint, parts: DrawingPart[]): boolean {
  const tag = node.tagName.toLowerCase();
  const shape = SHAPES[tag];
  if (!shape && tag !== "g") return false;
  const paint = readPaint(node, inherited, shape?.names ?? []);
  if (!paint) return false;
  if (!shape) return paint.alpha === 1 && Array.from(node.children).every(child => readNode(child, paint, parts));

  let isNumeric = true;
  const read: Read = name => {
    const value = Number(node.getAttribute(name) ?? 0);
    if (!Number.isFinite(value)) isNumeric = false;
    return value;
  };
  const d = shape.getPath(read, node);
  if (d === undefined || !isNumeric) return false;
  const isFilled = paint.fill !== "none";
  const isLined = paint.stroke !== "none" && paint.width > 0;
  if (isFilled && isLined && paint.alpha < 1) return false; // the two would have to be faded as one
  if (!d) return true;

  const part: Part = {
    d,
    ...(paint.matrix && { matrix: paint.matrix }),
    ...(paint.alpha < 1 && { alpha: paint.alpha })
  };
  if (isFilled) parts.push({ ...part, fill: paint.fill });
  if (isLined) {
    const { stroke, width, cap, join, dash } = paint;
    const style = { ...(cap !== "butt" && { cap }), ...(join !== "miter" && { join }), ...(dash.length && { dash }) };
    parts.push({ ...part, stroke, width, ...style });
  }
  return true;
}

/** how the element is painted, or undefined when an attribute of it is not known here */
function readPaint(node: SymbolNode, inherited: Paint, own: string[]): Paint | undefined {
  const paint = { ...inherited, alpha: 1 };
  for (const name of node.getAttributeNames()) {
    if (own.includes(name)) continue;
    const value = (node.getAttribute(name) ?? "").trim();
    if (name === "fill" || name === "stroke") {
      if (!value || value.includes("(") === !/^rgba?\(/.test(value) || NO_COLOURS.includes(value.toLowerCase()))
        return undefined;
      paint[name] = value;
    } else if (name === "stroke-width" || name === "opacity") {
      const number = value ? Number(value) : Number.NaN;
      if (!(number >= 0)) return undefined;
      if (name === "opacity") paint.alpha = Math.min(1, number);
      else paint.width = number;
    } else if (name === "stroke-linecap") {
      if (!CAPS.includes(value)) return undefined;
      paint.cap = value as CanvasLineCap;
    } else if (name === "stroke-linejoin") {
      if (!JOINS.includes(value)) return undefined;
      paint.join = value as CanvasLineJoin;
    } else if (name === "stroke-dasharray") {
      const dash = value === "none" ? [] : getNumbers(value);
      if (!dash || dash.some(length => length < 0)) return undefined;
      paint.dash = dash.some(length => length > 0) ? dash : [];
    } else if (name === "transform") {
      const matrix = readTransform(value);
      if (!matrix) return undefined;
      paint.matrix = paint.matrix ? multiply(paint.matrix, matrix) : matrix;
    } else return undefined;
  }
  return paint;
}

/** numbers set apart by spaces or commas, or undefined when something else is among them */
function getNumbers(text: string): number[] | undefined {
  const numbers = text
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  return numbers.every(Number.isFinite) ? numbers : undefined;
}

/** a after b: what b does to a point, then a */
function multiply([a1, b1, c1, d1, e1, f1]: Matrix, [a2, b2, c2, d2, e2, f2]: Matrix): Matrix {
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1
  ];
}

const TRANSFORMS: Record<string, (values: number[]) => Matrix | undefined> = {
  matrix: values => (values.length === 6 ? (values as Matrix) : undefined),
  translate: ([x, y = 0, ...rest]) => (x === undefined || rest.length ? undefined : [1, 0, 0, 1, x, y]),
  scale: ([x, y = x, ...rest]) => (x === undefined || rest.length ? undefined : [x, 0, 0, y, 0, 0]),
  rotate: ([degrees, x = 0, y = 0, ...rest]) => {
    if (degrees === undefined || rest.length) return undefined;
    const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
    return [cos, sin, -sin, cos, x - x * cos + y * sin, y - x * sin - y * cos];
  }
};

function readTransform(text: string): Matrix | undefined {
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  const pattern = /\s*,?\s*([a-zA-Z]+)\s*\(([^)]*)\)/gy;
  let end = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const values = getNumbers(match[2]);
    const next = values && TRANSFORMS[match[1]]?.(values);
    if (!next) return undefined;
    matrix = multiply(matrix, next);
    end = pattern.lastIndex;
  }
  return text.slice(end).trim() ? undefined : matrix;
}
