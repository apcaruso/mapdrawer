// Which groups of a layer share their tiles: neighbours that lie one over the other with nothing drawn in between.
// One image for all of them is one to paint, to load and to draw where there were several
import type { FillOp, LineOp, PaintOp } from "./tile-painter";

/**
 * The groups that share tiles, run by run, in the order they are drawn. A slot is what lies at a place of the layer:
 * a group shown as tiles, or null for anything else, which ends a run as it is drawn in between
 */
export function getRuns<T>(slots: (T | null)[], canShare: (item: T) => boolean): T[][] {
  const runs: T[][] = [];
  let open: T[] | null = null;
  for (const slot of slots) {
    if (slot === null || !canShare(slot)) {
      open = null;
      if (slot !== null) runs.push([slot]);
    } else if (open) open.push(slot);
    else {
      open = [slot];
      runs.push(open);
    }
  }
  return runs;
}

/** how much fainter a group is than the one its tiles lie in, which is the least faint of a run */
export const getFade = (opacity: number, most: number): number =>
  most > 0 ? Math.round((opacity / most) * 1e4) / 1e4 : 1;

/** fills and lines can be painted fainter; a mask, icons, a shadow or what reaches the paint of others cannot */
const isFading = (op: PaintOp): op is FillOp | LineOp =>
  ("fill" in op || "stroke" in op) && !op.cut && !("under" in op && op.under);

export const canFade = (ops: PaintOp[]): boolean => ops.every(isFading);

/** the ops of a group painted as faint as the group is, next to the ones of the group its tiles lie in */
export function fade(ops: PaintOp[], by: number): PaintOp[] {
  if (by === 1) return ops;
  return ops.map(op => (isFading(op) ? { ...op, alpha: (op.alpha ?? 1) * by } : op));
}
