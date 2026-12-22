// Up close the water comes to the burgs built by it. Seen from afar an icon needs land around it, so a coast and a
// river keep off a burg by more than its whole city measures: here they are led to it, all that is near them alike
import type { Box } from "./path-geometry";

/** a burg by the water */
export interface Port {
  x: number;
  y: number;
  gap: number; // map units from it to the water, at the end
  radius: number; // of its city
}

/** What is led where: an outline moves at the place told as far as told, less and less farther away from it */
export interface Pull {
  x: number;
  y: number;
  byX: number;
  byY: number;
  reach: number;
}

/** a river led to a burg: how far depends on how wide it is drawn, see getRiverPulls */
export interface RiverPull {
  x: number; // of its middle, where it passes nearest to the burg
  y: number;
  toX: number; // the way to the burg, of length 1
  toY: number;
  far: number; // how far it is from it
  gap: number; // how far its bank is to be
  drawn: number; // half its width as it is drawn from afar
  real: number; // and as it is
  reach: number;
}

export const FARTHEST = 0.8; // map units from a burg to the water that is led to it at most
const SPREAD = 1.8; // map units along the water that move with each one it is moved, at least

export const getReach = (far: number, radius: number): number => Math.max(SPREAD * far, 3 * radius);

/** how far something is moved, for something as wide as a river may be */
export function getRiverPulls(pulls: RiverPull[], getHalf: (drawn: number, real: number) => number): Pull[] {
  return pulls.map(({ x, y, toX, toY, far, gap, drawn, real, reach }) => {
    const by = Math.max(far - gap - getHalf(drawn, real), -far / 2);
    return { x, y, byX: toX * by, byY: toY * by, reach };
  });
}

export const getNear = (pulls: Pull[], { x0, y0, x1, y1 }: Box): Pull[] =>
  pulls.filter(({ x, y, reach }) => x + reach > x0 && x - reach < x1 && y + reach > y0 && y - reach < y1);

/** how far pulls move anything at most */
export const getMost = (pulls: Pull[]): number => pulls.reduce((most, { byX, byY }) => most + Math.hypot(byX, byY), 0);

/** the points of a piece of an outline where they are led, in place */
export function lead(points: number[], pulls: Pull[]): void {
  for (let i = 0; i + 1 < points.length; i += 2) {
    const [x, y] = [points[i], points[i + 1]];
    for (const pull of pulls) {
      const share = ((x - pull.x) ** 2 + (y - pull.y) ** 2) / (pull.reach * pull.reach);
      if (share >= 1) continue;
      points[i] += pull.byX * (1 - share) ** 2;
      points[i + 1] += pull.byY * (1 - share) ** 2;
    }
  }
}

/** Finds where a line passes nearest to a place, told its stretches one by one */
export class Nearest {
  far = Infinity;
  x = 0;
  y = 0;
  constructor(private readonly place: { x: number; y: number }) {}

  see(ax: number, ay: number, bx: number, by: number): boolean {
    const [dx, dy] = [bx - ax, by - ay];
    const along = ((this.place.x - ax) * dx + (this.place.y - ay) * dy) / (dx * dx + dy * dy || 1);
    const share = Math.min(Math.max(along, 0), 1);
    const [x, y] = [ax + share * dx, ay + share * dy];
    const far = Math.hypot(x - this.place.x, y - this.place.y);
    if (far >= this.far) return false;
    [this.far, this.x, this.y] = [far, x, y];
    return true;
  }
}

/** the pull that leads a coast to a burg, null when it is too far away for that or near enough */
export function getCoastPull({ x, y, gap, radius }: Port, coast: Nearest): Pull | null {
  const { far } = coast;
  if (far > FARTHEST || far <= gap) return null;
  const share = (far - gap) / far;
  return {
    x: coast.x,
    y: coast.y,
    byX: (x - coast.x) * share,
    byY: (y - coast.y) * share,
    reach: getReach(far, radius)
  };
}
