import { describe, expect, it } from "vitest";
import { getCanvasCoords } from "./browserCanvas";

function makeCanvas(options: {
  width: number;
  height: number;
  rect: { left: number; top: number; width: number; height: number };
  objectFit?: string;
}): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = options.width;
  canvas.height = options.height;
  if (options.objectFit) {
    canvas.style.objectFit = options.objectFit;
  }
  Object.defineProperty(canvas, "getBoundingClientRect", {
    value: () => ({
      left: options.rect.left,
      top: options.rect.top,
      width: options.rect.width,
      height: options.rect.height,
      right: options.rect.left + options.rect.width,
      bottom: options.rect.top + options.rect.height,
      x: options.rect.left,
      y: options.rect.top,
      toJSON: () => ({}),
    }),
  });
  return canvas;
}

describe("getCanvasCoords", () => {
  it("returns (0, 0) for null canvas or zero dimensions", () => {
    expect(getCanvasCoords(null, { clientX: 50, clientY: 50 })).toEqual({
      x: 0,
      y: 0,
    });

    const zeroRect = makeCanvas({
      width: 1280,
      height: 800,
      rect: { left: 10, top: 20, width: 0, height: 400 },
    });
    expect(getCanvasCoords(zeroRect, { clientX: 50, clientY: 50 })).toEqual({
      x: 0,
      y: 0,
    });

    const zeroIntrinsic = makeCanvas({
      width: 0,
      height: 800,
      rect: { left: 10, top: 20, width: 640, height: 400 },
    });
    expect(
      getCanvasCoords(zeroIntrinsic, { clientX: 50, clientY: 50 }),
    ).toEqual({ x: 0, y: 0 });
  });

  it("scales linearly with default object-fit", () => {
    const canvas = makeCanvas({
      width: 1280,
      height: 800,
      rect: { left: 100, top: 50, width: 640, height: 400 },
    });
    expect(getCanvasCoords(canvas, { clientX: 100, clientY: 50 })).toEqual({
      x: 0,
      y: 0,
    });
    expect(getCanvasCoords(canvas, { clientX: 420, clientY: 250 })).toEqual({
      x: 640,
      y: 400,
    });
    expect(getCanvasCoords(canvas, { clientX: 740, clientY: 450 })).toEqual({
      x: 1280,
      y: 800,
    });
  });

  it("maps object-fit: contain with vertical letterboxing and clamps margins", () => {
    // 1280x800 inside 640x800 -> rendered content is 640x400 centered at y offset 200.
    const canvas = makeCanvas({
      width: 1280,
      height: 800,
      rect: { left: 100, top: 50, width: 640, height: 800 },
      objectFit: "contain",
    });

    // Top-left of rendered image
    expect(getCanvasCoords(canvas, { clientX: 100, clientY: 250 })).toEqual({
      x: 0,
      y: 0,
    });
    // Top-area input (50px below top edge of rendered content -> y=100 in canvas)
    expect(getCanvasCoords(canvas, { clientX: 420, clientY: 300 })).toEqual({
      x: 640,
      y: 100,
    });
    // Center
    expect(getCanvasCoords(canvas, { clientX: 420, clientY: 450 })).toEqual({
      x: 640,
      y: 400,
    });
    // Bottom-right of rendered image
    expect(getCanvasCoords(canvas, { clientX: 740, clientY: 650 })).toEqual({
      x: 1280,
      y: 800,
    });
    // Top letterbox margin clamps to y = 0
    expect(getCanvasCoords(canvas, { clientX: 420, clientY: 120 })).toEqual({
      x: 640,
      y: 0,
    });
    // Bottom letterbox margin clamps to y = 800
    expect(getCanvasCoords(canvas, { clientX: 420, clientY: 800 })).toEqual({
      x: 640,
      y: 800,
    });
  });

  it("maps object-fit: contain with horizontal letterboxing and clamps margins", () => {
    // 1280x800 inside 1200x400 -> rendered content is 640x400 centered at x offset 280.
    const canvas = makeCanvas({
      width: 1280,
      height: 800,
      rect: { left: 0, top: 0, width: 1200, height: 400 },
      objectFit: "contain",
    });

    expect(getCanvasCoords(canvas, { clientX: 280, clientY: 0 })).toEqual({
      x: 0,
      y: 0,
    });
    expect(getCanvasCoords(canvas, { clientX: 600, clientY: 200 })).toEqual({
      x: 640,
      y: 400,
    });
    expect(getCanvasCoords(canvas, { clientX: 920, clientY: 400 })).toEqual({
      x: 1280,
      y: 800,
    });
    // Left letterbox margin clamps to x = 0
    expect(getCanvasCoords(canvas, { clientX: 50, clientY: 200 })).toEqual({
      x: 0,
      y: 400,
    });
    // Right letterbox margin clamps to x = 1280
    expect(getCanvasCoords(canvas, { clientX: 1100, clientY: 200 })).toEqual({
      x: 1280,
      y: 400,
    });
  });

  it("does not upscale beyond 1:1 for object-fit: scale-down", () => {
    // 1280x800 inside 1600x1000 -> stays 1280x800 centered at offset (160, 100).
    const canvas = makeCanvas({
      width: 1280,
      height: 800,
      rect: { left: 0, top: 0, width: 1600, height: 1000 },
      objectFit: "scale-down",
    });

    expect(getCanvasCoords(canvas, { clientX: 160, clientY: 100 })).toEqual({
      x: 0,
      y: 0,
    });
    expect(getCanvasCoords(canvas, { clientX: 800, clientY: 500 })).toEqual({
      x: 640,
      y: 400,
    });
    expect(getCanvasCoords(canvas, { clientX: 1440, clientY: 900 })).toEqual({
      x: 1280,
      y: 800,
    });
  });
});
