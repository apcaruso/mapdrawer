// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { createMapScreen } from "./map-screen";

const CARD_NAME = 37446;
let cardName: string | null = null; // of the graphics card, null without WebGL

const paper = { clearRect: vi.fn(), drawImage: vi.fn(), globalAlpha: 1 };
const gl = new Proxy({} as Record<string, unknown>, {
  get: (made, name: string) => {
    if (name === "getParameter") return () => cardName;
    if (name === "getExtension") return () => ({ UNMASKED_RENDERER_WEBGL: CARD_NAME, loseContext: () => {} });
    made[name] ??= /^[A-Z]/.test(name) ? name : vi.fn(() => ({}));
    return made[name];
  }
});
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) =>
  kind === "2d" ? paper : cardName && gl) as never);

afterEach(() => vi.clearAllMocks());

const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
const create = (name: string | null) => {
  cardName = name;
  return createMapScreen(document.createElement("canvas"))!;
};

test("the graphics card draws a square for each picture, and keeps the textures it is done with", () => {
  const screen = create("Some card");
  expect(screen.isSlow).toBe(false);
  const picture = screen.load(bitmap);
  expect(bitmap.close).toHaveBeenCalled(); // on the card now
  screen.draw([{ picture, x: 0, y: 0, size: 100, alpha: 0.5 }], 200, 100);
  expect(gl.uniform4f).toHaveBeenCalledWith({}, -1, 1, 1, -2);
  expect(gl.drawArrays).toHaveBeenCalledTimes(1);

  screen.free(picture);
  screen.load(bitmap);
  expect(gl.createTexture).toHaveBeenCalledTimes(1);
});

test("without a card, or with one the processor plays, a plain canvas does it, on whole pixels", () => {
  for (const name of [null, "ANGLE (Google, Vulkan (SwiftShader Device))"]) {
    const screen = create(name);
    expect(screen.isSlow).toBe(true);
    screen.draw([{ picture: screen.load(bitmap), x: 10.4, y: 0, size: 100, alpha: 1 }], 200, 100);
    expect(paper.drawImage).toHaveBeenLastCalledWith(bitmap, 1, 1, 512, 512, 10, 0, 100, 100);
  }
});
