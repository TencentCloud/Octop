/**
 * ConnectorInstanceCard.test.tsx — shared connector card layout (issue #626).
 *
 * What we cover:
 *   - long titles use OctopCardName with native `title` + CSS ellipsis
 *     (jsdom cannot measure truncation)
 *   - incoming shares mark the avatar instead of a title pill
 *   - non-shared instances render no share mark
 */

import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { App } from "@octop/ui";

import type { ConnectorInstance } from "@/api/modules/connectors";
import { ConnectorInstanceCard } from "./ConnectorInstanceCard";

const LONG_TITLE = "一个非常非常长的共享连接器名称用于验证标题截断与悬停提示";

function makeInstance(
  overrides: Partial<ConnectorInstance> = {},
): ConnectorInstance {
  return {
    instance_id: "inst-1",
    kind: "custom-mcp",
    display_name: LONG_TITLE,
    description: null,
    status: "active",
    mcp_server_name: "shared-mcp",
    has_credentials: true,
    shared: true,
    owner_user_id: 42,
    owner_username: "admin",
    owner_display_name: "Admin",
    can_manage: false,
    created_at: 0,
    updated_at: 0,
    ...overrides,
  };
}

function renderCard(instance: ConnectorInstance) {
  return render(
    <App>
      <ConnectorInstanceCard
        instance={instance}
        catalogEntry={undefined}
        onEdit={() => undefined}
        onChanged={() => undefined}
      />
    </App>,
  );
}

describe("<ConnectorInstanceCard />", () => {
  it("keeps long titles ellipsis-enabled so hover shows the full title", () => {
    renderCard(makeInstance());

    const title = screen.getByText(LONG_TITLE);
    expect(title.getAttribute("title")).toBe(LONG_TITLE);
    expect(title.className).toContain("truncate");
  });

  it("marks an incoming share on the avatar instead of a title pill", () => {
    renderCard(makeInstance({ can_manage: true }));

    expect(screen.queryByTitle("来自 Admin")).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("来自 Admin").querySelector("svg"),
    ).not.toBeNull();
  });

  it("renders no tag for non-shared instances", () => {
    renderCard(makeInstance({ shared: false }));

    expect(screen.queryByText("来自 Admin")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("来自 Admin")).not.toBeInTheDocument();
    const title = screen.getByText(LONG_TITLE);
    expect(title.getAttribute("title")).toBe(LONG_TITLE);
    expect(title.className).toContain("truncate");
  });

  it("renders the connector logo without the outer card icon frame", () => {
    const { container } = renderCard(
      makeInstance({ kind: "openalex", shared: false }),
    );

    const iconWrapper = container.querySelector("img")?.parentElement;
    expect(iconWrapper?.className).toContain("bg-transparent");
    expect(iconWrapper?.className).toContain("after:hidden");
    expect(iconWrapper?.className).toContain("dark:bg-transparent");
  });
});
