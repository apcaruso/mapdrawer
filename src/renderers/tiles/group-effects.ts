// What the groups a layer lies in do to it as a whole: they fade, filter, mask and blend it. The tiles do the same
import { getLandCover, getWaterCover } from "@/renderers/draw-landmass";
import { readFilter } from "./filter-style";
import type { PaintOp, Sheet } from "./tile-painter";

interface Effects extends Pick<Sheet, "opacity" | "blend"> {
  opacity: number; // 0 for a group that is not shown
  ops: PaintOp[]; // what is done to the paint of the group
}

const COVERS = { land: getLandCover, water: getWaterCover };

// the masks the stylesheet gives, which it takes off again where tiles show the group, and the one of a layer that only
// tiles show
const STYLED: Record<string, keyof typeof COVERS> = {
  countryside: "land",
  landmass: "land",
  rivers: "land",
  statesBody: "land",
  provincesBody: "land",
  relig: "land",
  cults: "land",
  lakes: "water"
};

/** the mask of a group: none, one of the two the map has, or undefined for another */
function readMask(group: Element): keyof typeof COVERS | null | undefined {
  const mask = group.getAttribute("mask") || "none";
  if (mask === "none") return STYLED[group.id] ?? null;
  return /^url\(["']?#(land|water)["']?\)$/.exec(mask)?.[1] as keyof typeof COVERS | undefined;
}

/**
 * The effects of a group and the ones around it, up to the map. Undefined when one of them cannot be painted. The masks
 * are left out where the paint of the group carries them already
 */
export function readEffects(group: Element, isMasked = false): Effects | undefined {
  const effects: Effects = { opacity: 1, ops: [] };
  for (let element: Element | null = group; element && element.id !== "viewbox"; element = element.parentElement) {
    const style = getComputedStyle(element);
    const filter = readFilter(element);
    const mask = isMasked ? null : readMask(element);
    const isClipped = Boolean(style.clipPath) && style.clipPath !== "none";
    if (!filter || mask === undefined || isClipped) return undefined;
    effects.ops.push(...filter);
    if (mask) effects.ops.push({ mask: COVERS[mask]("#000"), name: mask });
    effects.opacity *= style.display === "none" ? 0 : Number(style.opacity || 1);
    if (style.mixBlendMode && style.mixBlendMode !== "normal")
      effects.blend = style.mixBlendMode as GlobalCompositeOperation;
  }
  return effects;
}
