import type { ReliefIcon } from "@/generators/relief-generator";

export interface ReliefTile {
  icons: ReliefIcon[]; // in paint order
  x: number;
  y: number;
  width: number;
  height: number; // the box holds every icon whole, on whole map units
}

const BAND_HEIGHT = 40; // map units
const TILE_WIDTH = 160;

const bottom = (icon: ReliefIcon) => icon.y + icon.s;

/**
 * Split the icons into tiles that, painted one after another, look exactly like the icons painted in their own order,
 * so an edit rebuilds the tiles it touches and not the whole relief. Icons come sorted by bottom edge: a band of them
 * is painted before the next, and a band is cut where no icon crosses, so its tiles never overlap. A stretch put out
 * of that order by hand starts over with tiles of its own
 */
export function getReliefTiles(icons: readonly ReliefIcon[]): ReliefTile[] {
  const tiles: ReliefTile[] = [];
  let band: ReliefIcon[] = [];
  const flush = () => {
    if (band.length) tiles.push(...cutBand(band));
    band = [];
  };

  for (const icon of icons) {
    const last = band.at(-1);
    if (last && (bottom(icon) < bottom(last) || bandOf(icon) !== bandOf(last))) flush();
    band.push(icon);
  }
  flush();
  return tiles;
}

const bandOf = (icon: ReliefIcon) => Math.floor(bottom(icon) / BAND_HEIGHT);

/** cut at the first place no icon crosses after each TILE_WIDTH line: a cut depends on the icons near it alone */
function cutBand(icons: ReliefIcon[]): ReliefTile[] {
  const byLeft = icons.map((_, index) => index).sort((a, b) => icons[a].x - icons[b].x);
  const groups: number[][] = [];
  let reach = -Infinity; // right edge of the icons so far
  let line = Infinity;

  for (const index of byLeft) {
    const { x, s } = icons[index];
    if (!groups.length || (x >= reach && x >= line)) {
      groups.push([]);
      line = (Math.floor(x / TILE_WIDTH) + 1) * TILE_WIDTH;
    }
    groups.at(-1)!.push(index);
    reach = Math.max(reach, x + s);
  }

  return groups.map(group => toTile(group.sort((a, b) => a - b).map(index => icons[index])));
}

function toTile(icons: ReliefIcon[]): ReliefTile {
  let [x, y, right, low] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const icon of icons) {
    x = Math.min(x, icon.x);
    y = Math.min(y, icon.y);
    right = Math.max(right, icon.x + icon.s);
    low = Math.max(low, bottom(icon));
  }
  // whole units: an image of fractional size is stretched to its box
  [x, y] = [Math.floor(x), Math.floor(y)];
  return { icons, x, y, width: Math.ceil(right) - x, height: Math.ceil(low) - y };
}
