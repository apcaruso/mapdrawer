// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSymbol } from "./symbol-drawing";

// read the way the page is
const parse = (markup: string) =>
  new DOMParser().parseFromString(`<svg>${markup}</svg>`, "text/html").body.firstElementChild!.firstElementChild!;
const read = (content: string, attributes = `viewBox="0 0 10 10"`) =>
  readSymbol(parse(`<symbol id="s" ${attributes}>${content}</symbol>`));

describe("readSymbol", () => {
  it("reads a path as a black fill, the way SVG paints one with no paint set", () => {
    expect(read(`<path d="M1,1h2v2z"/>`)).toEqual({ view: [0, 0, 10, 10], parts: [{ d: "M1,1h2v2z", fill: "#000" }] });
  });

  it("reads a line with its width, ends, corners and dashes, and no fill when that is none", () => {
    const line = `<path d="M0,0h5" fill="none" stroke="#123" stroke-width="0.5" stroke-linecap="round" stroke-linejoin="bevel" stroke-dasharray="1 2"/>`;
    expect(read(line)?.parts).toEqual([
      { d: "M0,0h5", stroke: "#123", width: 0.5, cap: "round", join: "bevel", dash: [1, 2] }
    ]);
  });

  it("paints the fill of a shape beneath its line", () => {
    expect(read(`<path d="M0,0h5" fill="#abc" stroke="red"/>`)?.parts).toEqual([
      { d: "M0,0h5", fill: "#abc" },
      { d: "M0,0h5", stroke: "red", width: 1 }
    ]);
  });

  it("hands the paint of a group down, and lets a shape set its own", () => {
    const group = `<g fill="#abc" stroke="#123" stroke-width="2"><path d="M0,0h1"/><path d="M0,1h1" fill="none" stroke-width="3"/></g>`;
    expect(read(group)?.parts).toEqual([
      { d: "M0,0h1", fill: "#abc" },
      { d: "M0,0h1", stroke: "#123", width: 2 },
      { d: "M0,1h1", stroke: "#123", width: 3 }
    ]);
  });

  it("turns the other shapes into outlines", () => {
    const shapes = `<polygon points="1,2 3,4 5,2"/><rect x="1" y="2" width="3" height="4"/><circle cx="5" cy="5" r="2"/><ellipse cx="5" cy="5" rx="2" ry="1"/>`;
    expect(read(shapes)?.parts.map(part => part.d)).toEqual([
      "M1,2L3,4L5,2Z",
      "M1,2h3v4h-3Z",
      "M3,5a2,2 0 1,0 4,0a2,2 0 1,0 -4,0Z",
      "M3,5a2,1 0 1,0 4,0a2,1 0 1,0 -4,0Z"
    ]);
  });

  it("rounds the corners of a rect: one radius stands for both, and neither is more than half the side", () => {
    const rects = `<rect x="1" y="2" width="10" height="6" rx="2"/><rect width="10" height="6" rx="9" ry="1"/><rect width="4" height="4" rx="0" ry="1"/>`;
    expect(read(rects)?.parts.map(part => part.d)).toEqual([
      "M3,2h6a2,2 0 0,1 2,2v2a2,2 0 0,1 -2,2h-6a2,2 0 0,1 -2,-2v-2a2,2 0 0,1 2,-2Z",
      "M5,0h0a5,1 0 0,1 5,1v4a5,1 0 0,1 -5,1h0a5,1 0 0,1 -5,-1v-4a5,1 0 0,1 5,-1Z",
      "M0,0h4v4h-4Z"
    ]);
  });

  it("leaves out a shape with no size, as SVG draws none", () => {
    expect(read(`<rect width="0" height="4"/><circle cx="1" cy="1"/><polygon points=""/><path/>`)?.parts).toEqual([]);
  });

  it("keeps the fading of a shape, and how it is moved, one move after the moves around it", () => {
    const moved = `<g transform="translate(2 3)"><path d="M0,0h1" opacity="0.4" transform="scale(2)"/></g>`;
    expect(read(moved)?.parts).toEqual([{ d: "M0,0h1", fill: "#000", matrix: [2, 0, 0, 2, 2, 3], alpha: 0.4 }]);
  });

  it("reads a turn about a point and a matrix", () => {
    const [turned, set] = read(
      `<path d="M0,0h1" transform="rotate(90, 1, 1)"/><path d="M0,0h1" transform="matrix(1 2 3 4 5 6)"/>`
    )!.parts;
    expect(turned.matrix!.map(value => Math.round(value * 1e6) / 1e6 + 0)).toEqual([0, 1, -1, 0, 2, 0]);
    expect(set.matrix).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it.each([
    ["a shape it does not know", `<text>a</text>`],
    ["an attribute it does not know", `<path d="M0,0h1" filter="url(#blur)"/>`],
    ["a paint that is no plain colour", `<path d="M0,0h1" fill="url(#gradient)"/>`],
    ["the colour of the text", `<path d="M0,0h1" stroke="currentColor"/>`],
    ["a faded group: its shapes would have to be faded as one", `<g opacity="0.5"><path d="M0,0h1"/></g>`],
    ["a faded shape with both a fill and a line", `<path d="M0,0h1" stroke="#000" opacity="0.5"/>`],
    ["a move it cannot read", `<path d="M0,0h1" transform="skewX(10)"/>`],
    ["a number that is none", `<circle cx="a" cy="1" r="2"/>`],
    ["an odd count of point numbers", `<polygon points="1,2 3"/>`]
  ])("gives up on %s", (_, content) => {
    expect(read(content)).toBeUndefined();
  });

  it("gives up on a symbol with no view, or with more set on it than its view", () => {
    expect(read(`<path d="M0,0h1"/>`, "")).toBeUndefined();
    expect(read(`<path d="M0,0h1"/>`, `viewBox="0 0 0 10"`)).toBeUndefined();
    expect(read(`<path d="M0,0h1"/>`, `viewBox="0 0 10 10" preserveAspectRatio="none"`)).toBeUndefined();
  });

  it("reads every relief symbol of the page: none is left to the slower images", () => {
    const html = readFileSync("src/index.html", "utf8");
    const symbols = html.match(/<symbol id="relief-[\s\S]*?<\/symbol>/g) ?? [];
    expect(symbols.length).toBeGreaterThan(50);
    for (const markup of symbols) {
      const symbol = parse(markup);
      expect(readSymbol(symbol)?.parts.length, symbol.id).toBeGreaterThan(0);
    }
  });
});
