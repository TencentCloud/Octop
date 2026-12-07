import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryDashboardApi } from "../../../api/modules/memoryDashboard";
import MemoryFocus from "./MemoryFocus";

vi.mock("./MemoryAtlas", () => ({ default: () => null }));
vi.mock("./AtomsList", () => ({ default: () => null }));

afterEach(() => vi.mocked(memoryDashboardApi.listEntities).mockRestore());

describe("memory tree toolbar", () => {
  it.each(["atlas", "list"] as const)(
    "offers creation and management from %s while keeping the search field",
    async (view) => {
      const user = userEvent.setup();
      const topics = vi
        .spyOn(memoryDashboardApi, "listEntities")
        .mockResolvedValue({
          items: [],
          total: 0,
          has_more: false,
        });
      const onManage = vi.fn();
      render(
        <MemoryFocus
          agentId="expert-a"
          view={view}
          onViewChange={vi.fn()}
          onManage={onManage}
        />,
      );
      const search = screen.getByRole("searchbox");
      await user.type(search, "阅读");
      await user.click(screen.getByRole("button", { name: "管理记忆" }));
      expect(onManage).toHaveBeenCalledWith();
      expect(topics).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "新建记忆" }));
      const dialog = await screen.findByRole("dialog", { name: "新建记忆" });
      expect(
        within(dialog).getByRole("textbox", { name: "记忆内容" }),
      ).toBeInTheDocument();
      expect(topics).toHaveBeenCalledTimes(1);
      expect(search).toHaveValue("阅读");
    },
  );
});
