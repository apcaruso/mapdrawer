import type { Layer } from "@/components/layers";
import { Coastline } from "@/generators/coastline-generator";
import type { Feature } from "@/generators/features-generator";
import type { FillOp } from "@/renderers/tiles/tile-painter";
import type { Shape } from "@/renderers/tiles/tile-worker";
import { type SurfaceParams, Tiles } from "@/renderers/tiles/tiles";
import { ensureEl, findEl } from "@/utils";
import type { Port } from "./tiles/waterfront";
import { getPorts } from "./waterfronts";

let drawn: { element: Element; shape: string } | null = null; // what #featurePaths holds

const getLandFeatures = (): Feature[] => pack.features.filter(feature => feature && feature.type !== "ocean");
// by first cell: an edit that splits an island renumbers the features after it, and those have not changed
const getShapeId = (feature: Feature): string => `feature:${feature.firstCell}`;

function getOutline(feature: Feature, ports: Map<number, Port[]>): Shape {
  const d = Coastline.getFeaturePath(feature);
  return Coastline.isNatural(feature) ? { d, ports: ports.get(feature.i) } : d;
}

/** the outlines of features, as the tile engine names them */
export function getFeatureShapes(features: Feature[]): [string, Shape][] {
  const ports = getPorts();
  return features.map(feature => [getShapeId(feature), getOutline(feature, ports)]);
}

/** the outlines of the land and the lakes */
export const getLandShapes = (): [string, Shape][] => getFeatureShapes(getLandFeatures());

/** what the land mask lets through, as fills: every island in turn, the lakes cut out of what is under them */
export const getLandCover = (fill: string): FillOp[] =>
  getLandFeatures().map(feature => ({ shape: getShapeId(feature), fill, cut: feature.type === "lake" }));

/** what the water mask lets through: the whole map, the islands cut out of it, the lakes filled back in */
export const getWaterCover = (fill: string): FillOp[] => [
  { fill },
  ...getLandFeatures().map(feature => ({ shape: getShapeId(feature), fill, cut: feature.type !== "lake" }))
];

/**
 * The landmass is a plain rect shown through the land mask, or tiles of the same picture. The layer also owns the
 * shared feature geometry in defs: the coastline and lakes layers reference it, so it is drawn before both of them
 */
export function drawLandmass(layer: Layer): void {
  TIME && console.time("drawLandmass");
  const isRebuilt = drawFeaturePaths();

  const group = layer.getEl();
  const cover = group.querySelector(":scope > rect");
  if (Tiles.show("landmass", "landmass", () => describeLandmass(group))) cover?.remove();
  else if (isRebuilt || !cover) drawCover(group);

  TIME && console.timeEnd("drawLandmass");
}

/** a filter works on the rect before the mask cuts it: with one the layer stays as shapes */
function describeLandmass(group: Element): SurfaceParams | null {
  if (styles.landmass.attrs.filter) return null;
  const fill = styles.landmass.attrs.fill ?? getComputedStyle(group).fill;
  return { group, shapes: getLandShapes(), ops: getLandCover(fill), masked: true, drawShapes: drawCover };
}

function drawCover(group: Element): void {
  const { width, height } = options.map.graph;
  group.innerHTML = /* html */ `<rect x="0" y="0" width="${width}" height="${height}" />`;
}

/** the feature outlines and the masks made of them, in defs. False when the features drawn only had to be reshaped */
function drawFeaturePaths(): boolean {
  const features = getLandFeatures();
  const featurePaths = ensureEl("featurePaths");
  const { width, height } = options.map.graph;
  const shape = `${width}x${height}|${features.map(({ i, type }) => `${i}${type[0]}`).join()}`;

  // the same features as drawn: only the outlines that changed are written, the rest of the tree stays
  if (drawn?.element === featurePaths && drawn.shape === shape && featurePaths.children.length === features.length) {
    features.forEach((feature, index) => {
      const path = Coastline.getFeaturePath(feature);
      const element = featurePaths.children[index];
      if (element.getAttribute("d") !== path) element.setAttribute("d", path);
    });
    return false;
  }

  const paths: string[] = [];
  const landMask: string[] = [];
  const waterMask: string[] = ['<rect x="0" y="0" width="100%" height="100%" fill="white" />'];

  for (const feature of features) {
    const isLake = feature.type === "lake";

    paths.push(
      `<path d="${Coastline.getFeaturePath(feature)}" id="feature_${feature.i}" data-f="${feature.i}"></path>`
    );
    landMask.push(
      `<use href="#feature_${feature.i}" data-f="${feature.i}" fill="${isLake ? "black" : "white"}"></use>`
    );
    waterMask.push(
      `<use href="#feature_${feature.i}" data-f="${feature.i}" fill="${isLake ? "white" : "black"}"></use>`
    );
  }

  featurePaths.innerHTML = paths.join("");
  drawn = { element: featurePaths, shape };
  ensureEl("land").innerHTML = landMask.join("");
  ensureEl("water").innerHTML = waterMask.join("");
  return true;
}

/** Rebuild one feature's shared path; every layer referencing it follows */
export function drawFeaturePath(feature: Feature): void {
  findEl(`feature_${feature.i}`)?.setAttribute("d", Coastline.getFeaturePath(feature));
  Tiles.setShape(...getFeatureShapes([feature])[0]);
}
