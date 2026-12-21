// The svg viewport: the window onto the map. Size follows the browser window, transform follows the zoom
// behavior in components/zoom.ts. Everything in screen space reads its geometry from here
export const viewport = { width: 0, height: 0, scale: 1, x: 0, y: 0 };

/** Set the svg resolution */
export function setViewportSize(width: number, height: number): void {
  viewport.width = width;
  viewport.height = height;
}

/** Set the map transform */
export function setViewportTransform(scale: number, x: number, y: number): void {
  viewport.scale = scale;
  viewport.x = x;
  viewport.y = y;
}

let isPictured = false;

/** True while a zoom in flight scales the map on screen as a picture: what would change the map waits for the landing */
export const isMapPictured = (): boolean => isPictured;

export function setMapPictured(value: boolean): void {
  isPictured = value;
}

/** Whether the map window covers the browser window: only then may the map show outside its own box */
export const isWindowCovered = (): boolean =>
  viewport.width >= window.innerWidth && viewport.height >= window.innerHeight;

export const HELD_FROM = 20; // the scale up to which all on the map grows with it
const LEAST = 0.5; // how small what is held gets, next to how large it is there

/**
 * How much smaller than the map says a thing is drawn that is no part of the land: an icon, a name, how wide a line is.
 * Up to a scale it grows with the map; past it, on the way to the cities, it shrinks a little on screen and stays so
 */
export function getHold(scale: number): number {
  const ratio = HELD_FROM / scale;
  return ratio >= 1 ? 1 : ratio * Math.max(LEAST, Math.sqrt(ratio));
}
