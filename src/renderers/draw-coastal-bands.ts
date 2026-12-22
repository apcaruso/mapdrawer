import type { Styles } from "@/generators/styles-schema";
import { createEl, ensureEl } from "@/utils/nodeUtils";
import { getFeatureShapes } from "./draw-landmass";
import type { FillOp, LineOp, PaintOp } from "./tiles/tile-painter";
import type { Shape } from "./tiles/tile-worker";
import { type SurfaceParams, Tiles } from "./tiles/tiles";

type CoastalBands = Styles["ocean"]["options"]["bands"];

export function getCoastalBandReach(bands: CoastalBands): number {
  return bands.render && bands.opacity > 0 ? bandRadius(bands, bands.count) : 0;
}

function bandRadius(bands: CoastalBands, index: number): number {
  return bands.spacing * (index + 0.15 * index * (index - 1));
}

export function removeCoastalBands(): void {
  for (const rect of ensureEl("oceanBands").querySelectorAll(":scope > rect")) rect.remove();
  for (const id of ["coastal-bands-mask", "coastal-bands-lines", "coastal-bands-shade"]) {
    document.getElementById(id)?.remove();
  }
}

export const hideBands = (): void => Tiles.hide("oceanBands");

export function drawCoastalBands(): void {
  removeCoastalBands();
  const bands = styles.ocean.options.bands;
  if (!bands.render) return void hideBands();
  const group = ensureEl<SVGGElement>("oceanBands");

  const { width, height } = options.map.graph;
  const land = pack.features.filter(feature => feature?.land);
  const coasts = land.filter(feature => feature.subtype !== "lake_island");
  const maskAttrs = {
    maskUnits: "userSpaceOnUse",
    x: "0",
    y: "0",
    width: String(width),
    height: String(height)
  };
  const mask = createEl("mask", "coastal-bands-mask", maskAttrs);
  mask.innerHTML = `<rect width="${width}" height="${height}" fill="white" />${land
    .map(feature => `<use href="#feature_${feature.i}" fill="black" />`)
    .join("")}`;
  ensureEl("deftemp").append(mask);
  group.setAttribute("mask", "url(#coastal-bands-mask)");
  group.setAttribute("opacity", String(bands.opacity));
  group.setAttribute("fill", "none");
  group.setAttribute("stroke-linejoin", "round");
  group.setAttribute("stroke-linecap", "round");
  group.setAttribute("pointer-events", "none");

  const uses = coasts.map(feature => `<use href="#feature_${feature.i}" />`).join("");
  const strokes: string[] = [];
  const shades: string[] = [];
  // Draw each width across all islands before the next, so bands merge in narrow straits.
  for (let i = bands.count; i >= 1; i--) {
    const radius = bandRadius(bands, i);
    const edge = Math.min(bands.width, bands.spacing * 0.45);
    strokes.push(
      `<g stroke="white" stroke-width="${2 * radius}">${uses}</g>`,
      `<g stroke="black" stroke-width="${2 * (radius - edge)}">${uses}</g>`
    );
    const lightness = Math.round(255 * (1 - (i - 1) / bands.count));
    shades.push(`<g stroke="rgb(${lightness},${lightness},${lightness})" stroke-width="${2 * radius}">${uses}</g>`);
  }
  for (const [id, paths] of [
    ["lines", strokes],
    ["shade", shades]
  ] as const) {
    const bandMask = createEl("mask", `coastal-bands-${id}`, maskAttrs);
    bandMask.innerHTML = `<g fill="none" stroke-linejoin="round" stroke-linecap="round">${paths.join("")}</g>`;
    ensureEl("deftemp").append(bandMask);
  }
  const rect = `<rect width="${width}" height="${height}"`; // no text between the two: it would stay at each redraw
  group.insertAdjacentHTML(
    "afterbegin",
    `${rect} data-band="shade" fill="${bands.shore}" fill-opacity="${bands.shade}" mask="url(#coastal-bands-shade)" />` +
      `${rect} fill="${bands.color}" mask="url(#coastal-bands-lines)" />`
  );
  Tiles.show("oceanBands", "ocean", () => describeBands(group));
}

/** how much of the shade a band lets through: the grey its mask is drawn in, the first band white */
const getShadeAlpha = (bands: CoastalBands, band: number): number =>
  (bands.shade * Math.round(255 * (1 - (band - 1) / bands.count))) / 255;

interface Coast {
  shapes: [string, Shape][]; // the outlines of the land
  followed: string[]; // the ones the bands follow
}

function readCoast(): Coast {
  const land = pack.features.filter(feature => feature?.land);
  const shapes = getFeatureShapes(land);
  const followed = shapes.filter((_, index) => land[index].subtype !== "lake_island").map(([shape]) => shape);
  return { shapes, followed };
}

/** The lines as tiles, and the shade under them, each band as faint as it is. The rects stay in the group, unseen */
function describeBands(group: Element): SurfaceParams | null {
  const bands = styles.ocean.options.bands;
  if (!bands.render) return null;
  const { shapes, followed } = readCoast();
  const under = Array.from({ length: bands.shade > 0 ? bands.count : 0 }, (_, index) => ({
    ops: describeBand(index + 1, shapes, followed),
    opacity: getShadeAlpha(bands, index + 1)
  }));
  return { group, shapes, under, ops: describeBand(0, shapes, followed), masked: true };
}

/**
 * What the masks draw of a band of the shade, or of the lines for band 0, with the land cut out. The shade of a band
 * reaches from its line in to the line of the band before; a line is drawn wide and its inside cut out again, band
 * by band from the widest in, so that the lines of two coasts merge in a strait
 */
function describeBand(band: number, shapes: Coast["shapes"], followed: string[]): PaintOp[] {
  const bands = styles.ocean.options.bands;
  const round = { join: "round", cap: "round" } as const;
  const along = (stroke: string, width: number, cut = false): LineOp[] =>
    width > 0 ? followed.map(shape => ({ ...round, shape, stroke, width, cut })) : [];

  const ops: PaintOp[] = [];
  if (band)
    ops.push(
      ...along(bands.shore, 2 * bandRadius(bands, band)),
      ...along("#000", 2 * bandRadius(bands, band - 1), true)
    );
  else {
    const edge = Math.min(bands.width, bands.spacing * 0.45);
    for (let i = bands.count; i >= 1; i--) {
      const radius = bandRadius(bands, i);
      ops.push(...along(bands.color, 2 * radius), ...along("#000", 2 * (radius - edge), true));
    }
  }
  const clear: FillOp[] = shapes.map(([shape]) => ({ shape, fill: "#000", rule: "nonzero", cut: true }));
  return [...ops, ...clear];
}
