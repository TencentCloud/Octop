import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import CronSessionList from "./CronSessionList";
import {
  octopThreadsApi,
  type CronThreadItem,
} from "../../../api/modules/octopThreads";

vi.mock("../../../api/modules/octopThreads", () => ({
  octopThreadsApi: { listCron: vi.fn() },
}));

const listCron = vi.mocked(octopThreadsApi.listCron);

function item(overrides: Partial<CronThreadItem>): CronThreadItem {
  return {
    thread_id: "thr_cron",
    agent_id: "a1",
    agent_name: "bot",
    cron_id: "j1",
    cron_name: "hourly reminder",
    title: "hourly reminder",
    last_active: 0,
    created_at: 1700000000,
    status: "ok",
    last_error: null,
    has_messages: true,
    turn_active: false,
    ...overrides,
  };
}

describe("CronSessionList", () => {
  it("lists cron runs and opens the clicked thread", async () => {
    const user = userEvent.setup();
    listCron.mockResolvedValue([
      item({ thread_id: "thr_ok", title: "hourly reminder" }),
      item({
        thread_id: "thr_err",
        title: "daily report",
        status: "error",
        last_error: "boom",
      }),
    ]);
    const onSelect = vi.fn();
    render(<CronSessionList activeId={null} onSelect={onSelect} />);

    await waitFor(() =>
      expect(screen.getByText("hourly reminder")).toBeInTheDocument(),
    );
    expect(screen.getByText("daily report")).toBeInTheDocument();
    await user.click(screen.getByText("daily report"));
    expect(onSelect).toHaveBeenCalledWith("thr_err", "a1");
  });

  it("filters runs by the search query", async () => {
    listCron.mockResolvedValue([
      item({ thread_id: "thr_ok", title: "hourly reminder" }),
      item({ thread_id: "thr_err", title: "daily report" }),
    ]);
    render(
      <CronSessionList
        activeId={null}
        searchQuery="daily"
        onSelect={() => undefined}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("daily report")).toBeInTheDocument(),
    );
    expect(screen.queryByText("hourly reminder")).not.toBeInTheDocument();
  });

  it("shows the empty state when there are no cron runs", async () => {
    listCron.mockResolvedValue([]);
    render(<CronSessionList activeId={null} onSelect={() => undefined} />);
    await waitFor(() =>
      expect(screen.getByText("还没有定时任务")).toBeInTheDocument(),
    );
  });
});
