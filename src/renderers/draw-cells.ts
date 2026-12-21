import { holdLines } from "@/components/held-sizes";
import { Layers } from "@/components/layers";
import { getHold } from "@/components/viewport";
import { ViewportLayers, type ViewportRenderContext } from "@/renderers/viewport/viewport-renderer";
import type { Point } from "@/types/global";

const layer = ViewportLayers.register({ id: "cells", render: reconcileCells });
let isWhole = false; // all the cells are drawn: it takes no more when the view moves

export function drawCells(): void {
  isWhole = false;
  layer.render();
  holdLines();
}

/** Deep in the map the outlines of all the cells are too long for a browser to draw: only the ones in sight are */
function reconcileCells({ root, bounds }: ViewportRenderContext): void {
  const container = root.querySelector("#cells");
  if (!container || !Layers.isOn("cells")) return;
  const isHeld = getHold(bounds.scale) < 1;
  if (root === document) {
    if (isWhole && !isHeld && container.firstElementChild) return;
    isWhole = !isHeld;
  }

  const isGridMode = customization === 1; // the heightmap editor works on the grid graph
  const { i, p } = isGridMode ? { i: grid.cells.i, p: grid.points } : pack.cells;
  const getPolygon = (cellId: number) => (isGridMode ? Grid.getPolygon(cellId) : Pack.getPolygon(cellId));
  const margin = 3 * grid.spacing; // how far from its middle a cell reaches, and more
  const isNear = ([x, y]: Point) =>
    x > bounds.x0 - margin && x < bounds.x1 + margin && y > bounds.y0 - margin && y < bounds.y1 + margin;

  const cellIds = Array.from(i as ArrayLike<number>).filter(cellId => !isHeld || isNear(p[cellId]));
  const path = cellIds.map(cellId => `M${getPolygon(cellId)}`).join("");
  container.innerHTML = /* html */ `<path d="${path}" />`;
}
