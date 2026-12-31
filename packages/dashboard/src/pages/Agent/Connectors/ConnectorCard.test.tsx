/**
 * ConnectorCard.test.tsx — catalog card title ellipsis (issue #626 follow-up).
 *
 * What we cover:
 *   - catalog titles use OctopCardName with native `title` + CSS ellipsis
 *     (jsdom cannot measure truncation; assert title + name class instead)
 */

import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import type {
  ConnectorCatalogEntry,
  ConnectorInstance,
} from "@/api/modules/connectors";
import { ConnectorCard } from "./ConnectorCard";

const LONG_NAME =
  "一个名称特别长的内置连接器用于验证目录卡片标题截断与悬停提示";

function makeEntry(
  overrides: Partial<ConnectorCatalogEntry> = {},
): ConnectorCatalogEntry {
  return {
    kind: "notion",
    name: LONG_NAME,
    description: "desc",
    auth_kind: "oauth",
    doc_url: "",
    icon: "",
    color: "#8c8c8c",
    phase: "available",
    mcp_mode: "gateway",
    category: "knowledge",
    ...overrides,
  };
}

describe("<ConnectorCard />", () => {
  it("keeps long catalog names ellipsis-enabled so hover shows the full name", () => {
    render(<ConnectorCard entry={makeEntry()} onConfigure={() => undefined} />);

    const title = screen.getByText(LONG_NAME);
    expect(title.getAttribute("title")).toBe(LONG_NAME);
    expect(title.className).toContain("truncate");
  });

  it("shows the connector kind in the ID spot for computer use", () => {
    render(
      <ConnectorCard
        entry={makeEntry({ kind: "open-computer-use", name: "电脑操控" })}
        onConfigure={() => undefined}
      />,
    );

    expect(screen.getByText("open-computer-use")).toBeTruthy();
  });

  it("renders the OpenAlex catalog logo instead of the generic MCP fallback", () => {
    const { container } = render(
      <ConnectorCard
        entry={makeEntry({
          kind: "openalex",
          name: "OpenAlex",
          icon: "openalex",
        })}
        onConfigure={() => undefined}
      />,
    );

    expect(container.querySelector("img")?.getAttribute("src")).toContain(
      "openalex.svg",
    );
  });

  it("renders the connector logo without the outer card icon frame", () => {
    const { container } = render(
      <ConnectorCard
        entry={makeEntry({
          kind: "openalex",
          name: "OpenAlex",
          icon: "openalex",
        })}
        onConfigure={() => undefined}
      />,
    );

    const iconWrapper = container.querySelector("img")?.parentElement;
    expect(iconWrapper?.className).toContain("bg-transparent");
    expect(iconWrapper?.className).toContain("after:hidden");
    expect(iconWrapper?.className).toContain("dark:bg-transparent");
  });

  it.each(["kdocs", "eastmoney-mxds", "cnb", "wps-knowledgebase", "caldav"])(
    "resolves an official logo asset for %s",
    (kind) => {
      const { container } = render(
        <ConnectorCard
          entry={makeEntry({ kind, name: kind, icon: kind })}
          onConfigure={() => undefined}
        />,
      );

      const src = container.querySelector("img")?.getAttribute("src") ?? "";
      expect(
        src.startsWith("data:image/svg+xml,") ||
          src.includes(`${kind}.svg`) ||
          src.includes(`${kind}.png`),
      ).toBe(true);
    },
  );

  it("shows connected state, opens existing instance on click, and triggers create on add", () => {
    const entry = makeEntry({
      kind: "kdocs",
      name: "金山文档",
      icon: "kdocs",
    });
    const instance: ConnectorInstance = {
      instance_id: "inst-kdocs-1",
      kind: "kdocs",
      display_name: "金山文档",
      status: "active",
      mcp_server_name: "kdocs-1",
      has_credentials: true,
      shared: false,
      owner_user_id: 1,
      can_manage: true,
      created_at: 0,
      updated_at: 0,
    };
    const onConfigure = vi.fn();

    render(
      <ConnectorCard
        entry={entry}
        connectedCount={1}
        connectedInstance={instance}
        onConfigure={onConfigure}
      />,
    );

    expect(screen.getByText("已连接")).toBeInTheDocument();
    fireEvent.click(screen.getByText("金山文档"));
    expect(onConfigure).toHaveBeenLastCalledWith(entry, instance);

    const addBtn = screen.getByText("添加").closest("button");
    expect(addBtn).not.toBeNull();
    fireEvent.click(addBtn!);
    expect(onConfigure).toHaveBeenCalledTimes(2);
    expect(onConfigure).toHaveBeenLastCalledWith(entry, null);
  });

  it("adds a CalDAV instance from the template card and does not edit it", () => {
    const entry = makeEntry({
      kind: "caldav",
      name: "CalDAV",
      icon: "caldav",
      category: "calendar",
    });
    const instance: ConnectorInstance = {
      instance_id: "inst-caldav-1",
      kind: "caldav",
      display_name: "Fastmail",
      status: "active",
      mcp_server_name: "caldav-1",
      has_credentials: true,
      shared: false,
      owner_user_id: 1,
      can_manage: true,
      created_at: 0,
      updated_at: 0,
    };
    const onConfigure = vi.fn();

    render(
      <ConnectorCard
        entry={entry}
        connectedCount={1}
        connectedInstance={instance}
        onConfigure={onConfigure}
      />,
    );

    fireEvent.click(screen.getByText("CalDAV"));
    expect(onConfigure).not.toHaveBeenCalled();

    const addBtn = screen.getByText("添加").closest("button");
    expect(addBtn).not.toBeNull();
    fireEvent.click(addBtn!);
    expect(onConfigure).toHaveBeenCalledTimes(1);
    expect(onConfigure).toHaveBeenLastCalledWith(entry, null);
  });

  it("shows Add on the CalDAV template before any instance exists", () => {
    const entry = makeEntry({
      kind: "caldav",
      name: "CalDAV",
      icon: "caldav",
      category: "calendar",
    });
    const onConfigure = vi.fn();

    render(<ConnectorCard entry={entry} onConfigure={onConfigure} />);

    fireEvent.click(screen.getByText("CalDAV"));
    expect(onConfigure).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("添加").closest("button")!);
    expect(onConfigure).toHaveBeenCalledWith(entry, null);
  });
});
