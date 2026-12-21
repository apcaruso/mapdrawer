import { Layers } from "@/components/layers";
import { getHold } from "@/components/viewport";
import type { Burg } from "@/generators/burgs-generator";
import { Tiles } from "@/renderers/tiles/tiles";
import { ViewportLayers, type ViewportRenderContext } from "@/renderers/viewport/viewport-renderer";
import { syncChildren } from "@/utils/nodeUtils";
import { escapeHtml } from "@/utils/stringUtils";

const layer = ViewportLayers.register({ id: "burgIcons", render: reconcileBurgIcons });

export const drawBurgIcons = (): void => {
  TIME && console.time("drawBurgIcons");
  layer.render();
  TIME && console.timeEnd("drawBurgIcons");
};

type Attrs = [name: string, value: string][];

interface IconGroup {
  attrs: Attrs;
  icons: Attrs[]; // of each <use>, its id first
}

function reconcileBurgIcons({ root, bounds }: ViewportRenderContext): void {
  if (!Layers.isOn("burgIcons")) return;
  const icons = root === document && document.getElementById("icons");
  if (icons) Tiles.anchor(icons); // a layer of their own on screen, see the stylesheet

  const burgsByGroup = new Map<string, Burg[]>();
  for (const burg of pack.burgs) {
    if (!burg.i || burg.removed || !burg.group) continue;
    const group = burgsByGroup.get(burg.group);
    if (group) group.push(burg);
    else burgsByGroup.set(burg.group, [burg]);
  }

  const groups = [...options.map.burgs.groups].sort((a, b) => a.order - b.order);
  for (const type of ["burgIcons", "anchors"] as const) {
    const container = root.querySelector<SVGGElement>(`#${type}`);
    if (!container) continue;
    const groupStyles = styles.burgIcons[type].groups;
    const defaultStyle = groupStyles.town || Object.values(groupStyles)[0];
    const isAnchor = type === "anchors";

    const drawn: IconGroup[] = [];

    for (const { name } of groups) {
      const groupStyle = groupStyles[name] || defaultStyle;
      const icon = groupStyle?.options.icon || (isAnchor ? "#icon-anchor" : "#icon-circle");
      const size = groupStyle?.options.size ?? 1;
      const dx = isAnchor ? (groupStyle?.options.dx ?? 0) * size : 0;
      const dy = isAnchor ? (groupStyle?.options.dy ?? 0) * size : 0;
      const attrs: Attrs = [
        ["id", name],
        ["data-group", name]
      ];
      if (groupStyle) {
        for (const [key, value] of Object.entries(groupStyle.attrs)) {
          if (value !== null && value !== undefined) attrs.push([key, String(value)]);
        }
        attrs.push(["font-size", String(groupStyle.options.size)]);
      }
      attrs.push(["data-icon", icon]);

      // Symbols overflow their viewBox; the tallest burg artwork reaches two em above its anchor.
      const hold = getHold(bounds.scale);
      const padding = 2 * hold * (Math.abs(groupStyle?.options.size ?? 1) + (groupStyle?.attrs["stroke-width"] ?? 0));
      const { x0, y0, x1, y1 } = bounds;
      const icons: Attrs[] = [];
      for (const { i, x: burgX, y: burgY, port } of burgsByGroup.get(name) || []) {
        if (isAnchor && !port) continue;
        const x = burgX + dx;
        const y = burgY + dy;
        const [shownX, shownY] = [burgX + dx * hold, burgY + dy * hold];
        if (shownX + padding < x0 || shownX - padding > x1 || shownY + padding < y0 || shownY - padding > y1) continue;
        icons.push([
          ["id", `${isAnchor ? "anchor" : "burg"}${i}`],
          ["data-id", String(i)],
          ["href", icon],
          ["x", String(x)],
          ["y", String(y)],
          ["transform-origin", `${burgX} ${burgY}`] // see holdSizes
        ]);
      }
      drawn.push({ attrs, icons });
    }

    const isSameGroups =
      container.childElementCount === drawn.length &&
      drawn.every((group, index) => hasAttrs(container.children[index], group.attrs));
    if (isSameGroups) drawn.forEach((group, index) => void syncIcons(container.children[index], group.icons));
    else container.innerHTML = drawn.map(toMarkup).join("");
  }
}

const hasAttrs = (element: Element, attrs: Attrs): boolean =>
  element.attributes.length === attrs.length && attrs.every(([name, value]) => element.getAttribute(name) === value);

const writeAttrs = (attrs: Attrs): string => attrs.map(([name, value]) => ` ${name}="${escapeHtml(value)}"`).join("");

const toMarkup = ({ attrs, icons }: IconGroup): string =>
  `<g${writeAttrs(attrs)}>${icons.map(icon => `<use${writeAttrs(icon)}/>`).join("")}</g>`;

/** The icons of a group that stays: the ones drawn as they are now stay too */
function syncIcons(group: Element, icons: Attrs[]): void {
  const known = new Map(Array.from(group.children, child => [child.id, child]));
  const drawn = icons.map(attrs => {
    const icon = known.get(attrs[0][1]);
    if (icon && hasAttrs(icon, attrs)) return icon;
    const made = group.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "use");
    for (const [name, value] of attrs) made.setAttribute(name, value);
    return made;
  });
  syncChildren(group, drawn);
}
