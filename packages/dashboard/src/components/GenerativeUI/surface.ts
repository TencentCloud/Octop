import { z } from "zod";

export const catalog = "urn:octop:ui:1";
export const maxSource = 256 * 1024;
const id = z.string().min(1).max(128);
const path = z
  .string()
  .max(256)
  .regex(/^\/(?:[^/]+(?:\/[^/]+)*)?$/)
  .refine((s) =>
    s
      .split("/")
      .every((k) => !["__proto__", "prototype", "constructor"].includes(k)),
  );
const pointer = path.refine((p) => p !== "/");
const binding = z.union([
  z
    .object({ "@path": pointer })
    .strict()
    .transform((b) => ({ path: b["@path"] })),
  z.object({ path: pointer }).strict(),
]);
const text = z.union([z.string(), binding]);
const children = z.array(id).max(64);
const event = z
  .object({
    name: id,
    context: z
      .record(z.string(), z.union([text, z.boolean(), z.number()]))
      .optional(),
  })
  .strict();

const base = z.object({
  id,
  visibleWhen: z
    .object({
      value: binding,
      equals: z.union([z.string(), z.boolean(), z.number()]),
    })
    .optional(),
});
const control = base.extend({ required: z.boolean().optional() });
const operand = z.union([z.number(), binding]);
const calculation = z.object({
  op: z.enum(["add", "subtract", "multiply", "divide"]),
  left: operand,
  right: operand,
});
const items = z
  .array(
    z.record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean(), z.null()]),
    ),
  )
  .max(500);
const timeline = z
  .array(z.object({ title: text, detail: text.optional() }))
  .max(64);
const component = z.discriminatedUnion("component", [
  base.extend({
    component: z.enum([
      "Map",
      "Calendar",
      "Kanban",
      "Gantt",
      "Tree",
      "Graph",
      "Repeater",
    ]),
    rows: z.union([items, binding]),
  }),
  base.extend({ component: z.enum(["Row", "Column", "List"]), children }),
  base.extend({ component: z.literal("Card"), child: id }),
  base.extend({
    component: z.literal("Text"),
    text,
    variant: z
      .enum(["h1", "h2", "h3", "h4", "h5", "body", "caption"])
      .optional(),
  }),
  base.extend({
    component: z.literal("Metric"),
    label: text,
    value: z.union([z.number(), text, calculation]),
    detail: text.optional(),
  }),
  base.extend({ component: z.literal("Callout"), title: text, text }),
  base.extend({ component: z.literal("Accordion"), title: text, child: id }),
  control.extend({
    component: z.literal("MultiSelect"),
    label: text,
    value: binding,
    options: z.array(z.object({ label: text, value: z.string() })).max(64),
  }),
  base.extend({ component: z.literal("Divider") }),
  base.extend({
    component: z.literal("Tabs"),
    steps: z.boolean().optional(),
    tabs: z
      .array(z.object({ title: text, child: id }))
      .min(1)
      .max(12),
  }),
  base.extend({
    component: z.literal("Button"),
    child: id,
    action: z.object({ event }).strict(),
  }),
  control.extend({
    component: z.literal("TextField"),
    format: z.enum(["email", "number", "text"]).optional(),
    label: text,
    value: binding,
  }),
  control.extend({
    component: z.literal("CheckBox"),
    label: text,
    value: binding,
  }),
  base.extend({
    component: z.literal("Slider"),
    label: text,
    value: binding,
    min: z.number().optional(),
    max: z.number().optional(),
  }),
  control.extend({
    component: z.literal("ChoicePicker"),
    label: text,
    value: binding,
    options: z.array(z.object({ label: text, value: z.string() })).max(64),
  }),
  control.extend({
    component: z.literal("DateTimeInput"),
    label: text,
    value: binding,
    enableDate: z.boolean().optional(),
    enableTime: z.boolean().optional(),
  }),
  base.extend({
    component: z.literal("Progress"),
    label: text,
    value: z.union([z.number(), binding]),
  }),
  base.extend({
    component: z.literal("Table"),
    columns: z
      .array(
        z.union([
          id,
          z
            .object({ name: id })
            .strict()
            .transform((c) => c.name),
        ]),
      )
      .min(1)
      .max(16),
    rows: z.union([items, binding]),
  }),
  base.extend({
    component: z.literal("Chart"),
    kind: z.enum(["bar", "line"]),
    x: id,
    y: id,
    rows: z.union([items, binding]),
  }),
  base.extend({
    component: z.literal("Timeline"),
    items: z.union([timeline, binding]),
  }),
]);
export type Component = z.infer<typeof component>;
export type Model = Record<string, unknown>;
export type Surface = {
  id: string;
  nodes: Map<string, Component>;
  model: Model;
  degraded?: boolean;
};
const envelope = z.object({ version: z.literal("1.0") });
const update = z.object({ surfaceId: id });
const basicCatalog =
  "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";
const components = z.array(component).max(128);
const message = z.union([
  envelope
    .extend({
      createSurface: update.extend({
        catalogId: z.enum([catalog, basicCatalog]),
        components: components.optional(),
        dataModel: z.record(z.string(), z.unknown()).optional(),
      }),
    })
    .strict(),
  envelope
    .extend({
      updateComponents: update.extend({
        components,
      }),
    })
    .strict(),
  envelope
    .extend({
      updateDataModel: update.extend({
        path: path.optional(),
        value: z.unknown().optional(),
      }),
    })
    .strict(),
  envelope.extend({ deleteSurface: update }).strict(),
]);
function parts(p: string) {
  return p === "/"
    ? []
    : p
        .slice(1)
        .split("/")
        .map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~"));
}
export function lookup(model: Model, value: unknown): unknown {
  if (value && typeof value === "object" && "op" in value) {
    const formula = calculation.safeParse(value);
    if (!formula.success) return undefined;
    const number = (input: z.infer<typeof operand>) => {
      const v = lookup(model, input);
      return typeof v === "number" || (typeof v === "string" && v.trim())
        ? Number(v)
        : NaN;
    };
    const { op, left, right } = formula.data;
    const a = number(left),
      b = number(right);
    const result = {
      add: a + b,
      subtract: a - b,
      multiply: a * b,
      divide: a / b,
    }[op];
    return Number.isFinite(result) ? Number(result.toPrecision(12)) : "—";
  }
  if (
    !value ||
    typeof value !== "object" ||
    !("path" in value) ||
    typeof value.path !== "string"
  )
    return value;
  return parts(value.path).reduce<unknown>(
    (v, key) =>
      v && typeof v === "object" && Object.prototype.hasOwnProperty.call(v, key)
        ? (v as Model)[key]
        : undefined,
    model,
  );
}
export function put(model: Model, p: string, value: unknown): Model {
  const keys = parts(path.parse(p));
  if (!keys.length)
    return value === undefined
      ? {}
      : z.record(z.string(), z.unknown()).parse(value);
  const write = (obj: unknown, index: number): Model => {
    const key = keys[index];
    const out: Model = Array.isArray(obj)
      ? Object.assign([...obj], {} as Model)
      : { ...(obj && typeof obj === "object" ? obj : {}) };
    if (
      Array.isArray(out) &&
      (!/^(0|[1-9]\d*)$/.test(key) || Number(key) > out.length)
    )
      throw Error("index");
    if (index < keys.length - 1) out[key] = write(out[key], index + 1);
    else if (value !== undefined) out[key] = value;
    else if (Array.isArray(out)) out.splice(Number(key), 1);
    else delete out[key];
    return out;
  };
  return write(model, 0);
}

// Bound the expanded tree as well as its wire representation. Shared references
// can otherwise create a very large view from a short list of nodes.
function checkTree(nodes: Map<string, Component>, partial: boolean) {
  const ancestors = new Set<string>();
  let remaining = 256;
  function visit(key: string) {
    const node = nodes.get(key);
    if (!node && partial) return;
    if (!node || ancestors.has(key) || ancestors.size >= 16 || --remaining < 0)
      throw Error("tree");
    ancestors.add(key);
    if ("children" in node) node.children.forEach(visit);
    if (
      node.component === "Button" &&
      !partial &&
      nodes.get(node.child)?.component !== "Text"
    )
      throw Error("button");
    if ("child" in node) visit(node.child);
    if ("tabs" in node) node.tabs.forEach((t) => visit(t.child));
    ancestors.delete(key);
  }
  visit("root");
}
// Only remove trailing separators outside quoted strings, once per finished response.
export function cleanJSON(input: string) {
  const clean = input.replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[\]}])/g, (match) =>
    match === "," ? "" : match,
  );
  // Reorder only a complete suffix of closers. Never synthesize missing data.
  return clean
    .split("\n")
    .map((line) => {
      const stack: string[] = [];
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted && c === "\\") {
          i++;
          continue;
        }
        if (c === '"') {
          quoted = !quoted;
          continue;
        }
        if (quoted) continue;
        if (c === "{" || c === "[") stack.push(c === "{" ? "}" : "]");
        if (c !== "}" && c !== "]") continue;
        if (stack.at(-1) === c) {
          stack.pop();
          continue;
        }
        const tail = line.slice(i).replace(/\s/g, "");
        if (stack.length > 64 || stack.length !== tail.length) return line;
        if ([...tail].sort().join("") !== [...stack].sort().join(""))
          return line;
        return line.slice(0, i) + stack.reverse().join("");
      }
      return line;
    })
    .join("\n");
}
export function timelineItems(value: unknown) {
  const parsed = timeline.safeParse(value);
  return parsed.success ? parsed.data : [];
}
export function surfaceHeading(surface: Surface, model = surface.model) {
  for (const node of surface.nodes.values()) {
    if (node.component !== "Text" || !node.variant?.startsWith("h")) continue;
    const title = lookup(model, node.text);
    if (typeof title === "string" && title.trim()) return title.trim();
  }
  return "";
}

export function snapshot(surface: Surface, model: Model) {
  return JSON.stringify({
    version: "1.0",
    createSurface: {
      surfaceId: surface.id,
      catalogId: catalog,
      components: Array.from(surface.nodes.values()),
      dataModel: model,
    },
  });
}
export function decodeSurface(
  raw: unknown,
  partial = false,
  recover = false,
  initial?: Surface,
): Surface | null {
  if ((typeof raw === "string" ? raw : JSON.stringify(raw)).length > maxSource)
    throw Error("size");
  let batch =
    raw && typeof raw === "object" && !Array.isArray(raw) ? [raw] : raw;
  if (typeof raw === "string") {
    const input = recover && !partial ? cleanJSON(raw) : raw;
    if (partial)
      batch = input
        .slice(0, raw.lastIndexOf("\n") + 1)
        .split("\n")
        .filter((s) => s.trim())
        .map((s) => JSON.parse(s));
    else {
      try {
        const one = JSON.parse(input);
        batch = Array.isArray(one) ? one : [one];
      } catch {
        batch = input
          .split("\n")
          .filter((s) => s.trim())
          .map((s) => JSON.parse(s));
      }
    }
  }
  if (
    !Array.isArray(batch) ||
    batch.length > 128 ||
    (!partial && !batch.length)
  )
    throw Error("batch");
  let surface: Surface | null = initial
    ? { ...initial, nodes: new Map(initial.nodes) }
    : null;
  for (const item of batch) {
    let degraded = false;
    let candidate = item;
    if (recover && !partial && item) {
      const key = item.createSurface ? "createSurface" : "updateComponents";
      const body = item[key];
      if (Array.isArray(body?.components) && body.components.length <= 128) {
        const safe = body.components.map((n: unknown) => {
          if (
            !n ||
            typeof n !== "object" ||
            !("id" in n) ||
            n.id === "root" ||
            component.safeParse(n).success
          )
            return n;
          degraded = true;
          return { component: "Text", id: n.id, text: "…", variant: "caption" };
        });
        candidate = { ...item, [key]: { ...body, components: safe } };
      }
    }
    const m = message.parse(candidate);
    if ("createSurface" in m) {
      if (surface) throw Error("duplicate");
      const init = m.createSurface;
      surface = {
        id: init.surfaceId,
        nodes: new Map(),
        model: init.dataModel ?? {},
      };
      for (const node of init.components ?? [])
        surface.nodes.set(node.id, node);
    } else if ("deleteSurface" in m) {
      if (surface?.id === m.deleteSurface.surfaceId) surface = null;
    } else if ("updateComponents" in m) {
      if (!surface || surface.id !== m.updateComponents.surfaceId)
        throw Error("surface");
      for (const n of m.updateComponents.components) surface.nodes.set(n.id, n);
      if (surface.nodes.size > 128) throw Error("nodes");
    } else {
      const u = m.updateDataModel;
      if (!surface || surface.id !== u.surfaceId) throw Error("surface");
      surface.model = put(surface.model, u.path ?? "/", u.value);
    }
    if (surface && degraded) surface.degraded = true;
  }
  if (surface) {
    checkTree(surface.nodes, partial);
    for (const node of surface.nodes.values()) {
      if (node.component === "Timeline" && !partial)
        timeline.parse(lookup(surface.model, node.items));
      if (
        "value" in node &&
        typeof node.value === "object" &&
        node.component !== "Progress" &&
        node.component !== "Metric"
      ) {
        put(surface.model, node.value.path, null);
      }
    }
  }
  if (initial && surface && snapshot(surface, surface.model).length > maxSource)
    throw Error("size");
  return surface;
}
export function rows(value: unknown) {
  const parsed = items.safeParse(value);
  return parsed.success ? parsed.data : [];
}
