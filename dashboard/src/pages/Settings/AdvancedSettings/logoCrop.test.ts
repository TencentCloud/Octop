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
  expect(outputSize(poster, { ...crop, zoom: 3 })).toEqual({
    width: 320,
    height: 320,
  });
  const fit = { ...crop, zoom: 1 };
  expect(placement(poster, fit).left).toBeCloseTo(1 / 6);
  expect(outputSize(poster, fit)).toEqual({ width: 960, height: 960 });
});

it("shows the whole wordmark centered without stretching or cropping at 100%", () => {
  const crop = initialCrop("light", banner);
  const ratio = 753 / 289;
  expect(crop).toMatchObject({ zoom: 1, ratio });
  const fitted = placement(banner, crop);
  expect(fitted.width).toBeCloseTo(ratio);
  expect(fitted.top).toBeCloseTo((1 - ratio / 6) / 2);
  const fill = placement(banner, { ...crop, zoom: 6 / ratio });
  expect(fill.left).toBeCloseTo((ratio - 6) / 2);
  expect(fill.width).toBeCloseTo(6);
});

it.each(["mark", "light", "dark"] as const)(
  "zooms %s continuously through 100% with no gaps or jumps",
  (slot) => {
    const source = slot === "mark" ? poster : banner;
    const crop = initialCrop(slot, source);
    const full = placement(source, { ...crop, zoom: 1 });
    for (const zoom of [0.1, 0.99, 1, 1.01, 2, 4]) {
      const box = placement(source, { ...crop, zoom });
      expect(box.width).toBeCloseTo(full.width * zoom);
      expect(box.height).toBeCloseTo(full.height * zoom);
      expect(box.left + box.width / 2).toBeCloseTo(crop.ratio / 2);
      expect(box.top + box.height / 2).toBeCloseTo(0.5);
      if (zoom < 1) {
        expect(box.left).toBeGreaterThan(0);
        expect(box.top).toBeGreaterThan(0);
      } else if (zoom > 1) {
        expect(Math.min(box.left, box.top)).toBeLessThan(0);
      }
    }
  },
);

it.each(["light", "dark"] as const)(
  "keeps the built-in %s wordmark canvas at every zoom and source size",
  (slot) => {
    for (const source of [
      poster,
      banner,
      { width: 753, height: 289 },
      { width: 1, height: 4096 },
      { width: 4096, height: 1 },
      { width: 600, height: 200 },
    ]) {
      const crop = initialCrop(slot, source);
      expect(crop.ratio).toBe(753 / 289);
      for (const zoom of [0.1, 1, 4]) {
        expect(outputSize(source, { ...crop, zoom })).toEqual({
          width: 753,
          height: 289,
        });
      }
    }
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
