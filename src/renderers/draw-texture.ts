import type { Layer } from "@/components/layers";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

export function drawTexture(layer: Layer): void {
  const element = layer.getEl();
  const { href, x, y } = styles.texture.options;
  if (!href) element.replaceChildren();
  else
    element.innerHTML = /* html */ `<image preserveAspectRatio="xMidYMid slice"
    x="${x}" y="${y}" width="${Math.max(options.map.graph.width - x, 0)}" height="${Math.max(options.map.graph.height - y, 0)}" href="${href}"></image>`;
  Tiles.show("texture", "texture", () => describeTexture(element));
}

/** the picture as the image element shows it. One of another site is left to the page: no canvas may read it */
function describeTexture(group: Element): SurfaceParams | Element | null {
  const { href, x, y } = styles.texture.options;
  if (!href) return null;
  const image = new URL(href, document.baseURI);
  if (image.origin !== location.origin && !["data:", "blob:"].includes(image.protocol)) return group;
  const { width, height } = options.map.graph;
  const box = { x0: x, y0: y, x1: Math.max(width, x), y1: Math.max(height, y) };
  return { group, shapes: [], ops: [{ image: image.href, box }] };
}
