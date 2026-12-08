import { describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import i18n from "../../../i18n";

vi.mock("../../../api/request", () => ({
  request: vi.fn(),
}));

vi.mock("@/utils/message", () => ({
  message: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

import { request } from "../../../api/request";
import RootDirSelect from "./RootDirSelect";

const mockedRequest = vi.mocked(request);

function treeNodes(tree: HTMLElement) {
  return Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]'));
}

function nodeByText(tree: HTMLElement, text: string) {
  const node = treeNodes(tree).find(
    (n) => (n.textContent ?? "").trim() === text,
  );
  expect(node).toBeTruthy();
  return node as HTMLElement;
}

function levelOf(node: HTMLElement) {
  return Number(node.getAttribute("aria-level") ?? 1);
}

function expandNode(tree: HTMLElement, text: string) {
  fireEvent.click(within(nodeByText(tree, text)).getByLabelText("Expand"));
}

describe("RootDirSelect expand nesting", () => {
  it("keeps loaded children indented under the expanded parent", async () => {
    mockedRequest.mockImplementation(async (path) => {
      const p = String(path);
      if (p.startsWith("/filesystem/dirs")) {
        const listed = decodeURIComponent(p.split("path=")[1] ?? "");
        if (listed === "/") {
          return {
            entries: [
              { path: "/Users", name: "Users" },
              { path: "/tmp", name: "tmp" },
            ],
          };
        }
        if (listed === "/Users") {
          return {
            entries: [{ path: "/Users/jubaoliang", name: "jubaoliang" }],
          };
        }
      }
      return { entries: [] };
    });

    render(
      <I18nextProvider i18n={i18n}>
        <RootDirSelect value="/" />
      </I18nextProvider>,
    );

    fireEvent.mouseDown(screen.getByRole("combobox"));
    const dropdown = screen.getByRole("tree");
    expect(dropdown).toBeTruthy();

    expandNode(dropdown, "/");

    await waitFor(() => {
      expect(within(dropdown).getByText("Users")).toBeInTheDocument();
    });

    expandNode(dropdown, "Users");

    await waitFor(() => {
      expect(within(dropdown).getByText("jubaoliang")).toBeInTheDocument();
    });

    // `/` is level 1, `/Users` level 2, so its child must sit below that.
    expect(levelOf(nodeByText(dropdown, "jubaoliang"))).toBeGreaterThanOrEqual(
      3,
    );
  });

  it("does not hoist children to root level after expand", async () => {
    mockedRequest.mockImplementation(async (path) => {
      const p = String(path);
      if (p.startsWith("/filesystem/dirs")) {
        const listed = decodeURIComponent(p.split("path=")[1] ?? "");
        if (listed === "/") {
          return {
            entries: [{ path: "/Users", name: "Users" }],
          };
        }
        if (listed === "/Users") {
          return {
            entries: [
              { path: "/Users/a", name: "a" },
              { path: "/Users/b", name: "b" },
            ],
          };
        }
      }
      return { entries: [] };
    });

    render(
      <I18nextProvider i18n={i18n}>
        <RootDirSelect value="/" />
      </I18nextProvider>,
    );

    fireEvent.mouseDown(screen.getByRole("combobox"));
    const dropdown = screen.getByRole("tree");

    expandNode(dropdown, "/");
    await waitFor(() => within(dropdown).getByText("Users"));

    expandNode(dropdown, "Users");
    await waitFor(() => within(dropdown).getByText("a"));

    const rows = treeNodes(dropdown).map((node) => ({
      text: (node.textContent ?? "").trim(),
      level: levelOf(node),
    }));

    const rootLevel = rows.filter((row) => row.level === 1);
    expect(rootLevel.some((row) => row.text === "a")).toBe(false);
    expect(rootLevel.some((row) => row.text === "b")).toBe(false);

    expect(rows.find((row) => row.text === "a")?.level).toBe(3);
    expect(rows.find((row) => row.text === "b")?.level).toBe(3);
  });
});
