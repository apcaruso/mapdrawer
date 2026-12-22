// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/layers", () => ({ Layers: { draw: vi.fn() } }));
vi.mock("@/renderers/tiles/tiles", () => ({ Tiles: { follow: vi.fn() } }));
vi.mock("@/renderers/viewport/viewport-renderer", () => ({
  ViewportLayers: { schedule: vi.fn(), renderNow: vi.fn() }
}));

import "@/generators/styles";
import { isMapPictured, setViewportSize, setViewportTransform, viewport } from "@/components/viewport";
import { ViewportLayers } from "@/renderers/viewport/viewport-renderer";
import { rn } from "@/utils/numberUtils";
import {
  applyZoomBehavior,
  copyMap,
  easeWheel,
  landZoom,
  markMapMoving,
  setMapZoom,
  setTranslateExtent,
  setZoomExtent,
  writePan,
  zoomTo
} from "./zoom";

beforeEach(() => {
  document.body.innerHTML = /* html */ `
    <svg id="map">
      <g id="viewbox"></g>
      <g id="labels"></g>
      <g id="emblems" style="display: none"></g>
      <g id="statesHalo"></g>
    </svg>
  `;

  const map = document.getElementById("map")!;
  Object.defineProperties(map, {
    width: { value: { baseVal: { value: 1000 } } },
    height: { value: { baseVal: { value: 600 } } }
  });

  Object.assign(globalThis, {
    customization: 0,
    options: {
      map: { labels: { resizeOnZoom: false } },
      app: { performance: { shapeRendering: "optimizeSpeed", stateHalos: false, viewportRedraw: "continuous" } }
    }
  });
  setViewportSize(1000, 600);
  setViewportTransform(1, 0, 0);

  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn(() => 1)
  );
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.mocked(ViewportLayers.schedule).mockClear();
  vi.mocked(ViewportLayers.renderNow).mockClear();
  applyZoomBehavior();
});

/** The transform of the map, on it or on the group around it */
function readTransform(): string | null {
  const viewbox = document.getElementById("viewbox")!;
  const transforms = [viewbox.parentElement!, viewbox].map(group => group.getAttribute("transform")).filter(Boolean);
  return transforms.join(" ") || null;
}

describe("writePan", () => {
  const readNumbers = (transform: string) => transform.match(/-?[\d.]+/g)!.map(Number);

  it("writes a long way as two a browser reads exactly in 24 bits", () => {
    const [x, y] = [-3482917.3125, 1204.5];
    const [farX, farY, nearX, nearY] = readNumbers(writePan({ x, y }));
    expect([farX + nearX, farY + nearY]).toEqual([x, y]);
    for (const number of [farX, nearX]) expect(Math.fround(number)).toBe(number);
    expect(Math.fround(x)).not.toBe(x); // what it would read in one
  });

  it("leaves a short way as it is", () => {
    expect(writePan({ x: -100.5, y: 30 })).toBe("translate(-100.5 30)");
  });
});

describe("programmatic zoom", () => {
  it("updates the viewport when a hotkey sets the scale", () => {
    setMapZoom(4);

    expect(viewport.scale).toBe(4);
    expect(readTransform()).toBe("translate(-1500 -900) scale(4)");
  });
});

describe("copyMap", () => {
  it("has the pan and the scale of the map in one group, as files have them", () => {
    setZoomExtent(1, 100);
    setMapZoom(100);
    const pan = document.querySelector("#map > #mapPan[data-deep]")!;
    expect(pan.getAttribute("transform")).toBe("translate(-49500 -29700)");
    expect(pan.querySelector(":scope > #viewbox")!.getAttribute("transform")).toBe("scale(100)");

    const copy = copyMap();
    expect(copy.querySelector("#mapPan")).toBeNull();
    const transform = copy.querySelector(":scope > #viewbox")!.getAttribute("transform");
    expect(transform).toBe("translate(-49500 -29700) scale(100)");
  });

  it("has the group around the map do both further up", () => {
    setMapZoom(4);
    expect(document.getElementById("mapPan")!.getAttribute("transform")).toBe("translate(-1500 -900) scale(4)");
    expect(document.getElementById("viewbox")!.hasAttribute("transform")).toBe(false);
  });

  it("copies a map never moved as it is", () => {
    expect(copyMap().outerHTML).toBe(document.getElementById("map")!.outerHTML);
  });
});

describe("zoomTo", () => {
  beforeEach(() => {
    setZoomExtent(1, 20);
    setTranslateExtent(0, 0, 1000, 600);
  });

  it("centres a point that has room on every side", () => {
    zoomTo(500, 300, 4, 0);
    expect(viewport).toMatchObject({ scale: 4, x: -1500, y: -900 });
  });

  it("stops at the map edge instead of centring a point next to it", () => {
    zoomTo(10, 10, 4, 0);
    expect(viewport).toMatchObject({ scale: 4, x: 0, y: 0 });

    zoomTo(990, 590, 4, 0);
    expect(viewport).toMatchObject({ scale: 4, x: -3000, y: -1800 });
  });

  it("clamps the requested scale to the extent", () => {
    setZoomExtent(2, 6);
    zoomTo(500, 300, 8, 0);
    expect(viewport.scale).toBe(6);
  });

  it("never leaves the map on the way between two corners", async () => {
    // the transition runs on d3's own clock, which is bound on import and out of reach of faked timers
    zoomTo(75, 50, 8, 0);
    zoomTo(925, 550, 8, 400);

    const epsilon = 1e-9; // the view-to-transform round trip leaves float noise
    for (let elapsed = 0; elapsed < 400; elapsed += 25) {
      await new Promise(resolve => setTimeout(resolve, 25));
      const { scale, x, y } = viewport;
      expect(scale).toBeGreaterThanOrEqual(1 - epsilon);
      expect(x).toBeLessThanOrEqual(epsilon);
      expect(y).toBeLessThanOrEqual(epsilon);
      expect(1000 * scale + x).toBeGreaterThanOrEqual(1000 - epsilon);
      expect(600 * scale + y).toBeGreaterThanOrEqual(600 - epsilon);
    }
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(viewport).toMatchObject({ scale: 8, x: -6900, y: -4100 });
  });
});

describe("viewport redraw during zoom", () => {
  it("redraws viewport layers per frame and again when the gesture settles", () => {
    setMapZoom(4);

    expect(ViewportLayers.schedule).toHaveBeenCalledTimes(1);
    expect(ViewportLayers.renderNow).toHaveBeenCalledTimes(1);
  });

  it("skips the per-frame redraw when set to redraw after the zoom only", () => {
    options.app.performance.viewportRedraw = "settled";
    setMapZoom(4);

    expect(ViewportLayers.schedule).not.toHaveBeenCalled();
    expect(ViewportLayers.renderNow).toHaveBeenCalledTimes(1);
  });
});

describe("smooth zoom", () => {
  let frames: Map<number, FrameRequestCallback>;
  const runFrame = () => {
    const due = [...frames.values()];
    frames.clear();
    for (const callback of due) callback(0);
  };
  const el = (id: string) => document.getElementById(id) as HTMLElement;
  const wheel = (deltaY: number) =>
    el("map").dispatchEvent(new WheelEvent("wheel", { deltaY, clientX: 500, clientY: 300, bubbles: true }));
  const endGesture = () => vi.advanceTimersByTime(200); // d3 gives a wheel gesture up after 150 ms without a step

  beforeEach(() => {
    el("map").insertAdjacentHTML("beforeend", `<g id="scaleBar"></g><g id="vignette"></g>`);
    document.documentElement.removeAttribute("data-zoom-landed");
    options.app.performance.zoom = "smooth";
    setZoomExtent(1, 20);
    setTranslateExtent(0, 0, 1000, 600);
    vi.stubGlobal("innerWidth", 1000);
    vi.stubGlobal("innerHeight", 600);

    frames = new Map();
    let ids = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.set(++ids, callback) && ids);
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); // the frames are run by hand
  });

  afterEach(() => {
    endGesture();
    runFrame();
    landZoom();
    vi.useRealTimers();
  });

  it("goes twice as far for a turn of the wheel deep in the map", () => {
    setZoomExtent(1, 1000);
    setMapZoom(10);
    wheel(-500);
    expect(viewport.scale).toBeCloseTo(20);
    endGesture();

    setMapZoom(40);
    wheel(-500);
    expect(viewport.scale).toBeCloseTo(160);
  });

  it("gives a turn of the wheel bit by bit, all of it and no more, and leaves a pinch as it comes", () => {
    const turn = (init: WheelEventInit) => {
      const [preventDefault, stopImmediatePropagation] = [vi.fn(), vi.fn()];
      const event = { isTrusted: true, clientX: 500, clientY: 300, deltaMode: 0, ...init };
      easeWheel({ ...event, preventDefault, stopImmediatePropagation } as unknown as WheelEvent);
      return stopImmediatePropagation.mock.calls.length > 0; // kept from d3
    };
    vi.spyOn(performance, "now").mockReturnValue(0);
    const runAt = (time: number) => {
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback(time);
    };
    expect(turn({ deltaY: -500 })).toBe(true);
    const scales = [viewport.scale];
    for (let time = 16; time < 800; time += 16) {
      runAt(time);
      scales.push(viewport.scale);
    }
    expect(scales[0]).toBe(1);
    expect(scales[2]).toBeGreaterThan(1.05);
    expect(scales[2]).toBeLessThan(1.6);
    expect(scales.every((scale, index) => !index || scale >= scales[index - 1])).toBe(true);
    expect(viewport.scale).toBeCloseTo(2);

    expect(turn({ deltaY: -50, ctrlKey: true })).toBe(false);
    options.app.performance.zoom = "sharp";
    expect(turn({ deltaY: -50 })).toBe(false);
    vi.mocked(performance.now).mockRestore();
  });

  it("scales the map on screen while the zoom is in flight, and draws it on landing", () => {
    wheel(-500); // twice as close, about the pointer
    runFrame();

    expect(readTransform()).toBeNull();
    expect(el("map").style.transform).toBe("translate(-500px, -300px) scale(2)");
    expect(isMapPictured()).toBe(true);
    expect(ViewportLayers.schedule).not.toHaveBeenCalled();
    expect(ViewportLayers.renderNow).not.toHaveBeenCalled();

    endGesture();
    runFrame();

    expect(readTransform()).toBe("translate(-500 -300) scale(2)");
    expect(el("map").hasAttribute("style")).toBe(false);
    expect(isMapPictured()).toBe(false);
    expect(ViewportLayers.renderNow).toHaveBeenCalledTimes(1);
  });

  it("measures the picture from the view the map was last drawn for", () => {
    setMapZoom(2);
    wheel(-500);
    runFrame();

    expect(readTransform()).toBe("translate(-500 -300) scale(2)");
    expect(el("map").style.transform).toBe("translate(-500px, -300px) scale(2)");
  });

  it("holds the scale bar still as a copy above the map, and has the page hide the original", () => {
    el("map").setAttribute("width", "1000");
    el("map").setAttribute("filter", "url(#filter-sepia)");
    el("scaleBar").innerHTML = `<g id="scaleBarContent"><text>100 mi</text></g>`;
    wheel(-500);
    runFrame();

    const held = el("mapHeld");
    expect(el("map").nextElementSibling).toBe(held);
    expect(held.getAttribute("width")).toBe("1000");
    expect(held.getAttribute("filter")).toBe("url(#filter-sepia)");
    expect(held.innerHTML).toBe(`<g><g><text>100 mi</text></g></g>`); // the scale bar alone, and no name twice
    expect(document.documentElement.hasAttribute("data-map-pictured")).toBe(true);
    expect(el("scaleBar").hasAttribute("style")).toBe(false);
    expect(el("vignette").hasAttribute("style")).toBe(false);

    wheel(-100);
    runFrame();
    expect(document.querySelectorAll("#mapHeld")).toHaveLength(1);
    expect(held.isConnected).toBe(true); // one copy for the whole flight

    endGesture();
    runFrame();

    expect(document.getElementById("mapHeld")).toBeNull();
    expect(document.documentElement.hasAttribute("data-map-pictured")).toBe(false);
  });

  it("marks the map and the group that pans it as moving, with an animation that stays still", () => {
    const cancels: ReturnType<typeof vi.fn>[] = [];
    const animate = vi.fn(function (this: Element) {
      const animation = { playState: "running", cancel: vi.fn(), pause: vi.fn() };
      animation.pause.mockImplementation(() => (animation.playState = "paused"));
      animation.cancel.mockImplementation(() => (animation.playState = "idle"));
      cancels.push(animation.cancel);
      return animation;
    });
    Element.prototype.animate = animate as unknown as typeof Element.prototype.animate;

    markMapMoving();
    expect(animate).not.toHaveBeenCalled(); // not Chromium: the trick is untried there

    const agent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36");
    markMapMoving();
    expect(animate.mock.contexts.map(target => (target as Element).id)).toEqual(["map", "mapPan"]);
    expect(animate).toHaveBeenLastCalledWith(
      { transform: ["none", "none"] },
      { duration: 1000, iterations: Infinity, composite: "add" }
    );

    wheel(-500);
    runFrame();
    expect(animate).toHaveBeenCalledTimes(2); // the marks are there already

    markMapMoving(false);
    expect(cancels.map(cancel => cancel.mock.calls.length)).toEqual([1, 1]);

    Reflect.deleteProperty(Element.prototype, "animate");
    agent.mockRestore();
  });

  it("keeps the flight going when a wheel step reaches the page after the gesture was given up", () => {
    wheel(-250);
    runFrame();
    endGesture();
    wheel(-250);
    runFrame();

    expect(isMapPictured()).toBe(true);
    expect(ViewportLayers.renderNow).not.toHaveBeenCalled();
  });

  it("lands at once when code sets the zoom before a flight has landed", () => {
    wheel(-250);
    runFrame();
    endGesture();
    setMapZoom(3);

    expect(isMapPictured()).toBe(false);
    expect(readTransform()).toBe("translate(-1000 -600) scale(3)");
    expect(ViewportLayers.renderNow).toHaveBeenCalledTimes(1);
  });

  it("draws the map when the picture is stretched too far", () => {
    wheel(-1100); // 4.6 times as close
    runFrame();

    expect(readTransform()).toContain("scale(4.59");
    expect(el("map").style.transform).toBe("");
    expect(isMapPictured()).toBe(false);
  });

  it("draws the map again once it has shrunk to half the picture", () => {
    setMapZoom(8);
    wheel(400);
    runFrame();
    expect(isMapPictured()).toBe(true);

    wheel(400);
    runFrame();
    expect(isMapPictured()).toBe(false);
    expect(readTransform()).toContain("scale(2.63");
  });

  it("draws every step when the map window does not cover the browser window: the picture would spill out", () => {
    vi.stubGlobal("innerWidth", 1200);
    setMapZoom(4);
    wheel(250);
    runFrame();

    expect(isMapPictured()).toBe(false);
    expect(readTransform()).toContain("scale(2.82");

    wheel(-250);
    runFrame();

    expect(isMapPictured()).toBe(false);
    expect(readTransform()).toContain(`scale(${viewport.scale})`);
    expect(viewport.scale).toBeCloseTo(4);
  });

  it("moves the map itself on a pan", () => {
    setMapZoom(2);
    // d3 follows a drag on the window of the event, which jsdom does not let an event be made with
    const mouse = (type: string, clientX: number, clientY: number) =>
      Object.defineProperty(new MouseEvent(type, { clientX, clientY, bubbles: true }), "view", { value: window });
    el("map").dispatchEvent(mouse("mousedown", 500, 300));
    window.dispatchEvent(mouse("mousemove", 460, 280));
    runFrame();

    expect(readTransform()).toBe("translate(-540 -320) scale(2)");
    expect(el("map").style.transform).toBe("");
    window.dispatchEvent(mouse("mouseup", 460, 280));
  });

  it("draws the map at once for a copy of it", () => {
    wheel(-500);
    runFrame();
    landZoom();

    expect(readTransform()).toBe("translate(-500 -300) scale(2)");
    expect(el("map").hasAttribute("style")).toBe(false);
  });

  it("has the browser draw the map again at its new scale: the move hint is off for two frames after a landing", () => {
    const isMarked = () => document.documentElement.hasAttribute("data-zoom-landed");
    wheel(-500);
    runFrame();
    expect(isMarked()).toBe(false); // in flight nothing is drawn

    landZoom();
    expect(isMarked()).toBe(true);
    runFrame();
    expect(isMarked()).toBe(true);
    runFrame();
    expect(isMarked()).toBe(false);
  });

  it("leaves the hint alone on a pan", () => {
    setMapZoom(2);
    runFrame();
    runFrame();
    const mouse = (type: string, clientX: number, clientY: number) =>
      Object.defineProperty(new MouseEvent(type, { clientX, clientY, bubbles: true }), "view", { value: window });
    el("map").dispatchEvent(mouse("mousedown", 500, 300));
    window.dispatchEvent(mouse("mousemove", 460, 280));
    runFrame();

    expect(document.documentElement.hasAttribute("data-zoom-landed")).toBe(false);
    window.dispatchEvent(mouse("mouseup", 460, 280));
  });

  it("draws every step when set to sharp", () => {
    options.app.performance.zoom = "sharp";
    wheel(-500);
    runFrame();

    expect(readTransform()).toBe("translate(-500 -300) scale(2)");
    expect(el("map").style.transform).toBe("");
    expect(document.documentElement.hasAttribute("data-zoom-landed")).toBe(false);
  });
});

describe("invokeActiveZooming", () => {
  beforeEach(() => {
    options.app.performance.stateHalos = true;
  });

  it("derives statesHalo stroke-width from the store width", () => {
    styles.states.statesHalo.options.width = 8;
    setViewportTransform(2, viewport.x, viewport.y);
    invokeActiveZooming();
    const halo = document.getElementById("statesHalo")!;
    expect(halo.getAttribute("stroke-width")).toBe(String(rn(8 / 2 ** 0.8, 2)));
  });
});
