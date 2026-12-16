#!/usr/bin/env node

/**
 * Performance probe: boots the app in headless Chromium and reports what the user waits for.
 *
 *   node scripts/perf-probe.mjs                 start a Vite dev server, measure, stop it
 *   node scripts/perf-probe.mjs --url <url>     measure an app that is already running
 *   node scripts/perf-probe.mjs --out file.json also write the report to a file
 *   node scripts/perf-probe.mjs --gpu           rasterize on the GPU, as a desktop Chrome does: headless
 *                                               software raster exaggerates painting costs many times over
 *   node scripts/perf-probe.mjs --populated [d] instead of the small maps, measure a seeded random map of density d
 *                                               (8, about 50k cells, by default) converted for drawing: what a
 *                                               land-brush stroke costs and what moving the view costs, split by
 *                                               the kind of work the browser's main thread does for it
 *   node scripts/perf-probe.mjs --shapes        sea, land and heights as SVG shapes instead of tiles: the other
 *                                               half of a comparison
 *
 * CHROMIUM_PATH points at a browser binary when Playwright's managed one is missing or mismatched; --gpu needs a
 * full Chrome (Chrome for Testing), not the headless shell.
 * Moving the map is reported in ms per view update (gesture time / steps): frames per second mislead, since a
 * busy page shows many frames in which nothing moved.
 */

import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { createServer } from "vite";

const args = process.argv.slice(2);
const option = name => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};

const LAYERS = ["burgIcons", "labels", "routes", "states", "borders", "rivers", "ocean", "landmass", "coastline"];

let server = null;
let url = option("--url");
if (!url) {
  server = await createServer({ server: { port: 0 }, logLevel: "error" });
  await server.listen();
  url = server.resolvedUrls.local[0];
}

const executablePath = process.env.CHROMIUM_PATH || undefined;
const gpuArgs = ["--headless=new", "--use-angle=metal", "--enable-gpu-rasterization", "--ignore-gpu-blocklist", "--enable-gpu"];
const browser = await chromium.launch({ executablePath, args: args.includes("--gpu") ? gpuArgs : [] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => message.type() === "error" && errors.push(message.text()));
await page.addInitScript(() => window.addEventListener("map:generated", () => (window.__mapsGenerated = (window.__mapsGenerated || 0) + 1)));

const report = { url, date: new Date().toISOString() };

const loadStart = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.__mapsGenerated > 0, null, { timeout: 120000 });
report.firstMapMs = Date.now() - loadStart;
await page.waitForTimeout(1000);
if (args.includes("--shapes")) {
  await page.evaluate(() => {
    Options.set(o => (o.app.performance.tiles = false));
    Layers.draw("ocean", "landmass", "heightmap");
  });
}

/** generate one map through the given global, then time a full draw and the single-layer redraws */
const measureMap = (generator, layers) =>
  page.evaluate(
    async ({ generator, layers }) => {
      const count = window.__mapsGenerated;
      const start = performance.now();
      window[generator]();
      while (window.__mapsGenerated === count) await new Promise(resolve => setTimeout(resolve, 20));
      const generateMs = Math.round(performance.now() - start);

      const drawStart = performance.now();
      Layers.drawAll();
      const drawAllMs = Math.round(performance.now() - drawStart);

      const layerMs = {};
      for (const id of layers) {
        const layerStart = performance.now();
        Layers.draw(id);
        layerMs[id] = Math.round((performance.now() - layerStart) * 10) / 10;
      }

      return {
        generateMs,
        drawAllMs,
        layerMs,
        gridCells: grid.cells.i.length,
        packCells: pack.cells.i.length,
        landCells: Array.from(pack.cells.h).filter(h => h >= 20).length,
        burgs: pack.burgs.filter(burg => burg.i && !burg.removed).length,
        svgNodes: document.getElementById("map").querySelectorAll("*").length
      };
    },
    { generator, layers }
  );

if (args.includes("--populated")) {
  report.populated = await measurePopulated(Number(option("--populated")) || 8);
} else {
  report.random = await measureMap("regenerateMap", LAYERS);
  report.moving = await measureMoving();
  if (await page.evaluate(() => typeof window.newBlankMap === "function")) {
    report.blank = await measureMap("newBlankMap", LAYERS);
  }
}
report.errors = errors;

/** ms per view update and long tasks while panning at full view, zooming in, panning zoomed in and zooming out */
async function measureMoving() {
  await page.evaluate(() => {
    window.__long = [];
    new PerformanceObserver(list => list.getEntries().forEach(e => window.__long.push(e.duration))).observe({
      entryTypes: ["longtask"]
    });
  });
  const gesture = async (steps, step) => {
    await page.evaluate(() => (window.__long = []));
    const start = Date.now();
    for (let i = 0; i < steps; i++) await step(i);
    const msPerUpdate = Math.round((Date.now() - start) / steps);
    await page.waitForTimeout(300);
    return { msPerUpdate, longTasks: await page.evaluate(() => window.__long.length) };
  };
  const drag = (x, y, dx, dy) => async i => {
    if (i === 0) {
      await page.mouse.move(x, y);
      await page.mouse.down();
    }
    await page.mouse.move(x + i * dx, y + i * dy);
    if (i === 59) await page.mouse.up();
  };
  const wheel = delta => async () => {
    await page.mouse.wheel(0, delta);
    await page.waitForTimeout(16);
  };

  const result = {};
  result.pan = await gesture(60, drag(900, 450, -8, -3));
  await page.mouse.move(720, 450);
  result.zoomIn = await gesture(12, wheel(-120));
  result.panZoomed = await gesture(60, drag(700, 450, 6, 2));
  result.zoomOut = await gesture(12, wheel(120));
  return result;
}

/** from a trace: main-thread CPU per kind of work while `run` plays and until its frames are out, and how long that took */
async function traceMainThread(run) {
  const KINDS = {
    script: /^(FunctionCall|EvaluateScript|EventDispatch|FireAnimationFrame|TimerFire|RunMicrotasks|v8\.|V8\.|MinorGC|MajorGC|BlinkGC|FireIdleCallback)/,
    parseHTML: /^ParseHTML/,
    style: /^(UpdateLayoutTree|RecalculateStyles|ParseAuthorStyleSheet)/,
    layout: /^Layout/,
    prePaint: /^PrePaint/,
    paint: /^(Paint|PaintImage)$/,
    layerize: /^Layerize/,
    hitTest: /^HitTest/
  };
  const client = await page.context().newCDPSession(page);
  const events = [];
  client.on("Tracing.dataCollected", ({ value }) => events.push(...value));
  const categories = ["devtools.timeline", "disabled-by-default-devtools.timeline"];
  await client.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: categories } });
  const start = Date.now();
  await run();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const wallMs = Date.now() - start;
  const complete = new Promise(resolve => client.once("Tracing.tracingComplete", resolve));
  await client.send("Tracing.end");
  await complete;
  await client.detach();

  const mainThreads = new Set(
    events.filter(e => e.ph === "M" && e.name === "thread_name" && e.args.name === "CrRendererMain").map(e => `${e.pid}:${e.tid}`)
  );
  const slices = events
    .filter(e => e.ph === "X" && mainThreads.has(`${e.pid}:${e.tid}`))
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  // CPU time of a slice without the slices nested in it: wall time would count waiting as work
  const cpu = e => e.tdur ?? e.dur;
  const open = [];
  const nested = new Map();
  for (const slice of slices) {
    while (open.length && open.at(-1).ts + open.at(-1).dur <= slice.ts) open.pop();
    if (open.length) nested.set(open.at(-1), (nested.get(open.at(-1)) || 0) + cpu(slice));
    open.push(slice);
  }
  const ms = {};
  for (const slice of slices) {
    const kind = Object.keys(KINDS).find(name => KINDS[name].test(slice.name));
    if (kind) ms[kind] = (ms[kind] || 0) + Math.max(0, cpu(slice) - (nested.get(slice) || 0)) / 1000;
  }
  return { ms, wallMs };
}

function median(values) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}
function round(value) {
  return Math.round(value * 10) / 10;
}
/** per key, the median over the runs */
function medians(runs) {
  const keys = [...new Set(runs.flatMap(Object.keys))];
  return Object.fromEntries(keys.map(key => [key, round(median(runs.map(run => run[key] || 0)))]));
}

/** a seeded random map of the given density, converted for drawing: stroke and view costs on a full world */
async function measurePopulated(density) {
  await page.evaluate(async density => {
    const count = window.__mapsGenerated;
    localStorage.setItem("fmg-locks", JSON.stringify({ points: density })); // the size is pinned, not rolled
    options.generation.graph.density = density;
    regenerateMap({ seed: "4242" });
    while (window.__mapsGenerated === count) await new Promise(resolve => setTimeout(resolve, 50));
  }, density);
  await page.waitForTimeout(500);

  // the land brush asks to convert a generated map: the app's own way to a map that can be drawn on
  await page.keyboard.press("b");
  await page.locator(".ui-dialog-buttonset button", { hasText: "Convert" }).click();
  await page.waitForFunction(() => options.map.graph.stable && !customization, null, { timeout: 120000 });
  await page.waitForTimeout(1500);

  const result = {
    cells: await page.evaluate(() => ({
      pack: pack.cells.i.length,
      land: Array.from(pack.cells.h).filter(h => h >= 20).length,
      burgs: pack.burgs.filter(burg => burg.i && !burg.removed).length,
      states: pack.states.filter(state => state.i && !state.removed).length,
      rivers: pack.rivers.length,
      routes: pack.routes.length,
      reliefIcons: pack.relief?.length ?? 0,
      svgNodes: document.getElementById("map").querySelectorAll("*").length
    }))
  };
  result.stroke = await measureStrokes();

  await page.keyboard.press("v"); // back to the select tool: the views are measured as a reader sees them
  result.moving = {};
  for (const view of ["political", "physical"]) {
    await page.click(`#viewSwitcher [data-view="${view}"]`);
    await page.evaluate(() => resetZoom(0));
    await page.waitForTimeout(1500);
    result.moving[view] = await measureMovingTraced();
  }
  return result;
}

/** land-brush strokes from a coast into the sea: the handler, the parts of it, and the frame after it */
async function measureStrokes() {
  await page.evaluate(() => {
    window.__parts = {};
    const time = (target, key, name) => {
      const original = target[key];
      if (typeof original !== "function") return;
      target[key] = function (...args) {
        const start = performance.now();
        try {
          return original.apply(this, args);
        } finally {
          window.__parts[name] = (window.__parts[name] || 0) + performance.now() - start;
        }
      };
    };
    for (const key of ["markupGrid", "markupPack", "captureUserData", "restoreUserData"]) time(Features, key, `data:${key}`);
    time(Biomes, "defineCells", "data:biomes");
    time(Relief, "regenerateCells", "data:reliefIcons");
    time(Temperature, "generate", "data:temperature");
    time(Precipitation, "generate", "data:precipitation");
    for (const layer of Layers.all) if (layer.params.draw) time(layer.params, "draw", `draw:${layer.id}`);
    time(Layers, "draw", "draw (all layers)");

    window.__handlers = [];
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (entry.name === "mouseup") window.__handlers.push(entry.processingEnd - entry.processingStart);
      }
    }).observe({ type: "event", durationThreshold: 16 });
  });

  const spot = await page.evaluate(() => {
    const { cells } = pack;
    for (const cell of cells.i) {
      if (cells.t[cell] !== 1) continue;
      const [x, y] = cells.p[cell];
      if (x < 300 || x > 1100 || y < 250 || y > 650) continue;
      const water = cells.c[cell].find(neighbor => cells.h[neighbor] < 20);
      if (water === undefined) continue;
      const [dx, dy] = [cells.p[water][0] - x, cells.p[water][1] - y];
      const length = Math.hypot(dx, dy) || 1;
      return { x, y, ux: dx / length, uy: dy / length };
    }
    return null;
  });
  if (!spot) return { error: "no coast in the middle of the map" };

  const runs = [];
  for (let stroke = 0; stroke < 5; stroke++) {
    const x = spot.x + spot.ux * 6 - stroke * 14 * spot.uy;
    const y = spot.y + spot.uy * 6 + stroke * 14 * spot.ux;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let step = 1; step <= 12; step++) {
      await page.mouse.move(x + spot.ux * step * 5, y + spot.uy * step * 5);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__parts = {};
      window.__handlers = [];
      window.__heights = Array.from(pack.cells.h);
    });
    const { ms: mainThread, wallMs: untilPainted } = await traceMainThread(() => page.mouse.up());
    await page.waitForTimeout(300);
    const measured = await page.evaluate(() => ({
      changedCells: window.__heights.filter((height, cell) => height !== pack.cells.h[cell]).length,
      handler: Math.max(0, ...window.__handlers),
      parts: window.__parts
    }));
    runs.push({ ...measured, mainThread, untilPainted });
  }

  const counted = runs.slice(1); // the first stroke warms the caches
  return {
    changedCells: runs.map(run => run.changedCells),
    handlerMs: round(median(counted.map(run => run.handler))),
    untilPaintedMs: round(median(counted.map(run => run.untilPainted))),
    partsMs: medians(counted.map(run => run.parts)),
    mainThreadMs: medians(counted.map(run => run.mainThread)),
    mainThreadTotalMs: round(median(counted.map(run => Object.values(run.mainThread).reduce((sum, ms) => sum + ms, 0))))
  };
}

/** main-thread ms per view update, by kind of work, for the four gestures of measureMoving */
async function measureMovingTraced() {
  const perUpdate = async (steps, play) => {
    const { ms } = await traceMainThread(play);
    const each = Object.fromEntries(Object.entries(ms).map(([kind, total]) => [kind, round(total / steps)]));
    return { totalMs: round(Object.values(ms).reduce((sum, value) => sum + value, 0) / steps), ...each };
  };
  const drag = (x, y, dx, dy, steps) => async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(x + i * dx, y + i * dy);
      await page.waitForTimeout(16);
    }
    await page.mouse.up();
  };
  const wheel = (delta, steps) => async () => {
    for (let i = 0; i < steps; i++) {
      await page.mouse.wheel(0, delta);
      await page.waitForTimeout(16);
    }
  };

  const result = {};
  result.pan = await perUpdate(40, drag(900, 450, -6, -2, 40));
  await page.mouse.move(720, 450);
  result.zoomIn = await perUpdate(14, wheel(-120, 14));
  result.panZoomed = await perUpdate(40, drag(700, 450, 6, 2, 40));
  result.zoomOut = await perUpdate(14, wheel(120, 14));
  return result;
}

await browser.close();
await server?.close();

const json = JSON.stringify(report, null, 2);
console.log(json);
const out = option("--out");
if (out) writeFileSync(out, `${json}\n`);
