import { act, render as rtlRender, waitFor } from "@testing-library/react";
import type React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Drawer } from "./drawer";
import { Sheet, SheetContent, SheetTitle } from "./sheet";
import { relayoutSheetStack, resetSheetStackForTests } from "./sheet-stack";

const originalGetAnimations = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "getAnimations",
);

const render = (ui: React.ReactElement) => rtlRender(ui);

function renderSheet(
  open: boolean,
  title: string,
  width = 480,
  side: "right" | "left" = "right",
) {
  return (
    <Sheet open={open} onOpenChange={() => {}}>
      <SheetContent side={side} style={{ width, maxWidth: "100vw" }}>
        <SheetTitle>{title}</SheetTitle>
      </SheetContent>
    </Sheet>
  );
}

function popup(title: string): HTMLElement {
  const all = Array.from(
    document.querySelectorAll<HTMLElement>('[data-slot="sheet-content"]'),
  );
  const found = all.find((node) => node.textContent === title);
  if (!found) throw new Error(`popup not found: ${title}`);
  return found;
}

function stubWidth(el: HTMLElement, width: number) {
  Object.defineProperty(el, "offsetWidth", {
    configurable: true,
    value: width,
  });
}

afterEach(() => {
  resetSheetStackForTests();
  if (originalGetAnimations) {
    Object.defineProperty(
      Element.prototype,
      "getAnimations",
      originalGetAnimations,
    );
  } else {
    delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
  }
  vi.restoreAllMocks();
});

describe("stacked sheets", () => {
  it("keeps a strip of the parent visible beside a sibling sheet opened on top", () => {
    const { rerender } = rtlRender(
      <>
        {renderSheet(true, "Parent", 520)}
        {renderSheet(false, "Child", 900)}
      </>,
    );
    const parent = popup("Parent");
    stubWidth(parent, 520);
    expect(parent.style.getPropertyValue("--octop-sheet-offset")).toBe("0px");
    expect(parent).toHaveAttribute("data-sheet-depth", "0");

    act(() => {
      rerender(
        <>
          {renderSheet(true, "Parent", 520)}
          {renderSheet(true, "Child", 900)}
        </>,
      );
    });
    const child = popup("Child");
    // A 900px child on a 1024px viewport is capped to 960px so 64px of the
    // parent shows; offsetWidth already reflects the cap in a real browser.
    stubWidth(child, 960);
    relayoutSheetStack();

    // The focused top sheet is depth 0; the one it pushed out is depth 1.
    expect(child).toHaveAttribute("data-sheet-depth", "0");
    expect(parent).toHaveAttribute("data-sheet-depth", "1");
    expect(parent.style.getPropertyValue("--octop-sheet-cap")).toBe(
      "calc(100vw - 64px)",
    );
    // Parent shifts left so only the 64px strip remains on screen.
    expect(parent.style.getPropertyValue("--octop-sheet-offset")).toBe(
      `-${960 + 64 - 520}px`,
    );
  });

  it("pulls the parent back when the child closes", () => {
    const { rerender } = render(
      <>
        {renderSheet(true, "Parent", 520)}
        {renderSheet(true, "Child", 520)}
      </>,
    );
    stubWidth(popup("Parent"), 520);
    stubWidth(popup("Child"), 520);
    relayoutSheetStack();
    const parent = popup("Parent");
    expect(parent.style.getPropertyValue("--octop-sheet-offset")).toBe("-64px");

    rerender(
      <>
        {renderSheet(true, "Parent", 520)}
        {renderSheet(false, "Child", 520)}
      </>,
    );
    expect(parent.style.getPropertyValue("--octop-sheet-offset")).toBe("0px");
    expect(parent).toHaveAttribute("data-sheet-depth", "0");
  });

  it("ignores sheets on the opposite side", () => {
    render(
      <>
        {renderSheet(true, "Parent", 520, "right")}
        {renderSheet(true, "Child", 520, "left")}
      </>,
    );
    stubWidth(popup("Parent"), 520);
    stubWidth(popup("Child"), 520);
    relayoutSheetStack();
    expect(popup("Parent").style.getPropertyValue("--octop-sheet-offset")).toBe(
      "0px",
    );
    expect(popup("Child").style.getPropertyValue("--octop-sheet-offset")).toBe(
      "0px",
    );
  });

  it("chains offsets for three levels", () => {
    render(
      <>
        {renderSheet(true, "A", 400)}
        {renderSheet(true, "B", 400)}
        {renderSheet(true, "C", 400)}
      </>,
    );
    for (const title of ["A", "B", "C"]) stubWidth(popup(title), 400);
    relayoutSheetStack();
    expect(popup("A").style.getPropertyValue("--octop-sheet-offset")).toBe(
      "-128px",
    );
    expect(popup("B").style.getPropertyValue("--octop-sheet-offset")).toBe(
      "-64px",
    );
    expect(popup("C").style.getPropertyValue("--octop-sheet-offset")).toBe(
      "0px",
    );
    expect(popup("A")).toHaveAttribute("data-sheet-depth", "2");
    expect(popup("B")).toHaveAttribute("data-sheet-depth", "1");
    expect(popup("C")).toHaveAttribute("data-sheet-depth", "0");
    // Only the sheets underneath need a cap; each step adds another peek.
    expect(popup("A").style.getPropertyValue("--octop-sheet-cap")).toBe(
      "calc(100vw - 128px)",
    );
    expect(popup("B").style.getPropertyValue("--octop-sheet-cap")).toBe(
      "calc(100vw - 64px)",
    );
    expect(popup("C").style.getPropertyValue("--octop-sheet-cap")).toBe("");
  });
});

describe("Sheet and Drawer exit motion", () => {
  it("keeps controlled Sheet visible during exit animation and unmounts after completion", async () => {
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      writable: true,
      value: () => [],
    });

    const { rerender } = render(renderSheet(true, "AnimatedSheet"));
    expect(popup("AnimatedSheet")).toBeInTheDocument();

    rerender(renderSheet(false, "AnimatedSheet"));

    const backdrop = document.querySelector<HTMLElement>(
      '[data-slot="sheet-backdrop"]',
    );
    const content = popup("AnimatedSheet");
    expect(backdrop).toBeInTheDocument();
    expect(content).toBeInTheDocument();
    expect(backdrop).not.toHaveAttribute("hidden");
    expect(content).not.toHaveAttribute("hidden");
    expect(content).toHaveAttribute("data-closed");

    await waitFor(
      () => {
        expect(
          document.querySelector('[data-slot="sheet-backdrop"]'),
        ).toBeNull();
        expect(
          document.querySelector('[data-slot="sheet-content"]'),
        ).toBeNull();
      },
      { timeout: 1000 },
    );
  });

  it("keeps Drawer visible during exit animation and unmounts after completion", async () => {
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      writable: true,
      value: () => [],
    });

    const { rerender } = render(
      <Drawer open title="AnimatedDrawer" onClose={() => {}}>
        Drawer body
      </Drawer>,
    );
    expect(
      document.querySelector('[data-slot="sheet-content"]'),
    ).toBeInTheDocument();

    rerender(
      <Drawer open={false} title="AnimatedDrawer" onClose={() => {}}>
        Drawer body
      </Drawer>,
    );

    const backdrop = document.querySelector<HTMLElement>(
      '[data-slot="sheet-backdrop"]',
    );
    const content = document.querySelector<HTMLElement>(
      '[data-slot="sheet-content"]',
    );
    expect(backdrop).toBeInTheDocument();
    expect(content).toBeInTheDocument();
    expect(backdrop).not.toHaveAttribute("hidden");
    expect(content).not.toHaveAttribute("hidden");
    expect(content).toHaveAttribute("data-closed");

    await waitFor(
      () => {
        expect(
          document.querySelector('[data-slot="sheet-backdrop"]'),
        ).toBeNull();
        expect(
          document.querySelector('[data-slot="sheet-content"]'),
        ).toBeNull();
      },
      { timeout: 1000 },
    );
  });

  it("keeps keepMounted Sheet hidden synchronously without getAnimations", () => {
    const { rerender } = render(
      <Sheet open={false} onOpenChange={() => {}}>
        <SheetContent keepMounted>
          <SheetTitle>Persistent</SheetTitle>
        </SheetContent>
      </Sheet>,
    );

    const backdrop = document.querySelector<HTMLElement>(
      '[data-slot="sheet-backdrop"]',
    );
    const content = document.querySelector<HTMLElement>(
      '[data-slot="sheet-content"]',
    );
    expect(backdrop).toHaveAttribute("hidden");
    expect(content).toHaveAttribute("hidden");

    rerender(
      <Sheet open onOpenChange={() => {}}>
        <SheetContent keepMounted>
          <SheetTitle>Persistent</SheetTitle>
        </SheetContent>
      </Sheet>,
    );

    expect(backdrop).not.toHaveAttribute("hidden");
    expect(content).not.toHaveAttribute("hidden");

    rerender(
      <Sheet open={false} onOpenChange={() => {}}>
        <SheetContent keepMounted>
          <SheetTitle>Persistent</SheetTitle>
        </SheetContent>
      </Sheet>,
    );

    expect(backdrop).toHaveAttribute("hidden");
    expect(content).toHaveAttribute("hidden");
  });

  it("keeps keepMounted Sheet visible during exit animation until completion", async () => {
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      writable: true,
      value: () => [],
    });

    const { rerender } = render(
      <Sheet open onOpenChange={() => {}}>
        <SheetContent keepMounted>
          <SheetTitle>PersistentAnimated</SheetTitle>
        </SheetContent>
      </Sheet>,
    );

    const backdrop = document.querySelector<HTMLElement>(
      '[data-slot="sheet-backdrop"]',
    );
    const content = document.querySelector<HTMLElement>(
      '[data-slot="sheet-content"]',
    );
    expect(content).not.toHaveAttribute("hidden");

    rerender(
      <Sheet open={false} onOpenChange={() => {}}>
        <SheetContent keepMounted>
          <SheetTitle>PersistentAnimated</SheetTitle>
        </SheetContent>
      </Sheet>,
    );

    expect(backdrop).not.toHaveAttribute("hidden");
    expect(content).not.toHaveAttribute("hidden");
    expect(content).toHaveAttribute("data-closed");

    await waitFor(
      () => {
        expect(backdrop).toHaveAttribute("hidden");
        expect(content).toHaveAttribute("hidden");
      },
      { timeout: 1000 },
    );
  });
});
