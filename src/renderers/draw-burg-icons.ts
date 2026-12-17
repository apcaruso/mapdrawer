import { Layers } from "@/components/layers";
import type { Burg } from "@/generators/burgs-generator";
import { Tiles } from "@/renderers/tiles/tiles";
import { ViewportLayers, type ViewportRenderContext } from "@/renderers/viewport/viewport-renderer";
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
      const padding = 2 * (Math.abs(groupStyle?.options.size ?? 1) + (groupStyle?.attrs["stroke-width"] ?? 0));
      const { x0, y0, x1, y1 } = bounds;
      const icons: Attrs[] = [];
      for (const { i, x: burgX, y: burgY, port } of burgsByGroup.get(name) || []) {
        if (isAnchor && !port) continue;
        const x = burgX + dx;
        const y = burgY + dy;
        if (x + padding < x0 || x - padding > x1 || y + padding < y0 || y - padding > y1) continue;
        icons.push([
          ["id", `${isAnchor ? "anchor" : "burg"}${i}`],
          ["data-id", String(i)],
          ["href", icon],
          ["x", String(x)],
          ["y", String(y)]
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

/** The icons of a group that stays: only the ones that come or go are touched, as each change is painted again */
function syncIcons(group: Element, icons: Attrs[]): void {
  const wanted = new Map(icons.map(attrs => [attrs[0][1], attrs]));
  const kept = new Map<string, Element>();
  for (const child of Array.from(group.children)) {
    const attrs = wanted.get(child.id);
    if (attrs && !kept.has(child.id) && hasAttrs(child, attrs)) kept.set(child.id, child);
    else child.remove();
  }

  let next = group.firstElementChild;
  for (const attrs of icons) {
    let icon = kept.get(attrs[0][1]);
    if (icon && icon === next) {
      next = next.nextElementSibling;
      continue;
    }
    if (!icon) {
      icon = group.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "use");
      for (const [name, value] of attrs) icon.setAttribute(name, value);
    }
    group.insertBefore(icon, next);
  }
}
