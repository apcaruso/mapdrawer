// @vitest-environment jsdom
import { beforeEach, expect, test } from "vitest";
import { holdSizes, releaseSizes, writeSizes } from "./held-sizes";
import { getHold, setViewportTransform } from "./viewport";

const MAP = /* html */ `<svg><g id="viewbox"><g id="temperature" stroke-width="2" stroke-dasharray="4 1"><path></path></g><g id="zones"></g><g id="ruler"><g><path stroke-width="3"></path></g></g><g id="routes" stroke-width="1"></g></g></svg>`;
const viewbox = () => document.getElementById("viewbox")!;
const temperature = () => document.getElementById("temperature")!;
const land = (scale: number) => {
  setViewportTransform(scale, 0, 0);
  holdSizes(true);
};

beforeEach(() => {
  document.body.innerHTML = MAP;
});

test("lines are held to a size deep in the map, and let go on the way out", () => {
  land(20);
  expect(document.body.innerHTML).toBe(MAP);

  land(1000);
  expect(viewbox().hasAttribute("data-held")).toBe(true);
  expect(Number(viewbox().style.getPropertyValue("--hold"))).toBe(getHold(1000));
  expect(temperature().style.getPropertyValue("stroke-width")).toBe(String(2 * getHold(1000)));
  expect(temperature().style.getPropertyValue("stroke-dasharray")).toBe(`${4 * getHold(1000)} ${getHold(1000)}`);
  const ruler = document.querySelector<SVGElement>("#ruler path")!;
  expect(ruler.style.getPropertyValue("stroke-width")).toBe(String(3 * getHold(1000)));
  expect(document.getElementById("routes")!.hasAttribute("style")).toBe(false); // tiles are painted so

  land(5);
  expect(viewbox().hasAttribute("data-held")).toBe(false);
  expect(viewbox().style.length + temperature().style.length + ruler.style.length).toBe(0);
});

test("in flight only what the stylesheet scales follows", () => {
  land(1000);
  const width = temperature().style.getPropertyValue("stroke-width");
  setViewportTransform(1500, 0, 0);
  holdSizes(false);
  expect(Number(viewbox().style.getPropertyValue("--hold"))).toBe(getHold(1500));
  expect(Number(viewbox().style.getPropertyValue("--hold-drawn"))).toBe(getHold(1000));
  expect(temperature().style.getPropertyValue("stroke-width")).toBe(width);

  land(18);
  expect(viewbox().style.length).toBe(0);
  setViewportTransform(40, 0, 0);
  holdSizes(false);
  expect(Number(viewbox().style.getPropertyValue("--hold"))).toBe(getHold(40));
  expect(viewbox().style.getPropertyValue("--hold-drawn")).toBe("1");
  expect(temperature().style.length).toBe(0);

  setViewportTransform(15, 0, 0);
  holdSizes(false); // and back, before it lands
  expect(viewbox().style.getPropertyValue("--hold")).toBe("1");
});

test("a file has every size as the map does", () => {
  land(1000);
  const copy = document.body.cloneNode(true) as HTMLElement;
  releaseSizes(copy);
  expect(copy.innerHTML).toBe(MAP);
  expect(viewbox().hasAttribute("data-held")).toBe(true);
});

test("a picture of the screen, which no stylesheet goes with, has the sizes held written out", () => {
  land(1000);
  const copy = document.body.cloneNode(true) as HTMLElement;
  writeSizes(copy);
  const width = (id: string) => copy.querySelector(id)!.getAttribute("stroke-width");
  expect(width("#temperature")).toBe(String(2 * getHold(1000)));
  expect(width("#routes")).toBe(String(getHold(1000)));
  expect(copy.querySelector<SVGElement>("#temperature")!.style.length).toBe(0);
});
