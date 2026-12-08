import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryDashboardApi } from "../../../api/modules/memoryDashboard";
import { makeEntity } from "../../../test/memoryFixtures";
import MemoryFocus from "./MemoryFocus";

vi.mock("./MemoryAtlas", () => ({ default: () => null }));
vi.mock("./AtomsList", () => ({
  default: ({ topic, query }: { topic?: { name: string }; query: string }) => (
    <output>
      {topic?.name ?? "全部记忆"}|{query}
    </output>
  ),
}));

afterEach(() => vi.mocked(memoryDashboardApi.listEntities).mockRestore());

it.each([1, 4, 5])(
  "keeps the topic directory available with %i topics",
  async (size) => {
    const topics = Array.from({ length: size }, (_, i) =>
      makeEntity({
        id: String(i),
        canonical_name: `主题 ${i + 1}`,
      }),
    );
    vi.spyOn(memoryDashboardApi, "listEntities").mockResolvedValue({
      items: topics,
      total: size,
      has_more: false,
    });
    render(
      <MemoryFocus
        agentId="a"
        view="list"
        onManage={vi.fn()}
        onViewChange={vi.fn()}
      />,
    );
    expect(await screen.findByText("主题 1|")).toBeVisible();
    const directory = screen.getByRole("navigation", { name: "记忆主题" });
    expect(within(directory).getAllByRole("button")).toHaveLength(size);
    expect(
      within(directory).getByRole("combobox", { name: "选择主题" }),
    ).toBeInTheDocument();
    if (size === 1) return;
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /主题 2/ }));
    expect(screen.getByText("主题 2|")).toBeVisible();
    await user.type(screen.getByRole("searchbox"), "主题 1");
    expect(await screen.findByText("主题 1|主题 1")).toBeVisible();
    expect(
      within(directory).getByRole("combobox", { name: "选择主题" }),
    ).toBeInTheDocument();
  },
);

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
      expect(topics).toHaveBeenCalledTimes(view === "atlas" ? 0 : 1);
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

it("scopes the list to the first topic, follows selection and restores it after searching", async () => {
  const user = userEvent.setup();
  const project = {
    id: "p",
    entity_type: "Project",
    canonical_name: "Octop",
    aliases: ["章鱼"],
    atom_count: 3,
    created_at: "",
  };
  const person = {
    ...project,
    id: "u",
    canonical_name: "小陈",
    aliases: [],
    entity_type: "Person",
    atom_count: 1,
  };
  vi.spyOn(memoryDashboardApi, "listEntities").mockResolvedValue({
    items: [project, person],
    total: 2,
    has_more: false,
  });
  render(
    <MemoryFocus
      agentId="a"
      view="list"
      onManage={vi.fn()}
      onViewChange={vi.fn()}
    />,
  );
  expect(await screen.findByText("Octop|")).toBeVisible();
  const directory = within(
    screen.getByRole("navigation", { name: "记忆主题" }),
  );
  expect(directory.queryByRole("button", { name: "全部记忆" })).toBeNull();
  expect(
    directory.queryByRole("option", { name: "全部记忆", hidden: true }),
  ).toBeNull();
  await user.click(screen.getByRole("button", { name: /小陈/ }));
  expect(screen.getByText("小陈|")).toBeVisible();
  const search = screen.getByRole("searchbox");
  await user.type(search, "章鱼");
  expect(await screen.findByText("Octop|章鱼")).toBeVisible();
  await user.clear(search);
  expect(await screen.findByText("小陈|")).toBeVisible();
  await user.type(search, "正文");
  expect(await screen.findByText("全部记忆|正文")).toBeVisible();
});
