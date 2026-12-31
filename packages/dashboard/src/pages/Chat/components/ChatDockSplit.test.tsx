import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChatDockSplit from "./ChatDockSplit";

const GROUP_WIDTH = 1200;
const SEPARATOR_WIDTH = 8;

function mockLayoutGeometry(groupWidth = GROUP_WIDTH) {
  const origOffsetWidth = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetWidth",
  );
  const origOffsetHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetHeight",
  );
  const origGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;

  const computePanelWidth = (el: HTMLElement): number => {
    if (el.id === "chat-dock-split") return groupWidth;
    if (el.id === "chat-dock-separator") return SEPARATOR_WIDTH;
    if (el.id === "chat-main" || el.id === "chat-dock") {
      const group = el.parentElement;
      if (!group) return 0;
      const hasSep = Boolean(group.querySelector("#chat-dock-separator"));
      const avail = groupWidth - (hasSep ? SEPARATOR_WIDTH : 0);
      const panels = Array.from(
        group.querySelectorAll<HTMLElement>("[data-panel]"),
      );
      const grows = panels.map((p) => {
        const g = parseFloat(p.style.flexGrow || "");
        return Number.isFinite(g) ? g : p.style.flexBasis === "0px" ? 0 : 1;
      });
      const total = grows.reduce((a, b) => a + b, 0);
      const idx = panels.indexOf(el);
      if (idx < 0 || total <= 0) return 0;
      return (avail * grows[idx]) / total;
    }
    return 0;
  };

  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get() {
      return computePanelWidth(this as HTMLElement);
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return 800;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function () {
    const width = computePanelWidth(this as HTMLElement);
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: width,
      bottom: 800,
      width,
      height: 800,
      toJSON: () => ({}),
    };
  };

  return () => {
    if (origOffsetWidth) {
      Object.defineProperty(
        HTMLElement.prototype,
        "offsetWidth",
        origOffsetWidth,
      );
    }
    if (origOffsetHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        "offsetHeight",
        origOffsetHeight,
      );
    }
    HTMLElement.prototype.getBoundingClientRect = origGetBoundingClientRect;
  };
}

function dockFlexGrow(container: HTMLElement): number {
  const dock = container.querySelector<HTMLElement>("#chat-dock");
  if (!dock) return -1;
  return parseFloat(dock.style.flexGrow || "0");
}

describe("ChatDockSplit open/close width consistency", () => {
  let restoreGeometry: (() => void) | null = null;

  beforeEach(() => {
    restoreGeometry = mockLayoutGeometry();
  });

  afterEach(() => {
    restoreGeometry?.();
    restoreGeometry = null;
  });

  it("restores the configured dockSize consistently on first open and reopen", async () => {
    const onCommitSize = vi.fn();
    const dockSize = 560;
    const expectedFlex = (dockSize / (GROUP_WIDTH - SEPARATOR_WIDTH)) * 1.001;

    const { container, rerender } = render(
      <ChatDockSplit
        active={false}
        orientation="horizontal"
        dockSize={dockSize}
        dockMounted={false}
        overflowVisible={false}
        isMobile={false}
        onCommitSize={onCommitSize}
        dock={<div>dock</div>}
      >
        <div>main</div>
      </ChatDockSplit>,
    );

    // 1. First open (mounts dock + separator)
    await act(async () => {
      rerender(
        <ChatDockSplit
          active={true}
          orientation="horizontal"
          dockSize={dockSize}
          dockMounted={true}
          overflowVisible={true}
          isMobile={false}
          onCommitSize={onCommitSize}
          dock={<div>dock</div>}
        >
          <div>main</div>
        </ChatDockSplit>,
      );
    });
    const firstOpenFlex = dockFlexGrow(container);

    // 2. Close (dock stays mounted for keep-alive)
    await act(async () => {
      rerender(
        <ChatDockSplit
          active={false}
          orientation="horizontal"
          dockSize={dockSize}
          dockMounted={true}
          overflowVisible={false}
          isMobile={false}
          onCommitSize={onCommitSize}
          dock={<div>dock</div>}
        >
          <div>main</div>
        </ChatDockSplit>,
      );
    });
    const closedFlex = dockFlexGrow(container);

    // 3. Reopen
    await act(async () => {
      rerender(
        <ChatDockSplit
          active={true}
          orientation="horizontal"
          dockSize={dockSize}
          dockMounted={true}
          overflowVisible={true}
          isMobile={false}
          onCommitSize={onCommitSize}
          dock={<div>dock</div>}
        >
          <div>main</div>
        </ChatDockSplit>,
      );
    });
    const reopenFlex = dockFlexGrow(container);

    expect(closedFlex).toBe(0);
    expect(firstOpenFlex).toBeCloseTo(expectedFlex, 3);
    expect(reopenFlex).toBeCloseTo(expectedFlex, 3);
    expect(reopenFlex).toBeCloseTo(firstOpenFlex, 4);
  });

  it("restores a custom saved dockSize across repeated close/open cycles", async () => {
    const onCommitSize = vi.fn();
    const customSize = 420;
    const expectedFlex = (customSize / (GROUP_WIDTH - SEPARATOR_WIDTH)) * 1.001;

    const { container, rerender } = render(
      <ChatDockSplit
        active={true}
        orientation="horizontal"
        dockSize={customSize}
        dockMounted={true}
        overflowVisible={true}
        isMobile={false}
        onCommitSize={onCommitSize}
        dock={<div>dock</div>}
      >
        <div>main</div>
      </ChatDockSplit>,
    );

    expect(dockFlexGrow(container)).toBeCloseTo(expectedFlex, 3);

    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        rerender(
          <ChatDockSplit
            active={false}
            orientation="horizontal"
            dockSize={customSize}
            dockMounted={true}
            overflowVisible={false}
            isMobile={false}
            onCommitSize={onCommitSize}
            dock={<div>dock</div>}
          >
            <div>main</div>
          </ChatDockSplit>,
        );
      });
      expect(dockFlexGrow(container)).toBe(0);

      await act(async () => {
        rerender(
          <ChatDockSplit
            active={true}
            orientation="horizontal"
            dockSize={customSize}
            dockMounted={true}
            overflowVisible={true}
            isMobile={false}
            onCommitSize={onCommitSize}
            dock={<div>dock</div>}
          >
            <div>main</div>
          </ChatDockSplit>,
        );
      });
      expect(dockFlexGrow(container)).toBeCloseTo(expectedFlex, 3);
    }
  });

  it("slides dock open and collapses flexGrow immediately while exiting as an overlay", async () => {
    const onCommitSize = vi.fn();
    const dockSize = 560;

    const { container, rerender } = render(
      <ChatDockSplit
        active={false}
        orientation="horizontal"
        dockSize={dockSize}
        dockMounted={true}
        overflowVisible={false}
        isMobile={false}
        onCommitSize={onCommitSize}
        dock={<div data-testid="dock-inner">dock</div>}
      >
        <div>main</div>
      </ChatDockSplit>,
    );

    const initialMotion =
      container.querySelector<HTMLElement>("[data-dock-motion]");
    expect(initialMotion?.getAttribute("data-dock-motion")).toBe("closed");

    // Open: enters opening phase with GPU slide-in class.
    await act(async () => {
      rerender(
        <ChatDockSplit
          active={true}
          orientation="horizontal"
          dockSize={dockSize}
          dockMounted={true}
          overflowVisible={true}
          isMobile={false}
          onCommitSize={onCommitSize}
          dock={<div data-testid="dock-inner">dock</div>}
        >
          <div>main</div>
        </ChatDockSplit>,
      );
    });

    const dockInner = container.querySelector('[data-testid="dock-inner"]');
    const openingMotion =
      container.querySelector<HTMLElement>("[data-dock-motion]");
    expect(openingMotion?.getAttribute("data-dock-motion")).toBe("opening");
    expect(openingMotion?.className).toContain("octop-panel-enter-right");

    fireEvent.animationEnd(openingMotion!);
    expect(openingMotion?.getAttribute("data-dock-motion")).toBe("open");
    expect(openingMotion?.className).not.toContain("octop-panel-enter-right");

    // Close: #chat-dock flexGrow drops to 0 immediately while wrapper slides out as an overlay.
    await act(async () => {
      rerender(
        <ChatDockSplit
          active={false}
          orientation="horizontal"
          dockSize={dockSize}
          dockMounted={true}
          overflowVisible={false}
          isMobile={false}
          onCommitSize={onCommitSize}
          dock={<div data-testid="dock-inner">dock</div>}
        >
          <div>main</div>
        </ChatDockSplit>,
      );
    });

    expect(dockFlexGrow(container)).toBe(0);
    const closingMotion =
      container.querySelector<HTMLElement>("[data-dock-motion]");
    expect(closingMotion).toBe(openingMotion);
    expect(container.querySelector('[data-testid="dock-inner"]')).toBe(
      dockInner,
    );
    expect(closingMotion?.getAttribute("data-dock-motion")).toBe("closing");
    expect(closingMotion?.className).toContain("octop-panel-exit-right");
    expect(closingMotion?.className).toContain("absolute");
    expect(closingMotion?.className).toContain("pointer-events-none");
    expect(closingMotion?.style.width).toBe("min(560px, 70%)");

    fireEvent.animationEnd(closingMotion!);
    expect(closingMotion?.getAttribute("data-dock-motion")).toBe("closed");
    expect(closingMotion?.className).not.toContain("octop-panel-exit-right");
    expect(closingMotion?.className).not.toContain("absolute");
  });

  it("overlays the full split group when maximized without clipping", () => {
    const { container } = render(
      <ChatDockSplit
        active={true}
        orientation="horizontal"
        dockSize={480}
        dockMounted={true}
        overflowVisible={true}
        projectFramed={true}
        maximized={true}
        isMobile={false}
        onCommitSize={vi.fn()}
        dock={<div data-testid="dock-inner">dock</div>}
      >
        <div data-testid="main-inner">main</div>
      </ChatDockSplit>,
    );

    const motionEl = container.querySelector<HTMLElement>("[data-dock-motion]");
    expect(motionEl).not.toBeNull();
    expect(motionEl?.className).toContain("absolute");
    expect(motionEl?.className).toContain("inset-0");
    expect(motionEl?.className).toContain("z-30");
    expect(motionEl?.className).toContain("bg-sidebar");
    // The inner wrapper inside ResizablePanel must allow overflow so absolute inset-0 escapes the track.
    expect(motionEl?.parentElement?.style.overflow).toBe("visible");

    const mainInnerWrapper = container.querySelector<HTMLElement>(
      '[data-testid="main-inner"]',
    )?.parentElement;
    expect(mainInnerWrapper?.className).toContain("opacity-0");
    expect(mainInnerWrapper?.className).toContain("pointer-events-none");
  });
});
