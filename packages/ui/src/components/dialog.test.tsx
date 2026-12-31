import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./alert-dialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "./dialog";
import { Modal } from "./modal";

const originalGetAnimations = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "getAnimations",
);

afterEach(() => {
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

describe("Dialog and AlertDialog motion", () => {
  it("renders and unmounts controlled Dialog backdrop and content", () => {
    const { rerender } = render(
      <Dialog open={false} onOpenChange={() => {}}>
        <DialogContent>
          <DialogTitle>Controlled</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    expect(document.querySelector('[data-slot="dialog-backdrop"]')).toBeNull();
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();

    rerender(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent>
          <DialogTitle>Controlled</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    expect(
      document.querySelector('[data-slot="dialog-backdrop"]'),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="dialog-content"]'),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Controlled");

    rerender(
      <Dialog open={false} onOpenChange={() => {}}>
        <DialogContent>
          <DialogTitle>Controlled</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    expect(document.querySelector('[data-slot="dialog-backdrop"]')).toBeNull();
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();
  });

  it("supports uncontrolled Dialog via DialogTrigger and DialogClose", () => {
    render(
      <Dialog>
        <DialogTrigger>Open Dialog</DialogTrigger>
        <DialogContent showClose={false}>
          <DialogTitle>Uncontrolled</DialogTitle>
          <DialogClose>Dismiss</DialogClose>
        </DialogContent>
      </Dialog>,
    );

    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open Dialog" }));
    expect(
      document.querySelector('[data-slot="dialog-backdrop"]'),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Uncontrolled");

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(document.querySelector('[data-slot="dialog-backdrop"]')).toBeNull();
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();
  });

  it("renders Modal and forwards centered, zIndex, and style props", () => {
    const { rerender } = render(
      <Modal
        open
        title="Settings"
        centered={false}
        zIndex={1500}
        style={{ top: 48 }}
      >
        Body
      </Modal>,
    );

    const backdrop = document.querySelector<HTMLElement>(
      '[data-slot="dialog-backdrop"]',
    );
    const content = document.querySelector<HTMLElement>(
      '[data-slot="dialog-content"]',
    );
    expect(backdrop).toBeInTheDocument();
    expect(content).toBeInTheDocument();
    expect(backdrop?.style.zIndex).toBe("1500");
    expect(content?.style.zIndex).toBe("1500");
    expect(content?.style.top).toBe("48px");
    expect(content?.className).toContain("top-[8vh]");

    rerender(
      <Modal
        open={false}
        title="Settings"
        centered={false}
        zIndex={1500}
        style={{ top: 48 }}
      >
        Body
      </Modal>,
    );

    expect(document.querySelector('[data-slot="dialog-backdrop"]')).toBeNull();
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();
  });

  it("keeps keepMounted Dialog in the DOM with hidden set when closed", () => {
    const { rerender } = render(
      <Dialog open={false} onOpenChange={() => {}}>
        <DialogContent keepMounted>
          <DialogTitle>Persistent</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    const backdrop = document.querySelector<HTMLElement>(
      '[data-slot="dialog-backdrop"]',
    );
    const content = document.querySelector<HTMLElement>(
      '[data-slot="dialog-content"]',
    );
    expect(backdrop).toBeInTheDocument();
    expect(content).toBeInTheDocument();
    expect(backdrop).toHaveAttribute("hidden");
    expect(content).toHaveAttribute("hidden");

    rerender(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent keepMounted>
          <DialogTitle>Persistent</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    expect(backdrop).not.toHaveAttribute("hidden");
    expect(content).not.toHaveAttribute("hidden");

    rerender(
      <Dialog open={false} onOpenChange={() => {}}>
        <DialogContent keepMounted>
          <DialogTitle>Persistent</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    expect(backdrop).toHaveAttribute("hidden");
    expect(content).toHaveAttribute("hidden");
  });

  it("renders and unmounts AlertDialog backdrop and content", () => {
    render(
      <AlertDialog>
        <AlertDialogTrigger>Delete</AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Confirm delete</AlertDialogTitle>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction>Confirm</AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>,
    );

    expect(
      document.querySelector('[data-slot="alert-dialog-backdrop"]'),
    ).toBeNull();
    expect(
      document.querySelector('[data-slot="alert-dialog-content"]'),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(
      document.querySelector('[data-slot="alert-dialog-backdrop"]'),
    ).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Confirm delete");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      document.querySelector('[data-slot="alert-dialog-backdrop"]'),
    ).toBeNull();
    expect(
      document.querySelector('[data-slot="alert-dialog-content"]'),
    ).toBeNull();
  });

  it("keeps Dialog visible during exit animation and unmounts after completion", async () => {
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      writable: true,
      value: () => [],
    });

    const { rerender } = render(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent>
          <DialogTitle>Animated</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    expect(
      document.querySelector('[data-slot="dialog-content"]'),
    ).toBeInTheDocument();

    rerender(
      <Dialog open={false} onOpenChange={() => {}}>
        <DialogContent>
          <DialogTitle>Animated</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    const backdrop = document.querySelector<HTMLElement>(
      '[data-slot="dialog-backdrop"]',
    );
    const content = document.querySelector<HTMLElement>(
      '[data-slot="dialog-content"]',
    );
    expect(backdrop).toBeInTheDocument();
    expect(content).toBeInTheDocument();
    expect(backdrop).not.toHaveAttribute("hidden");
    expect(content).not.toHaveAttribute("hidden");
    expect(content).toHaveAttribute("data-closed");

    await waitFor(
      () => {
        expect(
          document.querySelector('[data-slot="dialog-backdrop"]'),
        ).toBeNull();
        expect(
          document.querySelector('[data-slot="dialog-content"]'),
        ).toBeNull();
      },
      { timeout: 1000 },
    );
  });
});
