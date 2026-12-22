// What the filter of a group does, read off the page: the tiles paint it themselves, but for the ones made of noise
import type { FilterOp, PaintOp, ShadowOp } from "./tile-painter";

export type Shadow = ShadowOp["shadow"];

const toNumber = (element: Element, name: string): number => Number(element.getAttribute(name) ?? 0);

/** The shadow a filter drops: the blurred alpha of what it filters, moved or not, under the thing itself */
export function readShadow(filter: Element): Shadow | undefined {
  if (filter.hasAttribute("primitiveUnits") || filter.hasAttribute("filterUnits")) return undefined;
  const steps = Array.from(filter.children);
  const [blur, offset, merge] = steps.length === 2 ? [steps[0], null, steps[1]] : steps;
  if (steps.length < 2 || steps.length > 3 || blur.localName !== "feGaussianBlur" || merge.localName !== "feMerge") {
    return undefined;
  }
  if (offset && (offset.localName !== "feOffset" || offset.hasAttribute("in"))) return undefined;

  const [under, over] = Array.from(merge.children);
  const isMerged =
    merge.children.length === 2 && !under.hasAttribute("in") && over.getAttribute("in") === "SourceGraphic";
  const deviation = toNumber(blur, "stdDeviation");
  if (!isMerged || blur.getAttribute("in") !== "SourceAlpha" || !(deviation >= 0)) return undefined;

  const [dx, dy] = offset ? [toNumber(offset, "dx"), toNumber(offset, "dy")] : [0, 0];
  return Number.isFinite(dx + dy) ? { blur: deviation, dx, dy } : undefined;
}

/** The filter of the page a group names: null without one, undefined when it names something else */
function getFilter(group: Element): Element | null | undefined {
  const filter = group.getAttribute("filter")?.trim();
  if (!filter || filter === "none") return (group as SVGElement).style?.filter ? undefined : null;
  const id = /^url\(\s*["']?#([^"')\s]+)["']?\s*\)$/.exec(filter)?.[1];
  const element = id ? group.ownerDocument.getElementById(id) : null;
  return element?.localName === "filter" ? element : undefined;
}

/** The one step of a filter that blurs or recolours what it filters, and nothing else */
function readStep(filter: Element): FilterOp["filter"] | undefined {
  const [step] = Array.from(filter.children);
  const from = step?.getAttribute("in") ?? "SourceGraphic";
  if (filter.children.length !== 1 || from !== "SourceGraphic") return undefined;
  if (step.localName === "feGaussianBlur") {
    const blur = toNumber(step, "stdDeviation");
    return blur >= 0 ? { blur } : undefined;
  }
  if (step.localName !== "feColorMatrix" || (step.getAttribute("type") ?? "matrix") !== "matrix") return undefined;
  const matrix = (step.getAttribute("values") ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const isOfColours = matrix.length === 20 && [3, 4, 8, 9, 13, 14].every(at => matrix[at] === 0);
  return isOfColours && matrix.slice(15).join() === "0,0,0,1,0" ? { matrix } : undefined;
}

const FUNCTION = /([a-z-]+)\(([^()]*)\)/g;

/** Filter functions: the lengths of a blur are in the units of the map, the others know none */
function readFunctions(text: string): FilterOp["filter"] | undefined {
  const functions = Array.from(text.matchAll(FUNCTION));
  if (!functions.length || text.replace(FUNCTION, "").trim()) return undefined;
  const others: string[] = [];
  let blur = 0;
  for (const [whole, name, value] of functions) {
    if (name === "url" || name === "drop-shadow") return undefined;
    if (name === "blur") blur = Number.parseFloat(value) || 0;
    else others.push(whole);
  }
  return { ...(blur && { blur }), ...(others.length && { css: others.join(" ") }) };
}

/** What a filter does as something to paint, undefined for one the tiles cannot paint */
export function readFilter(group: Element): PaintOp[] | undefined {
  const text = (group.getAttribute("filter") || (group as SVGElement).style?.filter || "none").trim();
  if (text === "none") return [];
  const functions = readFunctions(text);
  if (functions) return [{ filter: functions }];
  const filter = getFilter(group);
  const shadow = filter && readShadow(filter);
  if (shadow) return [{ shadow }];
  const step = filter && readStep(filter);
  return step ? [{ filter: step }] : undefined;
}
