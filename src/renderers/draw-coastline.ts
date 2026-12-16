import type { Layer } from "@/components/layers";
import type { Feature } from "@/generators/features-generator";
import { getFeatureShape } from "./draw-landmass";
import { getLineStyle } from "./tiles/line-style";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

/** the land features each group of the layer outlines */
function getOutlined(layer: Element): Map<string, Feature[]> {
  const outlined = new Map(Array.from(layer.children, group => [group.id, [] as Feature[]]));
  for (const feature of pack.features) {
    if (!feature || feature.type === "ocean" || feature.type === "lake") continue;
    (outlined.get(feature.group) ?? outlined.get("sea_island"))?.push(feature); // the group may have been removed
  }
  return outlined;
}

export function drawCoastline(layer: Layer): void {
  const outlined = getOutlined(layer.getEl());
  for (const group of layer.getEl().children) {
    const uses = outlined.get(group.id)!.map(({ i }) => `<use href="#feature_${i}" data-f="${i}"></use>`);
    for (const use of group.querySelectorAll(":scope > use")) use.remove(); // the tiles of the group stay
    group.insertAdjacentHTML("afterbegin", uses.join(""));
    Tiles.show(group.id, "coastline", () => describeOutlines(group));
  }
}

/** the outlines of a group as tiles: its shapes stay under them, unseen, for the pointer to find */
function describeOutlines(group: Element): SurfaceParams | null {
  const features = (group.parentElement && getOutlined(group.parentElement).get(group.id)) || [];
  const line = features.length ? getLineStyle(group) : null;
  if (!line) return null;
  const shapes = features.map(getFeatureShape);
  return { group, shapes, ops: shapes.map(([shape]) => ({ shape, ...line })), hit: "stroke" };
}
