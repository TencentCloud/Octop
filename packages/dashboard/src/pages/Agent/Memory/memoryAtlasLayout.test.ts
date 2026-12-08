import { describe, expect, it, vi } from "vitest";
import {
  makeAtom,
  makeCandidate,
  makeEntity,
} from "../../../test/memoryFixtures";
import {
  CARD,
  layoutAtlas,
  openingAtlasCamera,
  readAtlasPages,
  recordId,
  type AtlasScope,
  type AtlasLens,
} from "./memoryAtlasLayout";

describe("memory atlas", () => {
  it.each([
    [320, 320],
    [1440, 640],
  ])(
    "opens on a full memory card at %i × %i, including on a dense atlas",
    (w, h) => {
      for (const count of [1, 240]) {
        const entity = makeEntity({ id: "p", atom_count: count });
        const atoms = Array.from({ length: count }, (_, i) =>
          makeAtom({ id: String(i), entity_id: "p" }),
        );
        const atlas = layoutAtlas([entity], atoms, "", "", w / h, "");
        const camera = openingAtlasCamera(atlas, { w, h })!;
        expect(camera.k).toBeGreaterThanOrEqual(0.68);
        expect(camera.k).toBeLessThan(1);
        const group = atlas.groups[0],
          card = group.cards[0];
        const x = (group.x + card.x) * camera.k + camera.x;
        const y = (group.y + card.y) * camera.k + camera.y;
        expect(x - (CARD.w * camera.k) / 2).toBeGreaterThanOrEqual(0);
        expect(x + (CARD.w * camera.k) / 2).toBeLessThanOrEqual(w);
        expect(y - (CARD.h * camera.k) / 2).toBeGreaterThanOrEqual(0);
        expect(y + (CARD.h * camera.k) / 2).toBeLessThanOrEqual(h);
      }
    },
  );
  it("reads all server pages using the returned page length and deduplicates IDs", async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        items: [{ id: "a" }, { id: "b" }],
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [{ id: "b" }, { id: "c" }],
        has_more: false,
      });
    expect(await readAtlasPages(load, () => true)).toEqual([
      { id: "a" },
      { id: "b" },
      { id: "c" },
    ]);
    expect(load.mock.calls).toEqual([[0], [2]]);
  });
  it("stops requesting pages if the expert changes during a request", async () => {
    let active = true;
    const load = vi.fn(async () => {
      active = false;
      return { items: [{ id: "old" }], has_more: true };
    });
    expect(await readAtlasPages(load, () => active)).toEqual([]);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("places every card including unlinked memories, and filters by topic alias or assertion", () => {
    const topic = makeEntity({
      id: "project",
      canonical_name: "项目",
      entity_type: "Project",
      aliases: ["工作台"],
      atom_count: 240,
    });
    const atoms = Array.from({ length: 240 }, (_, i) =>
      makeAtom({ id: String(i), entity_id: topic.id, assertion: "内容 " + i }),
    );
    atoms.push(
      makeAtom({ id: "other", entity_id: "", assertion: "另一条记忆" }),
    );
    const all = layoutAtlas([topic], atoms, "", "", 1.6, "未归类");
    expect(all.count).toBe(241);
    expect(all.groups.map((g) => g.name)).toContain("未归类");
    for (const g of all.groups) {
      expect(new Set(g.cards.map((c) => c.x + "," + c.y)).size).toBe(
        g.cards.length,
      );
      expect(
        g.cards.every((c) => c.x >= 0 && c.y >= 0 && c.x < g.w && c.y < g.h),
      ).toBe(true);
    }
    expect(layoutAtlas([topic], atoms, "工作台", "Project", 1, "").count).toBe(
      240,
    );
    expect(
      layoutAtlas([topic], atoms, "另一条", "", 1, "", {
        matches: new Set(["atom:other"]),
      }).count,
    ).toBe(1);
  });
  it("keeps proposed topics separate and shows only verified links and matching signals", () => {
    const topic = makeEntity({
      id: "t",
      canonical_name: "Octop",
      atom_count: 1,
    });
    const memory = makeAtom({
      id: "shared",
      entity_id: "t",
      candidate_id: "used",
      importance: "high",
      confidence: "high",
    });
    const pending = makeCandidate({
      id: "shared",
      status: "needs_review",
      subject_name: "Octop",
      target_entity_id: null,
      importance: "high",
      confidence: "low",
    });
    const conflict = makeCandidate({
      id: "conf",
      status: "conflict",
      target_entity_id: "t",
      importance: "low",
      confidence: "medium",
    });
    const accepted = makeCandidate({
      id: "used",
      status: "promoted",
      target_entity_id: null,
    });
    const list = (scope: AtlasScope, lens: AtlasLens = "") =>
      layoutAtlas([topic], [memory], "", "", 1.8, "?", {
        candidates: [pending, conflict, accepted],
        scope,
        lens,
      });
    const all = list("all");
    expect(all.count).toBe(3);
    expect(
      all.groups.find((g) => g.proposed)?.cards.map((c) => recordId(c.record)),
    ).toEqual(["candidate:shared"]);
    expect(
      all.groups
        .find((g) => g.id === "t")
        ?.cards.map((c) => recordId(c.record)),
    ).toEqual(["atom:shared", "candidate:conf"]);
    expect(list("candidate").count).toBe(2);
    expect(list("memory", "important").count).toBe(1);
    expect(list("memory", "uncertain").count).toBe(0);
    expect(list("candidate", "uncertain").count).toBe(1);
    expect(list("all", "important").count).toBe(2);
    expect(list("all", "uncertain").count).toBe(1);
    expect(list("conflict").count).toBe(1);
    expect(
      list("history")
        .groups.find((g) => g.id === "t")
        ?.cards.map((c) => recordId(c.record)),
    ).toContain("candidate:used");
  });
  it("defaults to formed memories and omits empty topics and unlinked candidate proposals", () => {
    const empty = makeEntity({ id: "empty", atom_count: 0 });
    const used = makeEntity({ id: "used", atom_count: 1 });
    const draft = makeCandidate({ subject_name: "草案标题" });
    const args = { candidates: [draft] };
    expect(layoutAtlas([empty], [], "", "", 1, "?", args).groups).toEqual([]);
    const view = layoutAtlas(
      [empty, used],
      [makeAtom({ entity_id: "used" })],
      "",
      "",
      1,
      "?",
      args,
    );
    expect(view.groups.map((g) => g.id)).toEqual(["used"]);
    expect(view.count).toBe(1);
  });
  it("uses one unassigned bucket for normalized subjects while giving explicit entity links priority", () => {
    const body = "🪴" + "新".repeat(100);
    const first = makeCandidate({
      id: "truncated",
      assertion: body,
      subject_name: "",
    });
    const second = makeCandidate({
      id: "full",
      assertion: "等我们确认行程后再订票",
      subject_name: "",
    });
    const blank = makeCandidate({ id: "blank", subject_name: "  " });
    const linked = makeCandidate({
      ...second,
      id: "linked",
      target_entity_id: "travel",
    });
    const proposed = makeCandidate({
      id: "suggestion",
      subject_name: "下次旅行",
      subject_entity_type: "Project",
    });
    const entity = makeEntity({
      id: "travel",
      canonical_name: "旅行计划",
      entity_type: "Project",
    });
    const options = {
      candidates: [first, second, blank, linked, proposed],
      scope: "candidate" as const,
      unassignedName: "待定主题",
    };
    const list = layoutAtlas([entity], [], "", "", 1, "?", options);
    expect(list.count).toBe(5);
    expect(list.groups.find((g) => g.unassigned)?.name).toBe("待定主题");
    expect(
      list.groups.find((g) => g.unassigned)?.cards.map((c) => c.record.id),
    ).toEqual(["truncated", "full", "blank"]);
    expect(
      list.groups.find((g) => g.id === "travel")?.cards.map((c) => c.record.id),
    ).toEqual(["linked"]);
    expect(list.groups.find((g) => g.name === "下次旅行")?.unassigned).toBe(
      false,
    );
    expect(
      layoutAtlas([entity], [], "待定主题", "", 1, "?", options).count,
    ).toBe(3);
    expect(
      layoutAtlas([entity], [], "", "Project", 1, "?", options).count,
    ).toBe(2);
  });
});
