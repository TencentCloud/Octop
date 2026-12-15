/**
 * AtomsList.test.tsx — paginated atom list with filter selects.
 *
 * What we cover:
 *   - mount → listAtoms with default offset/limit
 *   - row content rendered (assertion)
 *   - changing the kind select forwards candidate_type to the API
 *   - clicking a row opens the detail Drawer with verbatim_quote
 *   - empty state renders Empty
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  makeAtom,
  makeCandidate,
  makeEntity,
  listAtomsResp,
} from "../../../test/memoryFixtures";

vi.mock("../../../api/modules/memoryDashboard", () => ({
  memoryDashboardApi: {
    listAtoms: vi.fn(),
    getCandidate: vi.fn().mockResolvedValue(null),
    listEntities: vi
      .fn()
      .mockResolvedValue({ items: [], total: 0, has_more: false }),
    listJournal: vi
      .fn()
      .mockResolvedValue({ items: [], total: 0, has_more: false }),
  },
  isAtomDeprecated: (a: { deprecated_at?: string | null }) =>
    a.deprecated_at != null,
}));

import { memoryDashboardApi } from "../../../api/modules/memoryDashboard";
import AtomsList from "./AtomsList";

const api = vi.mocked(memoryDashboardApi, true);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("<AtomsList />", () => {
  it("loads with default pagination and renders atom rows", async () => {
    api.listAtoms.mockResolvedValue(
      listAtomsResp([
        makeAtom({ id: "atom-1", assertion: "用户喜欢喝美式咖啡。" }),
        makeAtom({ id: "atom-2", assertion: "用户来自上海。", kind: "Fact" }),
      ]),
    );

    render(<AtomsList agentId="ZYWZTD" />);

    await waitFor(() => {
      expect(screen.getByText("用户喜欢喝美式咖啡。")).toBeInTheDocument();
      expect(screen.getByText("用户来自上海。")).toBeInTheDocument();
    });

    expect(screen.queryByTitle("1")).not.toBeInTheDocument();
    expect(api.listAtoms).toHaveBeenCalledWith("ZYWZTD", {
      offset: 0,
      limit: 20,
    });
  });

  it("keeps source excerpts and their empty or duplicate states across topic sizes and searches", async () => {
    const atoms = [
      makeAtom({
        id: "a",
        assertion: "周末徒步",
        verbatim_quote: "天气好就去走山路。",
      }),
      makeAtom({
        id: "b",
        assertion: "带纸质地图",
        verbatim_quote: " 带纸质地图 ",
      }),
      makeAtom({ id: "c", assertion: "留出返程时间", verbatim_quote: "   " }),
    ];
    api.listAtoms.mockResolvedValueOnce(listAtomsResp(atoms));
    const props = {
      agentId: "main",
      topic: { id: "trip", name: "旅行" },
      listLayout: <h3>旅行</h3>,
    };
    const { rerender } = render(<AtomsList {...props} />);
    expect(await screen.findByText(/天气好就去走山路/)).toBeVisible();
    expect(screen.getAllByText("带纸质地图")).toHaveLength(1);
    expect(screen.getByText("同正文")).toBeVisible();
    expect(screen.getByText("未提供")).toBeVisible();

    api.listAtoms.mockResolvedValueOnce(
      listAtomsResp([...atoms, makeAtom({ id: "d", assertion: "提前买票" })]),
    );
    rerender(<AtomsList {...props} version={1} />);
    expect(await screen.findByText("提前买票")).toBeVisible();
    expect(screen.getByText(/天气好就去走山路/)).toBeVisible();
    expect(screen.getAllByText("原文")).toHaveLength(4);

    api.listAtoms.mockResolvedValueOnce(listAtomsResp([atoms[0]]));
    rerender(<AtomsList agentId="main" query="周末" />);
    await waitFor(() => expect(screen.getAllByText("原文")).toHaveLength(1));
    expect(screen.getByText(/天气好就去走山路/)).toBeVisible();
  });

  it("finds a topic by alias beyond the first directory page and scopes the list to its ID", async () => {
    const topic = makeEntity({
      id: "project",
      canonical_name: "工作项目",
      aliases: ["weekly"],
    });
    api.listEntities
      .mockResolvedValueOnce({
        items: [makeEntity({ id: "first" })],
        total: 2,
        has_more: true,
      })
      .mockResolvedValueOnce({ items: [topic], total: 2, has_more: false });
    api.listAtoms.mockResolvedValue(listAtomsResp([]));
    const pick = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <AtomsList agentId="main" query="weekly" onPickTopic={pick} />,
    );
    await user.click(await screen.findByRole("button", { name: "工作项目" }));
    const scoped = pick.mock.calls[0][0];
    expect(scoped.id).toBe("project");
    expect(api.listEntities).toHaveBeenLastCalledWith(
      "main",
      expect.objectContaining({ offset: 1 }),
    );
    rerender(<AtomsList agentId="main" query="weekly" topic={scoped} />);
    await waitFor(() =>
      expect(api.listAtoms).toHaveBeenLastCalledWith("main", {
        entity_id: "project",
        offset: 0,
        limit: 20,
      }),
    );
    rerender(<AtomsList agentId="main" query="复盘" topic={scoped} />);
    await waitFor(() =>
      expect(api.listAtoms).toHaveBeenLastCalledWith("main", {
        entity_id: "project",
        query: "复盘",
        offset: 0,
        limit: 20,
      }),
    );
  });

  // Regression: deprecation state comes from deprecated_at because the backend has no status field.
  // Active atoms show the active label and deprecate action; deprecated atoms show the forgotten label only.
  it("derives active/deprecated from deprecated_at in the drawer", async () => {
    api.listAtoms.mockResolvedValue(
      listAtomsResp([
        makeAtom({ id: "live", assertion: "在用记忆。", deprecated_at: null }),
        makeAtom({
          id: "dead",
          assertion: "已弃用记忆。",
          deprecated_at: "2026-06-28T00:00:00Z",
        }),
      ]),
    );

    const user = userEvent.setup();
    render(<AtomsList agentId="ZYWZTD" />);

    await waitFor(() => {
      expect(screen.getByText("在用记忆。")).toBeInTheDocument();
    });

    // Active atom: drawer has the deprecate action.
    await user.click(screen.getByText("在用记忆。"));
    await waitFor(() => {
      expect(screen.getByText("弃用这条记忆")).toBeInTheDocument();
    });
    expect(screen.getByText("在用")).toBeInTheDocument();

    // Deprecated atom: no deprecate button, forgotten label is shown.
    await user.click(screen.getByText("已弃用记忆。"));
    await waitFor(() => {
      expect(screen.getAllByText("已忘记").length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByText("弃用这条记忆")).not.toBeInTheDocument();
  });

  it("renders Empty when API returns no items", async () => {
    api.listAtoms.mockResolvedValue(listAtomsResp([]));
    render(<AtomsList agentId="ZYWZTD" />);
    await waitFor(() => {
      expect(api.listAtoms).toHaveBeenCalledTimes(1);
    });
    expect(
      await screen.findByText(/还没有记忆。开始对话后/),
    ).toBeInTheDocument();
  });

  it("opens the detail drawer when a row is clicked", async () => {
    api.listAtoms.mockResolvedValue(
      listAtomsResp([
        makeAtom({
          id: "atom-1",
          assertion: "用户喜欢喝美式咖啡。",
          verbatim_quote: "我每天早上都喝美式咖啡，奶咖伤胃",
        }),
      ]),
    );

    const user = userEvent.setup();
    render(<AtomsList agentId="ZYWZTD" />);

    await waitFor(() => {
      expect(screen.getByText("用户喜欢喝美式咖啡。")).toBeInTheDocument();
    });
    await user.click(screen.getByText("用户喜欢喝美式咖啡。"));

    const drawer = within(await screen.findByRole("dialog"));
    expect(drawer.getAllByText(/每天早上都喝美式咖啡/)[0]).toBeVisible();
  });

  it("shows repeat evidence only when it belongs to this version", async () => {
    api.listAtoms.mockResolvedValue(
      listAtomsResp([
        makeAtom({
          assertion: "周报使用中文。",
          raw_event_ids: ["raw-1", "raw-2"],
        }),
      ]),
    );
    api.getCandidate.mockResolvedValueOnce(
      makeCandidate({
        payload: {
          evidence_quotes: {
            "raw-2": "周报还是用中文。",
            "raw-3": "以后周报改成双语。",
          },
        },
      }),
    );
    render(<AtomsList agentId="ZYWZTD" />);
    await userEvent.click(await screen.findByText("周报使用中文。"));
    expect(await screen.findByText(/周报还是用中文/)).toBeInTheDocument();
    expect(screen.queryByText(/以后周报改成双语/)).not.toBeInTheDocument();
  });

  it("shows the audit record instead of presenting old evidence as the corrected assertion", async () => {
    api.listAtoms.mockResolvedValue(
      listAtomsResp([
        makeAtom({
          id: "atom-corrected",
          assertion: "用户喜欢喝拿铁。",
          verbatim_quote: "我每天早上都喝美式咖啡",
        }),
      ]),
    );
    api.listJournal.mockResolvedValue({
      items: [
        {
          id: "journal-edit",
          timestamp: "2026-09-07T08:00:00Z",
          action: "user_edit",
          actor: "user",
          target_atom_id: "atom-corrected",
          before: { assertion: "用户喜欢喝美式咖啡。", atom_id: "atom-old" },
          after: { assertion: "用户喜欢喝拿铁。", atom_id: "atom-corrected" },
        },
      ],
      total: 1,
      has_more: false,
    });

    const user = userEvent.setup();
    render(<AtomsList agentId="ZYWZTD" />);
    await user.click(await screen.findByText("用户喜欢喝拿铁。"));

    await waitFor(() => {
      expect(api.listJournal).toHaveBeenCalledWith("ZYWZTD", {
        action: "user_edit",
        target_atom_id: "atom-corrected",
        limit: 1,
      });
    });
    expect(await screen.findByText(/人工修正的记忆/)).toBeInTheDocument();
    expect(
      screen.getByText("修正前：用户喜欢喝美式咖啡。"),
    ).toBeInTheDocument();
    expect(screen.getByText(/原始来源上下文：/)).toBeInTheDocument();
  });
});
