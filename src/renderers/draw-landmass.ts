import type { Layer } from "@/components/layers";
import { Coastline } from "@/generators/coastline-generator";
import type { Feature } from "@/generators/features-generator";
import { ensureEl, findEl } from "@/utils";

let drawn: { element: Element; shape: string } | null = null; // what #featurePaths holds

/**
 * The landmass is a plain rect shown through the land mask. The layer also owns the shared feature
 * geometry in defs: the coastline and lakes layers reference it, so it is drawn before both of them
 */
export function drawLandmass(layer: Layer): void {
  TIME && console.time("drawLandmass");

  const features = pack.features.filter(feature => feature && feature.type !== "ocean");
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
    TIME && console.timeEnd("drawLandmass");
    return;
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

  layer.getEl().innerHTML = /* html */ `<rect x="0" y="0" width="${width}" height="${height}" />`;

  TIME && console.timeEnd("drawLandmass");
}

/** Rebuild one feature's shared path; every layer referencing it follows */
export function drawFeaturePath(feature: Feature): void {
  findEl(`feature_${feature.i}`)?.setAttribute("d", Coastline.getFeaturePath(feature));
}
