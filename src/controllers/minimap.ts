import { closeDialogs, destroyDialog } from "@/components/dialog/dialog-helpers";
import { viewport } from "@/components/viewport";
import { Tiles } from "@/renderers/tiles/tiles";
import { ensureEl, minmax, rn } from "../utils";

function open(): void {
  closeDialogs("#minimap, .stable");
  renderDialog();
  updateMinimap();

  $("#minimap").dialog({
    title: "Minimap",
    resizable: false,
    width: "auto",
    position: { my: "left bottom", at: "left+10 bottom-25", of: "svg", collision: "fit" },
    open: function (this: HTMLElement) {
      $(this).parent().addClass("minimap-dialog");
    },
    close: closeMinimap
  });
  drawPicture();
}

function renderDialog(): void {
  destroyDialog("minimap");
  const html = /* html */ `<div id="minimap" class="dialog stable">
      <div id="minimapViewportWrap">
        <canvas id="minimapPicture"></canvas>
        <svg id="minimapSurface" preserveAspectRatio="xMidYMid meet" aria-label="Map minimap">
          <rect id="minimapViewport"></rect>
        </svg>
      </div>
    </div>`;
  ensureEl("dialogs").insertAdjacentHTML("beforeend", html);
  ensureEl("minimapSurface").addEventListener("click", minimapClickToPan);
  stopFollowing = Tiles.onOverview(drawPicture);

  document.getElementById("minimapStyles")?.remove();
  const style = document.createElement("style");
  style.id = "minimapStyles";
  style.textContent = /* css */ `
    .minimap-dialog .ui-dialog-content {
      padding: 0 !important;
      overflow: hidden;
    }

    #minimap {
      padding: 0 !important;
      background: transparent;
    }

    #minimapViewportWrap {
      position: relative;
      width: 20em;
      border: 0;
    }

    #minimapSurface {
      position: relative;
      display: block;
      width: 100%;
      height: auto;
      cursor: crosshair;
    }

    #minimapPicture {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
    }

    #minimapViewport {
      fill: rgba(190, 255, 137, 0.1);
      stroke: #624954;
      stroke-width: 1;
      stroke-dasharray: 4;
      vector-effect: non-scaling-stroke;
      pointer-events: none;
    }
  `;
  document.head.append(style);
}

let stopFollowing = () => {};

/** the whole map, small */
function drawPicture(): void {
  const canvas = document.getElementById("minimapPicture") as HTMLCanvasElement | null;
  if (!canvas) return;
  const { width, height } = options.map.graph;
  canvas.width = Math.round(canvas.clientWidth * (window.devicePixelRatio || 1));
  canvas.height = Math.round((canvas.width * height) / width);
  Tiles.drawOverview(canvas);
}

function closeMinimap(): void {
  stopFollowing();
  $("#minimap").dialog("destroy");
  ensureEl("minimap").remove();
  document.getElementById("minimapStyles")?.remove();
}

function minimapClickToPan(event: MouseEvent): void {
  const minimap = document.getElementById("minimapSurface") as SVGSVGElement | null;
  if (!minimap) return;

  const point = minimap.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;

  const ctm = minimap.getScreenCTM();
  if (!ctm) return;

  const svgPoint = point.matrixTransform(ctm.inverse());
  const x = minmax(svgPoint.x, 0, options.map.graph.width);
  const y = minmax(svgPoint.y, 0, options.map.graph.height);
  zoomTo(x, y, viewport.scale, 450);
}

function updateMinimap(): void {
  const minimap = document.getElementById("minimapSurface") as SVGSVGElement | null;
  const viewportRect = document.getElementById("minimapViewport") as SVGRectElement | null;
  if (!minimap || !viewportRect) return;

  minimap.setAttribute("viewBox", `0 0 ${options.map.graph.width} ${options.map.graph.height}`);

  const inverseScale = viewport.scale ? 1 / viewport.scale : 1;
  const left = Math.max(0, -viewport.x * inverseScale);
  const top = Math.max(0, -viewport.y * inverseScale);
  const width = Math.min(options.map.graph.width, left + viewport.width * inverseScale) - left;
  const height = Math.min(options.map.graph.height, top + viewport.height * inverseScale) - top;
  const least = options.map.graph.width / 60; // deep in the map the view is too small to be seen
  const [w, h] = [Math.max(width, least), Math.max(height, least)];

  viewportRect.setAttribute("x", String(rn(left - (w - width) / 2, 3)));
  viewportRect.setAttribute("y", String(rn(top - (h - height) / 2, 3)));
  viewportRect.setAttribute("width", String(rn(w, 3)));
  viewportRect.setAttribute("height", String(rn(h, 3)));
}

declare global {
  interface Window {
    updateMinimap: () => void;
  }
}
window.updateMinimap = updateMinimap;

export const Minimap = { open };
