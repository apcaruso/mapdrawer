// How a group draws the lines of its shapes, read off its style: the tiles paint them the same
import type { LineOp } from "./tile-painter";

export type LineStyle = Omit<LineOp, "shape">;

const toLength = (text: string): number => (/^[\d.e+-]+(px)?$/.test(text) ? Number.parseFloat(text) : Number.NaN);
const CAPS = ["butt", "round", "square"];

/**
 * Null for a group that draws no line, undefined for a line the tiles cannot paint. A shape in the group that sets a
 * stroke and a width of its own draws the line they give
 */
export function getLineStyle(group: Element, own?: Pick<LineOp, "stroke" | "width">): LineStyle | null | undefined {
  const style = getComputedStyle(group);
  const stroke = own?.stroke ?? style.stroke;
  const width = own?.width ?? toLength(style.strokeWidth);
  if (stroke === "none" || width === 0) return null;

  const dash = style.strokeDasharray === "none" ? [] : style.strokeDasharray.split(/[\s,]+/).map(toLength);
  const isPlain =
    !stroke.includes("url(") &&
    style.vectorEffect === "none" &&
    Number(style.strokeMiterlimit) === 4 &&
    toLength(style.strokeDashoffset) === 0 &&
    CAPS.includes(style.strokeLinecap) &&
    [width, ...dash].every(length => length >= 0);
  if (!isPlain) return undefined;

  const join = style.strokeLinejoin === "round" || style.strokeLinejoin === "bevel" ? style.strokeLinejoin : "miter";
  return {
    stroke,
    width,
    alpha: Number(style.strokeOpacity),
    ...(dash.some(Boolean) && { dash }), // all gaps and no dashes is a line
    cap: style.strokeLinecap as CanvasLineCap,
    join
  };
}
