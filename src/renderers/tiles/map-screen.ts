// The canvas under the map: pictures of parts of it, moved and scaled with the view by the graphics gl. Nothing of
// the page is laid out or drawn again as the view moves
import { GUTTER } from "./tile-grid";
import { TILE_PIXELS } from "./tile-painter";

/** A picture and the place of it on the screen, in its pixels */
export interface Placed<Picture> {
  picture: Picture;
  x: number;
  y: number;
  size: number;
  alpha: number;
}

export interface MapScreen<Picture = unknown> {
  load: (bitmap: ImageBitmap) => Picture; // takes the bitmap over
  free: (picture: Picture) => void;
  draw: (placed: Placed<Picture>[], width: number, height: number) => void; // the size of the screen, in its pixels
  isSlow: boolean; // drawn by the processor: coarser while the view moves
}

const VERTEX = `#version 300 es
uniform vec4 place;
uniform vec2 inset;
out vec2 at;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  at = inset.x + corner * inset.y;
  gl_Position = vec4(place.xy + corner * place.zw, 0, 1);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform float alpha;
in vec2 at;
out vec4 color;
void main() {
  color = texture(picture, at) * alpha;
}`;

const SPARE = 32; // textures kept for the next pictures

/** On the graphics gl. Null where there is no way to it */
function createCardScreen(canvas: HTMLCanvasElement): MapScreen<WebGLTexture> | null {
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false, powerPreference: "high-performance" });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT]
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const [place, alpha, inset] = ["place", "alpha", "inset"].map(name => gl.getUniformLocation(program, name));
  gl.uniform2f(inset, GUTTER / TILE_PIXELS, 1 - (2 * GUTTER) / TILE_PIXELS);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // the pictures come with their colours multiplied by their alpha
  const spare: WebGLTexture[] = [];

  const createTexture = (): WebGLTexture => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, TILE_PIXELS, TILE_PIXELS);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
    ])
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    return texture;
  };

  return {
    isSlow: false,
    load(bitmap) {
      const texture = spare.pop() ?? createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      bitmap.close();
      return texture;
    },
    free(texture) {
      if (spare.length < SPARE) spare.push(texture);
      else gl.deleteTexture(texture);
    },
    draw(placed, width, height) {
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      for (const { picture, x, y, size, alpha: opacity } of placed) {
        gl.bindTexture(gl.TEXTURE_2D, picture);
        gl.uniform4f(place, (2 * x) / width - 1, 1 - (2 * y) / height, (2 * size) / width, (-2 * size) / height);
        gl.uniform1f(alpha, opacity);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
  };
}

/** The same with a plain canvas, for a browser without the way to the card */
function createPlainScreen(canvas: HTMLCanvasElement): MapScreen<ImageBitmap> | null {
  const context = canvas.getContext("2d");
  if (!context) return null;
  return {
    isSlow: true,
    load: bitmap => bitmap,
    free: bitmap => bitmap.close(),
    draw(placed, width, height) {
      context.clearRect(0, 0, width, height);
      const pixels = TILE_PIXELS - 2 * GUTTER;
      for (const { picture, x, y, size, alpha } of placed) {
        const [left, top] = [Math.round(x), Math.round(y)]; // on whole pixels: no seam shows between two
        const [right, bottom] = [Math.round(x + size), Math.round(y + size)];
        context.globalAlpha = alpha;
        context.drawImage(picture, GUTTER, GUTTER, pixels, pixels, left, top, right - left, bottom - top);
      }
    }
  };
}

/** whether there is a graphics card behind WebGL: played by the processor it is slower than a plain canvas */
function hasCard(): boolean {
  const gl = document.createElement("canvas").getContext("webgl2");
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  const name = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return gl !== null && !/swiftshader|llvmpipe|software|basic render/i.test(name);
}

export const createMapScreen = (canvas: HTMLCanvasElement): MapScreen | null =>
  ((hasCard() && createCardScreen(canvas)) || createPlainScreen(canvas)) as MapScreen | null;
