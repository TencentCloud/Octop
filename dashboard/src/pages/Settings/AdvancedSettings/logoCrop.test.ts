import { expect, it } from "vitest";
import { initialCrop, isStaticLogo, outputSize, placement } from "./logoCrop";

const poster = { width: 640, height: 960 };
const banner = { width: 1200, height: 200 };

it("centers the square crop, clamps panning and permits transparent padding", () => {
  const crop = initialCrop("mark", poster);
  expect(placement(poster, crop)).toMatchObject({
    left: 0,
    top: -0.25,
    width: 1,
    height: 1.5,
  });
  expect(placement(poster, { ...crop, x: 1, y: -3 })).toMatchObject({
    left: 0,
    top: -0.5,
  });
  expect(outputSize(poster, { ...crop, zoom: 2 })).toEqual({
    width: 320,
    height: 320,
  });
  const fit = { ...crop, fit: true };
  expect(placement(poster, fit).left).toBeCloseTo(1 / 6);
  expect(outputSize(poster, fit)).toEqual({ width: 960, height: 960 });
});

it("fits over-wide text inside the nearest valid ratio and fills only on request", () => {
  const crop = initialCrop("light", banner);
  expect(crop).toMatchObject({ fit: true, ratio: 5 });
  const fitted = placement(banner, crop);
  expect(fitted.width).toBeCloseTo(5);
  expect(fitted.top).toBeCloseTo(20 / 240);
  const fill = placement(banner, { ...crop, fit: false });
  expect(fill.left).toBeCloseTo(-0.5);
  expect(fill.width).toBeCloseTo(6);
});

it.each([
  [1, 4096],
  [4096, 1],
  [4096, 2048],
  [1024, 205],
  [720, 200],
  [500, 100],
  [501, 100],
])(
  "keeps the %i × %i wordmark within API bounds after rounding",
  (width, height) => {
    const source = { width, height };
    const crop = initialCrop("dark", source);
    const size = outputSize(source, crop);
    expect(size.height).toBeGreaterThan(0);
    expect(size.height).toBeLessThanOrEqual(384);
    expect(size.width).toBeLessThanOrEqual(1024);
    expect(size.width).toBeGreaterThanOrEqual(2 * size.height);
    expect(size.width).toBeLessThanOrEqual(5 * size.height);
    if (width / height >= 2 && width / height <= 5)
      expect(crop.ratio).toBe(width / height);
  },
);

it("rejects animated containers before exporting a still frame", () => {
  const png = new DataView(new ArrayBuffer(32));
  png.setUint32(0, 0x89504e47);
  png.setUint32(4, 0x0d0a1a0a);
  png.setUint32(12, 0x6163544c);
  png.setUint32(24, 0x49444154);
  expect(isStaticLogo(png)).toBe(false);
  png.setUint32(12, 0x49484452);
  expect(isStaticLogo(png)).toBe(true);
  const webp = new DataView(new ArrayBuffer(32));
  webp.setUint32(0, 0x52494646);
  webp.setUint32(8, 0x57454250);
  webp.setUint32(12, 0x56503858);
  webp.setUint8(20, 2);
  expect(isStaticLogo(webp)).toBe(false);
  webp.setUint8(20, 16);
  expect(isStaticLogo(webp)).toBe(true);
});
