import { viewport } from "@/components/viewport";

interface ViewportLayerHandle {
  render: () => void;
  unregister: () => void;
}

export interface ViewportRenderContext {
  bounds: ViewportBounds;
  root: ParentNode;
}

interface ViewportLayer {
  id: string;
  render: (context: ViewportRenderContext) => void;
  isRaster?: boolean; // on screen it shows images made in this session: a file needs it drawn as elements
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ViewportBounds extends Box {
  scale: number;
}

/** Axis-aligned overlap test between a cached shape box and the rendered viewport bounds */
export function boundsIntersect(box: Box, bounds: Box): boolean {
  return box.x0 <= bounds.x1 && box.y0 <= bounds.y1 && box.x1 >= bounds.x0 && box.y1 >= bounds.y0;
}

export class Scene<T extends { id: string }> {
  private items = new Map<string, T>();
  valid = false;

  replace(items: T[]): void {
    this.items = new Map(items.map(item => [item.id, item]));
    this.valid = true;
  }

  set(item: T): void {
    this.items.set(item.id, item);
  }

  remove(id: string): void {
    this.items.delete(id);
  }

  invalidate(): void {
    this.items.clear();
    this.valid = false;
  }

  get(id: string): T | undefined {
    return this.items.get(id);
  }

  values(): IterableIterator<T> {
    return this.items.values();
  }
}

export class ViewportRenderer {
  private layers = new Map<string, ViewportLayer>();
  private frameId: number | null = null;
  private pending: ViewportRenderContext | null = null;
  private materializedBounds: ViewportBounds | null = null;
  private materializedCenter: { scale: number; x: number; y: number } | null = null;

  constructor(
    private readonly options: {
      getViewport: () => {
        scale: number;
        x: number;
        y: number;
        width: number;
        height: number;
      };
      overscanPixels: number;
      guardPixels: number;
      leadPixels: number;
      zoomInRatio: number;
    }
  ) {}

  register(layer: ViewportLayer): ViewportLayerHandle {
    this.layers.set(layer.id, layer);
    return {
      render: () => {
        if (this.layers.get(layer.id) === layer) layer.render(this.getContext());
      },
      unregister: () => {
        if (this.layers.get(layer.id) === layer) this.layers.delete(layer.id);
      }
    };
  }

  schedule(): void {
    if (!this.shouldReconcile()) return;
    const context = this.getLiveContext();
    this.lead(context.bounds);
    this.materialize(context.bounds);
    this.scheduleContext(context);
  }

  renderNow(): void {
    const context = this.getLiveContext();
    this.materialize(context.bounds);
    this.cancelScheduledRender();
    this.renderLayers(context);
  }

  private materialize(bounds: ViewportBounds): void {
    const view = this.getBounds(0);
    this.materializedBounds = bounds;
    this.materializedCenter = { scale: view.scale, x: (view.x0 + view.x1) / 2, y: (view.y0 + view.y1) / 2 };
  }

  // a pan likely goes on its way: the bounds reach ahead of it, as each reconcile has the browser draw much of the
  // map again, however little it changes
  private lead(bounds: ViewportBounds): void {
    const last = this.materializedCenter;
    if (!last || last.scale !== bounds.scale) return;
    const view = this.getBounds(0);
    const [dx, dy] = [(view.x0 + view.x1) / 2 - last.x, (view.y0 + view.y1) / 2 - last.y];
    const moved = Math.max(Math.abs(dx), Math.abs(dy));
    if (!moved) return;

    const [ahead, below] = [dx, dy].map(way => ((way / moved) * this.options.leadPixels) / bounds.scale);
    if (ahead > 0) bounds.x1 += ahead;
    else bounds.x0 += ahead;
    if (below > 0) bounds.y1 += below;
    else bounds.y0 += below;
  }

  renderTo(root: ParentNode): void {
    const bounds = { scale: 1, x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
    this.renderLayers({ root, bounds });
  }

  /** In a copy of the map as it is on screen, draw as elements the layers shown as images */
  renderRasterTo(root: ParentNode): void {
    const context = { root, bounds: this.getLiveContext().bounds };
    for (const layer of this.layers.values()) if (layer.isRaster) layer.render(context);
  }

  /** The view with its margin, and what a pan in progress was given ahead of it */
  getContext(): ViewportRenderContext {
    const context = this.getLiveContext();
    const { bounds } = context;
    const led = this.materializedBounds;
    if (led?.scale !== bounds.scale || !boundsIntersect(led, bounds)) return context;
    bounds.x0 = Math.min(bounds.x0, led.x0);
    bounds.y0 = Math.min(bounds.y0, led.y0);
    bounds.x1 = Math.max(bounds.x1, led.x1);
    bounds.y1 = Math.max(bounds.y1, led.y1);
    return context;
  }

  getVisibleBounds(): ViewportBounds {
    return this.getBounds(0);
  }

  private getBounds(paddingPixels: number): ViewportBounds {
    const { scale, x, y, width, height } = this.options.getViewport();
    const padding = paddingPixels / scale;
    return {
      scale,
      x0: -x / scale - padding,
      y0: -y / scale - padding,
      x1: (width - x) / scale + padding,
      y1: (height - y) / scale + padding
    };
  }

  private shouldReconcile(): boolean {
    if (!this.materializedBounds) return true;
    const bounds = this.getBounds(0);
    const guard = this.options.guardPixels / bounds.scale;
    return (
      bounds.scale / this.materializedBounds.scale > this.options.zoomInRatio ||
      bounds.x0 < this.materializedBounds.x0 + guard ||
      bounds.y0 < this.materializedBounds.y0 + guard ||
      bounds.x1 > this.materializedBounds.x1 - guard ||
      bounds.y1 > this.materializedBounds.y1 - guard
    );
  }

  private scheduleContext(context: ViewportRenderContext): void {
    this.pending = context;
    if (this.frameId !== null) return;
    this.frameId = requestAnimationFrame(() => {
      this.frameId = null;
      const pending = this.pending;
      this.pending = null;
      if (pending) this.renderLayers(pending);
    });
  }

  private getLiveContext(): ViewportRenderContext {
    return { root: document, bounds: this.getBounds(this.options.overscanPixels) };
  }

  private cancelScheduledRender(): void {
    if (this.frameId !== null) cancelAnimationFrame(this.frameId);
    this.frameId = null;
    this.pending = null;
  }

  private renderLayers(context: ViewportRenderContext): void {
    for (const layer of this.layers.values()) {
      layer.render(context);
    }
  }
}

const OVERSCAN_PIXELS = 80;
const GUARD_PIXELS = OVERSCAN_PIXELS / 2;
const LEAD_PIXELS = 480;
const ZOOM_IN_RATIO = 1.2;

export const ViewportLayers = new ViewportRenderer({
  getViewport: () => viewport,
  overscanPixels: OVERSCAN_PIXELS,
  guardPixels: GUARD_PIXELS,
  leadPixels: LEAD_PIXELS,
  zoomInRatio: ZOOM_IN_RATIO
});
