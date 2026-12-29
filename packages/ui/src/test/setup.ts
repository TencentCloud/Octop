import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// React 19 flushes passive effects on a macrotask (`setImmediate`). Drain the
// queue while jsdom's `window` still exists.
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setImmediate(resolve));
});

if (typeof window !== "undefined") {
  // Base UI reads `ownerWindow(el).PointerEvent`, which jsdom omits.
  if (typeof window.PointerEvent === "undefined") {
    (
      window as unknown as { PointerEvent: typeof window.MouseEvent }
    ).PointerEvent = window.MouseEvent;
    (
      globalThis as unknown as { PointerEvent: typeof window.MouseEvent }
    ).PointerEvent = window.MouseEvent;
  }
}
