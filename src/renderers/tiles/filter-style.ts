// What the filter of a group does, read off the page: a drop shadow is one the tiles paint themselves
import type { ShadowOp } from "./tile-painter";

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

/** The filter of a group: null without one, undefined for one that is not a filter of the page */
export function getFilter(group: Element): Element | null | undefined {
  // the attribute: a group whose tiles carry its filter computes to none
  const filter = group.getAttribute("filter")?.trim();
  if (!filter || filter === "none") return (group as SVGElement).style?.filter ? undefined : null;
  const id = /^url\(\s*["']?#([^"')\s]+)["']?\s*\)$/.exec(filter)?.[1];
  const element = id ? group.ownerDocument.getElementById(id) : null;
  return element?.localName === "filter" ? element : undefined;
}

/** Null for a group without a filter, undefined for a filter the tiles cannot paint */
export function getShadow(group: Element): Shadow | null | undefined {
  const filter = getFilter(group);
  return filter ? readShadow(filter) : filter;
}
