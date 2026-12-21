// Deep in the map what has a size of its own, and not one of the land, is held to a size on screen, see getHold. Icons
// and names are scaled by the stylesheet, each around the place it is for; tiles are painted so; lines are done here
import { getHold, viewport } from "@/components/viewport";
import { findEl } from "@/utils/nodeUtils";

/** lines drawn as shapes: layers whose lines take the width of their group, and lines with their own */
const LINES = "#cells, #temperature, #journeys, #zones, #ruler :is(polyline, path)";
/** and the ones a picture of the screen has in the place of tiles */
const TILED_LINES = [
  ...["coastline", "borders", "routes", "rivers", "lakes", "ice", "regions", "provs", "relig", "cults", "biomes"],
  ...["terrs", "oceanLayers"]
].map(id => `#${id}, #${id} [stroke-width]`);

const PROPERTIES = ["stroke-width", "stroke-dasharray"];
const VARIABLES = ["--hold", "--hold-drawn"];
const STEP = 1.2; // a flight has the browser draw the names again when their size is off by this, not on every frame

type Styled = SVGElement | HTMLElement;

const shrink = (sizes: string, hold: number): string => sizes.replace(/[\d.]+/g, size => String(Number(size) * hold));

function holdLine(line: Styled, hold: number): void {
  for (const name of PROPERTIES) {
    const sizes = line.getAttribute(name);
    if (sizes && hold < 1) line.style.setProperty(name, shrink(sizes, hold));
    else line.style.removeProperty(name);
  }
}

/** Lines just drawn, or drawn for another scale */
export function holdLines(root: ParentNode = document): void {
  const hold = getHold(viewport.scale);
  for (const line of root.querySelectorAll<Styled>(LINES)) holdLine(line, hold);
}

/** Hold the sizes for the scale of the view. In flight the map is a picture: only what the stylesheet scales follows */
export function holdSizes(isDrawn: boolean): void {
  const viewbox = findEl<SVGGElement>("viewbox");
  if (!viewbox) return;
  const hold = getHold(viewport.scale);
  const wasHeld = viewbox.hasAttribute("data-held");
  const shown = Number(viewbox.style.getPropertyValue("--hold")) || 1;
  if (!isDrawn && Math.max(hold / shown, shown / hold) < STEP) return;
  if (isDrawn && (hold < 1 || wasHeld)) holdLines(viewbox);
  const isHeld = hold < 1 || (wasHeld && !isDrawn);
  if (isHeld !== wasHeld) viewbox.toggleAttribute("data-held", isHeld);
  if (!isHeld) {
    for (const name of VARIABLES) viewbox.style.removeProperty(name);
    return;
  }
  viewbox.style.setProperty("--hold", String(hold));
  if (isDrawn || !wasHeld) viewbox.style.setProperty("--hold-drawn", String(isDrawn ? hold : 1));
}

/** In a copy of the map made for a file: every size as the map has it */
export function releaseSizes(map: ParentNode): void {
  const viewbox = map.querySelector<SVGGElement>("#viewbox[data-held]");
  if (!viewbox) return;
  viewbox.removeAttribute("data-held");
  for (const name of VARIABLES) viewbox.style.removeProperty(name);
  if (!viewbox.getAttribute("style")) viewbox.removeAttribute("style");
  for (const line of viewbox.querySelectorAll<Styled>(LINES)) {
    holdLine(line, 1);
    if (!line.getAttribute("style")) line.removeAttribute("style");
  }
}

/** In a copy made for a picture of the screen, which no stylesheet goes with: the sizes held, written out */
export function writeSizes(map: ParentNode): void {
  const viewbox = map.querySelector<SVGGElement>("#viewbox[data-held]");
  if (!viewbox) return;
  const hold = getHold(viewport.scale);
  for (const line of viewbox.querySelectorAll<Styled>([LINES, ...TILED_LINES].join())) {
    holdLine(line, 1);
    for (const name of PROPERTIES) {
      const sizes = line.getAttribute(name);
      if (sizes) line.setAttribute(name, shrink(sizes, hold));
    }
  }
  for (const element of viewbox.querySelectorAll<Styled>("*")) {
    const { scale, transformBox, transformOrigin } = getComputedStyle(element);
    if (scale !== "none") Object.assign(element.style, { scale, transformBox, transformOrigin });
  }
}
