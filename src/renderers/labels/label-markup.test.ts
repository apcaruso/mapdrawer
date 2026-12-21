// @vitest-environment jsdom
import { expect, test } from "vitest";
import { createLabelElements } from "./label-markup";
import type { LabelData } from "./labels";

const label = { id: "burgLabel1", type: "burg", entityId: 1, group: "town", text: "Aldor", anchor: [10, 20] };
const getOrigin = (data: object, groupStyle?: string) =>
  createLabelElements({ ...label, ...data } as LabelData, document, groupStyle).text.getAttribute("transform-origin");

test("a held name is scaled around the place it is for, wherever the style shifts its group", () => {
  expect(getOrigin({})).toBe("10 20");
  expect(getOrigin({}, "text-shadow: white 0px 0px 4px; transform: translate(0em, -0.4em);")).toBe(
    "10 calc(20px - -0.4em)"
  );
  expect(getOrigin({ fontSize: 50 }, "transform: translate(1.5em, 0em)")).toBe("calc(10px - 3em) 20");
  const pathPoints = [
    [0, 0],
    [9, 9]
  ];
  expect(getOrigin({ fontSize: 50, pathPoints }, "transform: translate(1.5em, 1em)")).toBe(
    "calc(10px - 1.5em) calc(20px - 1em)"
  );
});
