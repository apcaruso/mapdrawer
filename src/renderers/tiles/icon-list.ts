// Icons at their places on the map: what a layer of symbols hands the tiles where another hands an outline
import { type Box, union } from "./path-geometry";

export interface IconList {
  symbols: string[]; // the symbols the places name by index
  places: Float64Array; // four numbers an icon, in paint order: symbol, x, y, size
}

const STEP = 4;

export const isIconList = (shape: unknown): shape is IconList =>
  typeof shape === "object" && shape !== null && "places" in shape;

const getIconBox = ({ places }: IconList, at: number): Box => ({
  x0: places[at + 1],
  y0: places[at + 2],
  x1: places[at + 1] + places[at + 3],
  y1: places[at + 2] + places[at + 3]
});

const isSameIcon = (a: IconList, at: number, b: IconList, to: number): boolean =>
  a.symbols[a.places[at]] === b.symbols[b.places[to]] &&
  a.places[at + 1] === b.places[to + 1] &&
  a.places[at + 2] === b.places[to + 2] &&
  a.places[at + 3] === b.places[to + 3];

/** the box around every icon, null without icons */
export function getIconsBox(list: IconList): Box | null {
  let box: Box | null = null;
  for (let at = 0; at < list.places.length; at += STEP) box = union(box, getIconBox(list, at));
  return box;
}

/**
 * Where two lists show different pictures: the box around the icons only one of them has, null when they are the
 * same. undefined when icons both have are painted in another order: that can show anywhere
 */
export function getIconsChange(before: IconList, after: IconList): Box | null | undefined {
  // an edit touches a few icons: the stretches the lists share at both ends are told apart from it cheaply
  let [from, beforeEnd, afterEnd] = [0, before.places.length, after.places.length];
  while (from < beforeEnd && from < afterEnd && isSameIcon(before, from, after, from)) from += STEP;
  while (beforeEnd > from && afterEnd > from && isSameIcon(before, beforeEnd - STEP, after, afterEnd - STEP)) {
    beforeEnd -= STEP;
    afterEnd -= STEP;
  }

  const getKey = (list: IconList, at: number) =>
    `${list.symbols[list.places[at]]} ${list.places[at + 1]} ${list.places[at + 2]} ${list.places[at + 3]}`;
  const spare = new Map<string, number>(); // how many more of an icon the old list has
  const oldKeys: string[] = [];
  for (let at = from; at < beforeEnd; at += STEP) {
    const key = getKey(before, at);
    oldKeys.push(key);
    spare.set(key, (spare.get(key) ?? 0) + 1);
  }

  let change: Box | null = null;
  const kept: string[] = [];
  for (let at = from; at < afterEnd; at += STEP) {
    const key = getKey(after, at);
    const left = spare.get(key) ?? 0;
    if (left > 0) kept.push(key);
    else change = union(change, getIconBox(after, at));
    spare.set(key, left - 1);
  }

  let next = 0;
  for (const [index, key] of oldKeys.entries()) {
    const left = spare.get(key) ?? 0;
    if (left > 0) {
      change = union(change, getIconBox(before, from + index * STEP)); // gone; which of its like does not matter
      spare.set(key, left - 1);
    } else if (kept[next++] !== key) return undefined;
  }
  return change;
}

export function isSameIcons(a: IconList, b: IconList): boolean {
  if (a.places.length !== b.places.length) return false;
  for (let at = 0; at < a.places.length; at += STEP) if (!isSameIcon(a, at, b, at)) return false;
  return true;
}

/** where in the places the icons that reach the box start, in paint order */
export function getIconsIn({ places }: IconList, box: Box): number[] {
  const found: number[] = [];
  for (let at = 0; at < places.length; at += STEP) {
    const [x, y, size] = [places[at + 1], places[at + 2], places[at + 3]];
    if (size > 0 && x <= box.x1 && y <= box.y1 && x + size >= box.x0 && y + size >= box.y0) found.push(at);
  }
  return found;
}
