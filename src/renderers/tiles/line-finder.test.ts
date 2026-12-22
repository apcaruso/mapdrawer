// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";
import { setViewportTransform } from "@/components/viewport";

const point = vi.hoisted(() => ({ at: [0, 0] as [number, number] }));
vi.mock("@/utils/nodeUtils", () => ({ getPointer: () => point.at }));
const coast = vi.hoisted(() => ({ isNatural: false }));
vi.mock("@/generators/coastline-generator", () => ({ Coastline: { isNatural: () => coast.isNatural } }));

import { findTarget } from "./line-finder";

beforeEach(() => {
  Element.prototype.checkVisibility = () => true;
  coast.isNatural = false;
  globalThis.pack = { features: [0, { i: 1 }] } as never;
  globalThis.options = { map: { graph: { width: 100, height: 100 } } } as never;
  document.body.innerHTML = /* html */ `<svg><defs><path id="feature_1" d="M50,0L50,100"></path></defs>
    <g id="viewbox" data-held="">
      <rect id="land"></rect>
      <g data-tiles-hit="stroke"><use href="#feature_1" data-f="1"></use></g>
      <g data-tiles-hit="stroke"><g class="tiles"></g><path id="route1" d="M0,0C0,50,100,50,100,100"></path></g>
      <text id="name"></text>
    </g></svg>`;
  setViewportTransform(1000, 0, 0);
});

/** what is found with the pointer on an element, at a point of the map */
const find = (id: string, at: [number, number]) => {
  point.at = at;
  let found: Element | null = null;
  const listen = (event: Event) => {
    found = findTarget(event);
  };
  const target = document.getElementById(id)!;
  target.addEventListener("click", listen, { once: true });
  target.dispatchEvent(new Event("click"));
  return found as Element | null;
};

test("deep in the map a line is found by what passes by the pointer, the topmost first", () => {
  expect(find("land", [50, 50])!.id).toBe("route1"); // the coast passes there too
  expect(find("land", [50.004, 20])!.getAttribute("data-f")).toBe("1");
  expect(find("land", [50.006, 20])!.id).toBe("land"); // six pixels away
  expect(find("land", [70, 20])!.id).toBe("land");
});

test("a coast that is jagged up close is found where it is seen", () => {
  const getFound = () =>
    Array.from({ length: 81 }, (_, i) => 49.8 + i * 0.005).filter(x => find("land", [x, 20.3])!.id !== "land");
  const [straight] = [getFound()];
  coast.isNatural = true;
  const bent = getFound();
  expect(straight.every(x => Math.abs(x - 50) < 0.006)).toBe(true);
  expect(bent.length).toBeGreaterThan(0);
  expect(bent).not.toEqual(straight);
});

test("what lies over a line stays what is found", () => {
  expect(find("name", [50, 50])!.id).toBe("name");
});

test("lines out of sight are not found, and none where the browser finds them", () => {
  Element.prototype.checkVisibility = () => false;
  expect(find("land", [50, 50])!.id).toBe("land");
  Element.prototype.checkVisibility = () => true;
  document.getElementById("viewbox")!.removeAttribute("data-held");
  expect(find("land", [50, 50])!.id).toBe("land");
});
