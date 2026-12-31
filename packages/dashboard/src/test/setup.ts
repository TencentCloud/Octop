/**
 * Vitest jsdom setup.
 *
 * UI components rely on a few browser APIs jsdom doesn't ship:
 *   - ``window.matchMedia`` (used by Grid responsive breakpoints)
 *   - ``ResizeObserver`` (used by Card/Drawer/Modal portals)
 *   - ``IntersectionObserver`` (used by virtual lists)
 *
 * Recharts also wants ``ResizeObserver`` for the ``ResponsiveContainer``;
 * it'll log a console error otherwise even though our snapshot tests
 * don't actually render the chart at a real size.
 */

import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { queryClient } from "../query/queryClient";

// pdfjs-dist (via react-pdf) runs ``new DOMMatrix()`` when its module loads,
// and jsdom has no DOMMatrix. Tests never render a PDF page (jsdom has no
// canvas either), so an empty stand-in is enough to let modules that import
// the PDF preview load.
if (typeof globalThis.DOMMatrix === "undefined") {
  globalThis.DOMMatrix =
    class DOMMatrix {} as unknown as typeof globalThis.DOMMatrix;
}

// Auto-mock react-i18next so components' ``t(key, fallback)`` calls
// resolve synchronously to ``fallback`` without needing the real
// i18n module (which would async-fetch tool labels and add 1-2s of
// console noise per test file).
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();

  type TOptions = Record<string, unknown> & { defaultValue?: string };

  // Interpolate ``{{name}}`` placeholders like real i18next so tests can
  // assert user-visible copy such as "已捕获 42 条对话记忆".
  const interpolate = (template: string, options?: TOptions): string => {
    if (!options) return template;
    return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
      name in options ? String(options[name]) : match,
    );
  };

  // The returned object and `t` are module-level constants on purpose: real
  // i18next keeps them stable, and a fresh `t` per render makes every
  // `useEffect(..., [t])` re-run forever (loading states then never settle).
  const t = (
    key: string,
    fallback?: string | TOptions,
    options?: TOptions,
  ): string => {
    if (typeof fallback === "string") return interpolate(fallback, options);
    if (fallback && typeof fallback === "object") {
      const template = fallback.defaultValue ?? key;
      return interpolate(template, fallback);
    }
    return key;
  };

  const translation = {
    t,
    i18n: {
      language: "zh",
      changeLanguage: () => Promise.resolve(),
      exists: () => false,
    },
    ready: true,
  };

  return {
    ...actual,
    useTranslation: () => translation,
    Trans: ({ children }: { children?: React.ReactNode }) => children,
  };
});

const noop = () => {};

function createDefaultMatchMediaResult(query: string): MediaQueryList {
  return {
    matches: false,
    media: query,
    onchange: null,
    addListener: noop,
    removeListener: noop,
    addEventListener: noop,
    removeEventListener: noop,
    dispatchEvent: () => false,
  };
}

let matchMediaMock:
  | ReturnType<typeof vi.fn<(query: string) => MediaQueryList>>
  | undefined;

beforeEach(() => {
  matchMediaMock?.mockImplementation(createDefaultMatchMediaResult);
});

// React 19 flushes passive effects on a macrotask (`setImmediate`). If that
// task runs after Vitest has torn the jsdom environment down, it reads
// `window.event` and throws. Drain the queue while `window` still exists.
afterEach(async () => {
  matchMediaMock?.mockImplementation(createDefaultMatchMediaResult);
  cleanup();
  queryClient.clear();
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

  // matchMedia
  if (!window.matchMedia) {
    matchMediaMock = vi.fn(createDefaultMatchMediaResult);
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: matchMediaMock,
    });
  }

  // ResizeObserver
  class _ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  if (!window.ResizeObserver) {
    (
      window as unknown as { ResizeObserver: typeof _ResizeObserver }
    ).ResizeObserver = _ResizeObserver;
  }

  // IntersectionObserver
  class _IntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
    root = null;
    rootMargin = "";
    thresholds = [];
  }
  if (!window.IntersectionObserver) {
    (
      window as unknown as {
        IntersectionObserver: typeof _IntersectionObserver;
      }
    ).IntersectionObserver = _IntersectionObserver;
  }

  // jsdom doesn't implement ``getComputedStyle().transition`` properly,
  // so motion-driven components can throw — silence that one noisy console
  // warning without hiding real errors.
  const _origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const first = args[0];
    if (
      typeof first === "string" &&
      (first.includes(
        "Not implemented: HTMLFormElement.prototype.requestSubmit",
      ) ||
        first.includes("React does not recognize the"))
    ) {
      return;
    }
    _origError(...args);
  };
}
