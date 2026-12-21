// @vitest-environment jsdom
import { expect, test } from "vitest";
import { syncChildren } from "./nodeUtils";

const make = (id: string): Element => Object.assign(document.createElement("i"), { id });
const ids = (parent: Element): string => Array.from(parent.children, child => child.id).join("");

test("children come, go and change place, and the ones that stay are not touched", () => {
  const parent = document.createElement("div");
  const [a, b, c, d] = ["a", "b", "c", "d"].map(make);
  syncChildren(parent, [a, b, c]);
  expect(ids(parent)).toBe("abc");

  const changes = new MutationObserver(() => {});
  changes.observe(parent, { childList: true });
  syncChildren(parent, [a, b, c]);
  expect(changes.takeRecords()).toHaveLength(0);
  syncChildren(parent, [a, d, c]);
  expect(ids(parent)).toBe("adc");
  expect(changes.takeRecords().flatMap(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes])).toEqual([
    b,
    d
  ]);

  syncChildren(parent, [c, a, b]);
  expect(ids(parent)).toBe("cab");
  syncChildren(parent, []);
  expect(parent.childElementCount).toBe(0);
});
