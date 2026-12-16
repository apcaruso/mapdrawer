// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hideLoading, showLoading } from "./loading";

const screen = () => document.getElementById("loading") as HTMLElement;
let time = 0;

/** d3 reads the time on its own frames: the clock jumps, in steps short enough not to pass for a sleeping tab */
async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 800) {
    time += Math.min(left, 800);
    await new Promise(resolve => setTimeout(resolve, 60));
  }
}

beforeEach(() => {
  time = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => time);
  document.body.innerHTML = ["loading", "optionsContainer", "toolPalette", "toolOptions", "tooltip"]
    .map(id => `<div id="${id}"></div>`)
    .join("");
});

afterEach(() => vi.restoreAllMocks());

it("takes the loading screen off the page once it has faded: unseen, it would still be animated", async () => {
  hideLoading();
  await pass(2000);
  expect(screen().style.display).toBe("");

  await pass(1500);
  expect(screen().style.opacity).toBe("0");
  expect(screen().style.display).toBe("none");

  showLoading();
  expect(screen().style.display).toBe("");
  await pass(500);
  expect(screen().style.opacity).toBe("1");
});

it("keeps on the page a loading screen that is shown again while it fades out", async () => {
  hideLoading();
  await pass(1000);
  showLoading();
  await pass(4000);

  expect(screen().style.display).toBe("");
  expect(screen().style.opacity).toBe("1");
});
