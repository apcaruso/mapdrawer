import { beforeEach, describe, expect, it, vi } from "vitest";
import { type ViewportRenderContext, ViewportRenderer } from "./viewport-renderer";

describe("reconciling what is in view", () => {
  const view = { scale: 2, x: 0, y: 0, width: 1000, height: 600 };
  let renderer: ViewportRenderer;
  let drawn: ViewportRenderContext["bounds"][];
  const runFrame = () => {
    for (const [callback] of vi.mocked(requestAnimationFrame).mock.calls.splice(0)) callback(0);
  };
  const pan = (dx: number, dy = 0) => {
    Object.assign(view, { x: view.x - dx, y: view.y - dy });
    renderer.schedule();
    runFrame();
  };

  beforeEach(() => {
    Object.assign(view, { scale: 2, x: -2000, y: -1200 }); // the map from 1000 to 1500 and from 600 to 900
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    renderer = new ViewportRenderer({
      getViewport: () => view,
      overscanPixels: 80,
      guardPixels: 40,
      leadPixels: 400,
      zoomInRatio: 1.2
    });
    drawn = [];
    renderer.register({ id: "probe", render: ({ bounds }) => drawn.push({ ...bounds }) });
    renderer.renderNow();
  });

  it("draws the view and a margin around it", () => {
    expect(drawn).toEqual([{ scale: 2, x0: 960, y0: 560, x1: 1540, y1: 940 }]);
  });

  it("leaves what is drawn alone until the view comes near its edge", () => {
    pan(30);
    expect(drawn).toHaveLength(1);

    pan(20); // 50 pixels: within 40 of the margin's 80
    expect(drawn).toHaveLength(2);
  });

  it("reaches ahead of a pan, the way it goes, and not behind it", () => {
    pan(50);
    expect(drawn[1]).toEqual({ scale: 2, x0: 985, y0: 560, x1: 1765, y1: 940 }); // 400 pixels more to the right

    pan(300);
    expect(drawn).toHaveLength(2); // the pan goes on inside the lead

    pan(150); // 500 pixels in all: within 40 of the edge
    expect(drawn[2]).toMatchObject({ x0: 1210, x1: 1990 });
  });

  it("reaches ahead along the way of a slanted pan, and back when the pan turns", () => {
    pan(-50, -30);
    expect(drawn[1]).toEqual({ scale: 2, x0: 735, y0: 425, x1: 1515, y1: 925 }); // 400 pixels left, 240 up

    pan(60, 0); // back to the right, past the margin kept behind
    expect(drawn[2]).toMatchObject({ x0: 965, y0: 545, x1: 1745, y1: 925 });
  });

  it("reaches sideways only as far as the pan drifts", () => {
    pan(50, 5);
    expect(drawn[1]).toMatchObject({ y0: 562.5, y1: 962.5 }); // 40 pixels more below
  });

  it("tells what it was drawn for, with what a pan was given ahead, to whoever draws in between", () => {
    const layer = renderer.register({ id: "late", render: ({ bounds }) => drawn.push({ ...bounds }) });
    pan(50);
    pan(100); // inside the lead: nothing is drawn again
    expect(renderer.getContext().bounds).toEqual({ scale: 2, x0: 985, y0: 560, x1: 1765, y1: 940 });

    layer.render();
    expect(drawn.at(-1)).toEqual(renderer.getContext().bounds);

    Object.assign(view, { scale: 3 }); // a zoom in flight: what was drawn is for another scale
    expect(renderer.getContext().bounds.scale).toBe(3);
    expect(renderer.getContext().bounds.x1 - renderer.getContext().bounds.x0).toBeCloseTo((1000 + 160) / 3);

    Object.assign(view, { scale: 2, x: -8000 }); // a jump away from what was drawn
    expect(renderer.getContext().bounds).toMatchObject({ x0: 3960, x1: 4540 });
  });

  it("reaches no further for a change of scale, nor when asked to draw at once", () => {
    Object.assign(view, { scale: 3, x: -3050, y: -1800 });
    renderer.schedule();
    runFrame();
    expect(drawn[1].x1 - drawn[1].x0).toBeCloseTo((1000 + 160) / 3);

    Object.assign(view, { x: view.x - 100 });
    renderer.renderNow();
    expect(drawn[2].x1 - drawn[2].x0).toBeCloseTo((1000 + 160) / 3);
  });
});
