import { range, type Selection, select } from "d3";
import { tip } from "@/components/tooltips";
import { viewport } from "@/components/viewport";
import { Controllers } from "@/controllers";
import { getKmInDistanceUnit } from "@/utils/unitUtils";
import { ensureEl, rn } from "../utils";

const FEET_IN_MILE = 5280;
const BAR_LENGTH = 100; // pixels, about, for a bar of size 1

/**
 * How long the bar is in pixels and in which unit it reads. A round number, counted in the small unit once the large
 * one is longer than the bar: feet for miles, meters for the rest
 */
export function getScaleBar(scale: number, size: number): { length: number; total: number; unit: string } {
  const { unit, scale: inMapUnit } = options.map.units.distance;
  const wanted = (BAR_LENGTH * size * inMapUnit) / scale;
  const meters = getKmInDistanceUnit() * 1000;
  const isSmall = wanted < 1 && meters > 0;
  const inUnit = !isSmall ? 1 : unit === "mi" ? FEET_IN_MILE : meters; // how many of what the bar reads in

  const step = 10 ** Math.floor(Math.log10(wanted * inUnit));
  const total = Math.round((wanted * inUnit) / step) * step;
  const length = (total * scale) / (inMapUnit * inUnit);
  return { length, total: rn(total, 6), unit: !isSmall ? unit : unit === "mi" ? "ft" : "m" };
}

// TODO: a renderer should not own controls. Move this to a proper scale-bar component once one exists
function addScaleBarControls(scaleBar: Selection<SVGGElement, unknown, null, undefined>): void {
  scaleBar.on("mousemove", () => tip("Click to open Units Editor")).on("click", () => Controllers.UnitsEditor.open());
}

export function drawScaleBar(
  parent?: SVGSVGElement,
  scaleLevel = viewport.scale,
  width = viewport.width,
  height = viewport.height
): void {
  const parentEl = parent || ensureEl<SVGSVGElement>("map");
  const scaleBar = select(parentEl).select<SVGGElement>("#scaleBar");

  // getBBox() below throws on a subtree that is not rendered, so never draw into a hidden scale bar
  const scaleBarEl = scaleBar.node();
  if (!scaleBarEl || getComputedStyle(scaleBarEl).display === "none") return;

  if (!parent) addScaleBarControls(scaleBar); // the on-map bar is clickable, an exported copy is not

  const renderedContent = scaleBar.select("#scaleBarContent");
  const isRendered = Boolean(renderedContent.size());
  TIME && !isRendered && console.time("drawScaleBar");

  const { barSize: size, label, x: posX, y: posY } = styles.scaleBar.options;

  renderedContent?.remove(); // redraw content every time, but not scaleBarBack
  const content = scaleBar.append("g").attr("id", "scaleBarContent");

  const { length, total, unit } = getScaleBar(scaleLevel, size);
  const lines = content.append("g");
  lines
    .append("line")
    .attr("x1", 0.5)
    .attr("y1", 0)
    .attr("x2", length + size - 0.5)
    .attr("y2", 0)
    .attr("stroke-width", size)
    .attr("stroke", "white");
  lines
    .append("line")
    .attr("x1", 0)
    .attr("y1", size)
    .attr("x2", length + size)
    .attr("y2", size)
    .attr("stroke-width", size)
    .attr("stroke", "#3d3d3d");
  lines
    .append("line")
    .attr("x1", 0)
    .attr("y1", 0)
    .attr("x2", length + size)
    .attr("y2", 0)
    .attr("stroke-width", rn(size * 3, 2))
    .attr("stroke-dasharray", `${size} ${rn(length / 5 - size, 2)}`)
    .attr("stroke", "#3d3d3d");

  const texts = content.append("g").attr("text-anchor", "middle").attr("font-family", "var(--serif)");
  texts
    .selectAll("text")
    .data(range(0, 6))
    .enter()
    .append("text")
    .attr("text-rendering", "optimizeSpeed")
    .attr("x", (d: number) => rn((d * length) / 5, 2))
    .attr("y", 0)
    .attr("dy", "-.6em")
    .text((d: number) => rn((d * total) / 5, 6) + (d < 5 ? "" : ` ${unit}`));

  if (label) {
    texts
      .append("text")
      .attr("text-rendering", "optimizeSpeed")
      .attr("x", (length + 1) / 2)
      .attr("dy", ".6em")
      .attr("dominant-baseline", "text-before-edge")
      .text(label);
  }

  const scaleBarBack = scaleBar.select<SVGRectElement>("#scaleBarBack");
  if (scaleBarBack.size()) {
    const bbox = (content.node() as SVGGElement).getBBox();
    const {
      top: paddingTop,
      left: paddingLeft,
      right: paddingRight,
      bottom: paddingBottom
    } = styles.scaleBar.back.options;

    scaleBar
      .select("#scaleBarBack")
      .attr("x", -paddingLeft)
      .attr("y", -paddingTop)
      .attr("width", bbox.width + paddingRight)
      .attr("height", bbox.height + paddingBottom);

    const backBbox = (scaleBarBack.node() as SVGGElement).getBBox();
    const x = rn((width * posX) / 100 - backBbox.width + 10);
    const y = rn((height * posY) / 100 - backBbox.height + 20);
    scaleBar.attr("transform", `translate(${x},${y})`);
  }

  TIME && !isRendered && console.timeEnd("drawScaleBar");
}

export function removeScaleBar() {
  select("#scaleBarContent").remove();
}
