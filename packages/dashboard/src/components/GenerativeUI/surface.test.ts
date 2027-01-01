import { describe, expect, it } from "vitest";
import {
  catalog,
  decodeSurface,
  lookup,
  maxSource,
  put,
  rows,
  type Model,
} from "./surface";

const v = "1.0" as const;
const sid = "s1";

const create = (surfaceId = sid, catalogId = catalog) => ({
  version: v,
  createSurface: { surfaceId, catalogId },
});
const comps = (components: unknown[], surfaceId = sid) => ({
  version: v,
  updateComponents: { surfaceId, components },
});
const data = (value: unknown, path?: string, surfaceId = sid) => {
  const updateDataModel: Record<string, unknown> = { surfaceId, value };
  if (path !== undefined) updateDataModel.path = path;
  return { version: v, updateDataModel };
};
const clear = (path = "/", surfaceId = sid) => ({
  version: v,
  updateDataModel: { surfaceId, path },
});
const del = (surfaceId = sid) => ({ version: v, deleteSurface: { surfaceId } });

const text = (id: string, t: unknown = "ok") => ({
  id,
  component: "Text",
  text: t,
});
const col = (id: string, children: string[]) => ({
  id,
  component: "Column",
  children,
});
const table = (id: string, columns: string[], rows: unknown) => ({
  id,
  component: "Table",
  columns,
  rows,
});

const ndjson = (msgs: unknown[], trailing = true) =>
  msgs.map((m) => JSON.stringify(m)).join("\n") + (trailing ? "\n" : "");

const ready = (
  components: unknown[],
  model?: { value: unknown; path?: string },
) => {
  const batch: unknown[] = [create(), comps(components)];
  if (model) batch.push(data(model.value, model.path));
  return batch;
};

describe("A2UI schema", () => {
  it("accepts the catalog surface with void display nodes", () => {
    const surface = decodeSurface(
      ready([
        col("root", ["title", "sep", "grid", "now"]),
        text("title", { path: "/title" }),
        { id: "sep", component: "Divider" },
        table("grid", ["name", "n"], { path: "/rows" }),
        { id: "now", component: "Progress", label: "load", value: 0.4 },
      ]),
    );
    expect(surface?.id).toBe(sid);
    expect(surface?.nodes.get("root")?.component).toBe("Column");
    expect(surface?.nodes.size).toBe(5);
  });

  it("rejects empty ids, unknown components, and oversized child lists", () => {
    expect(() =>
      decodeSurface(ready([{ id: "", component: "Divider" }])),
    ).toThrow();
    expect(() =>
      decodeSurface(ready([{ id: "root", component: "Unknown" }])),
    ).toThrow();
    expect(() =>
      decodeSurface(
        ready([
          col(
            "root",
            Array.from({ length: 65 }, (_, i) => `c${i}`),
          ),
        ]),
      ),
    ).toThrow();
  });

  it("rejects an empty or over-long batch and oversized source", () => {
    expect(() => decodeSurface([])).toThrow("batch");
    expect(() =>
      decodeSurface(Array.from({ length: 129 }, () => create())),
    ).toThrow("batch");
    expect(() => decodeSurface("x".repeat(maxSource + 1))).toThrow("size");
  });

  it("keeps only primitive table rows", () => {
    expect(rows([{ name: "a", n: 1, ok: true, z: null }])).toEqual([
      { name: "a", n: 1, ok: true, z: null },
    ]);
    expect(rows("nope")).toEqual([]);
    expect(rows([{ nested: { x: 1 } }])).toEqual([]);
  });
});

describe("control messages and lifecycle", () => {
  it("creates, updates, clears, and deletes a surface", () => {
    const opened = decodeSurface(
      ready([text("root", { path: "/title" })], {
        value: "Ada",
        path: "/title",
      }),
    );
    expect(opened?.model).toEqual({ title: "Ada" });
    expect(lookup(opened!.model, { path: "/title" })).toBe("Ada");

    const updated = decodeSurface([
      create(),
      comps([text("root", { path: "/title" })]),
      data("Ada", "/title"),
      comps([text("root", "Bee")]),
      data("Bee", "/title"),
    ]);
    expect(updated?.nodes.get("root")).toMatchObject({ text: "Bee" });
    expect(updated?.model).toEqual({ title: "Bee" });

    const cleared = decodeSurface([
      create(),
      comps([text("root")]),
      data({ title: "Ada", n: 1 }),
      clear("/title"),
    ]);
    expect(cleared?.model).toEqual({ n: 1 });

    const reset = decodeSurface([
      create(),
      comps([text("root")]),
      data({ title: "Ada" }),
      clear("/"),
    ]);
    expect(reset?.model).toEqual({});

    expect(
      decodeSurface([
        create(),
        comps([text("root")]),
        data({ title: "Ada" }),
        del(),
      ]),
    ).toBeNull();
  });

  it("requires a matching live surface for updates", () => {
    expect(() => decodeSurface([comps([text("root")])])).toThrow("surface");
    expect(() =>
      decodeSurface([create(), comps([text("root")]), data(1, "/n", "other")]),
    ).toThrow("surface");
    expect(() => decodeSurface([create(), create()])).toThrow("duplicate");
    expect(() =>
      decodeSurface([create(), del(), comps([text("root")])]),
    ).toThrow("surface");
  });

  it("ignores delete for a different surface id", () => {
    const surface = decodeSurface([
      create(),
      comps([text("root")]),
      del("other"),
    ]);
    expect(surface?.id).toBe(sid);
  });

  it("parses a JSON array string and NDJSON without a trailing newline", () => {
    const batch = ready([text("root", "hi")]);
    expect(
      decodeSurface(JSON.stringify(batch))?.nodes.get("root"),
    ).toMatchObject({ text: "hi" });
    expect(decodeSurface(ndjson(batch, false))?.id).toBe(sid);
  });
});

describe("partial NDJSON streaming", () => {
  it("applies only complete lines and tolerates a truncated tail", () => {
    const complete = ndjson([create(), comps([col("root", ["title"])])]);
    const partial = complete + '{"version":"1.0","updateComponents"';
    const surface = decodeSurface(partial, true);
    expect(surface?.id).toBe(sid);
    expect(surface?.nodes.has("root")).toBe(true);
    expect(surface?.nodes.has("title")).toBe(false);
    expect(() => decodeSurface(partial)).toThrow();
  });

  it("returns null when no complete line has arrived", () => {
    expect(decodeSurface('{"version":"1.0","createSurface"', true)).toBeNull();
    expect(decodeSurface("", true)).toBeNull();
  });

  it("allows a created surface before root arrives only in partial mode", () => {
    const raw = ndjson([create()]);
    expect(decodeSurface(raw, true)?.nodes.size).toBe(0);
    expect(() => decodeSurface(raw)).toThrow("tree");
  });

  it("finishes the tree once the remaining nodes stream in", () => {
    const mid = ndjson([create(), comps([col("root", ["title"])])]);
    expect(decodeSurface(mid, true)?.nodes.size).toBe(1);
    const done = mid + JSON.stringify(comps([text("title", "ok")])) + "\n";
    expect(decodeSurface(done)?.nodes.get("title")).toMatchObject({
      text: "ok",
    });
  });
});

describe("missing refs, cycles, and catalogs", () => {
  it("rejects a missing child reference unless partial", () => {
    const batch = ready([col("root", ["missing"])]);
    expect(() => decodeSurface(batch)).toThrow("tree");
    expect(decodeSurface(batch, true)?.nodes.has("root")).toBe(true);
  });

  it("rejects missing card, tab, and button children", () => {
    expect(() =>
      decodeSurface(ready([{ id: "root", component: "Card", child: "gone" }])),
    ).toThrow("tree");
    expect(() =>
      decodeSurface(
        ready([
          {
            id: "root",
            component: "Tabs",
            tabs: [{ title: "t", child: "gone" }],
          },
        ]),
      ),
    ).toThrow("tree");
  });

  it("rejects cyclic references", () => {
    expect(() => decodeSurface(ready([col("root", ["root"])]))).toThrow("tree");
    expect(() =>
      decodeSurface(
        ready([col("root", ["a"]), col("a", ["b"]), col("b", ["a"])]),
      ),
    ).toThrow("tree");
    expect(() =>
      decodeSurface(ready([{ id: "root", component: "Card", child: "root" }])),
    ).toThrow("tree");
  });

  it("rejects trees deeper than 16 or larger than 256 expanded visits", () => {
    const chain = Array.from({ length: 17 }, (_, i) =>
      i === 16 ? text(`n${i}`) : col(i === 0 ? "root" : `n${i}`, [`n${i + 1}`]),
    );
    expect(() => decodeSurface(ready(chain))).toThrow("tree");

    const wide = [
      col(
        "root",
        Array.from({ length: 16 }, (_, i) => `c${i}`),
      ),
      ...Array.from({ length: 16 }, (_, i) =>
        col(
          `c${i}`,
          Array.from({ length: 16 }, (_, j) => `n${j}`),
        ),
      ),
      ...Array.from({ length: 16 }, (_, i) => text(`n${i}`)),
    ];
    expect(() => decodeSurface(ready(wide))).toThrow("tree");
  });

  it("rejects a wrong or missing catalog id", () => {
    expect(() => decodeSurface([create(sid, "urn:other:ui")])).toThrow();
    expect(() =>
      decodeSurface([{ version: v, createSurface: { surfaceId: sid } }]),
    ).toThrow();
    expect(() =>
      decodeSurface([
        {
          version: "2.0",
          createSurface: { surfaceId: sid, catalogId: catalog },
        },
      ]),
    ).toThrow();
  });

  it("rejects more than 128 stored nodes", () => {
    const nodes = [
      col("root", ["t0"]),
      ...Array.from({ length: 128 }, (_, i) => text(`t${i}`)),
    ];
    expect(() =>
      decodeSurface([
        create(),
        comps(nodes.slice(0, 128)),
        comps(nodes.slice(128)),
      ]),
    ).toThrow("nodes");
  });
});

describe("data binding and paths", () => {
  it("reads and writes nested void model values", () => {
    const model: Model = { user: { name: "Ada" }, "a/b": { "~": 1 } };
    expect(lookup(model, { path: "/user/name" })).toBe("Ada");
    expect(lookup(model, "literal")).toBe("literal");
    expect(lookup(model, { path: "/user/missing" })).toBeUndefined();
    expect(lookup(model, { path: "/a~1b/~0" })).toBe(1);
    expect(put({}, "/user/name", "Ada")).toEqual({ user: { name: "Ada" } });
    expect(
      put({ user: { name: "Ada", keep: true } }, "/user/name", undefined),
    ).toEqual({
      user: { keep: true },
    });
    expect(put({ items: ["a", "b"] }, "/items/0", undefined)).toEqual({
      items: ["b"],
    });
    expect(put({ n: 1 }, "/", undefined)).toEqual({});
    expect(put({}, "/", { k: 1 })).toEqual({ k: 1 });
  });

  it("resolves bound text, table rows, and progress from the surface model", () => {
    const surface = decodeSurface(
      ready(
        [
          col("root", ["title", "grid", "bar"]),
          text("title", { path: "/title" }),
          table("grid", ["name"], { path: "/rows" }),
          {
            id: "bar",
            component: "Progress",
            label: { path: "/title" },
            value: { path: "/n" },
          },
        ],
        { value: { title: "Ada", n: 2, rows: [{ name: "Ada" }] } },
      ),
    );
    expect(
      lookup(
        surface!.model,
        surface!.nodes.get("title") &&
          (surface!.nodes.get("title") as { text: unknown }).text,
      ),
    ).toBe("Ada");
    expect(rows(lookup(surface!.model, { path: "/rows" }))).toEqual([
      { name: "Ada" },
    ]);
    expect(lookup(surface!.model, { path: "/n" })).toBe(2);
  });

  it("rejects invalid paths and prototype keys", () => {
    for (const p of [
      "",
      "title",
      "/title/",
      "//",
      "/__proto__",
      "/prototype/x",
      "/constructor",
      `/${"a".repeat(256)}`,
    ]) {
      expect(() => put({}, p, 1)).toThrow();
      expect(() => decodeSurface(ready([text("root", { path: p })]))).toThrow();
      expect(() =>
        decodeSurface([create(), comps([text("root")]), data(1, p)]),
      ).toThrow();
    }
  });

  it("rejects out-of-range array indexes", () => {
    expect(() => put({ items: ["a"] }, "/items/2", "b")).toThrow("index");
    expect(() => put({ items: ["a"] }, "/items/x", "b")).toThrow("index");
  });

  it("does not treat inherited properties as bound values", () => {
    const model = Object.create({ secret: "no" }) as Model;
    model.ok = "yes";
    expect(lookup(model, { path: "/secret" })).toBeUndefined();
    expect(lookup(model, { path: "/ok" })).toBe("yes");
  });
});
