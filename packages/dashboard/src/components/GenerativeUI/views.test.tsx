import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { GenerativeContext, OpenWorkspace } from "./Context";
import View from "./View";
import { splitViews } from "./blocks";
import { previewDocument, readRevisions, saveRevision } from "./artifactSource";
import { catalog } from "./surface";
import { AssistantContent, UserContent } from "./index";

vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ id: 22 }),
}));
vi.mock("@/components/Markdown/LazyMarkdown", () => ({
  default: ({ content }: { content: string }) => <span>{content}</span>,
}));

const demo = {
  title: "Estimate",
  html: "<style>p{color:red}</style><p>Static</p><script>document.title='Ran'</script>",
};
const fence = "```";
const surface = [
  { version: "1.0", createSurface: { surfaceId: "main", catalogId: catalog } },
  {
    version: "1.0",
    updateComponents: {
      surfaceId: "main",
      components: [
        {
          id: "root",
          component: "Column",
          children: ["field", "copy", "submit"],
        },
        {
          id: "field",
          component: "TextField",
          label: "Topic",
          value: { path: "/topic" },
        },
        { id: "copy", component: "Text", text: { path: "/topic" } },
        {
          id: "submit",
          component: "Button",
          child: "title",
          action: {
            event: { name: "confirm", context: { topic: { path: "/topic" } } },
          },
        },
        { id: "title", component: "Text", text: "Continue" },
      ],
    },
  },
  {
    version: "1.0",
    updateDataModel: {
      surfaceId: "main",
      value: { topic: "Early", other: "unrelated" },
    },
  },
];

describe("Assistant output", () => {
  it.each([
    fence + "octop-artifact Trends\n",
    '<octop-artifact title="Trends">',
  ])("shows only a complete inert main while %s streams", async (start) => {
    const prefix =
      start +
      "<style>main{color:teal}</style><main><strong>42 orders</strong></main>";
    const { rerender } = render(
      <AssistantContent content={prefix + "<script>doWork("} isStreaming />,
    );
    const preview = await screen.findByTitle("Trends");
    const doc = preview.getAttribute("srcdoc");
    expect(doc).toContain("42 orders");
    expect(doc).not.toContain("doWork");
    expect(preview).toHaveAttribute("sandbox", "");
    expect(preview.closest("[inert]")).toBeTruthy();
    expect(screen.queryByText("genui.run")).toBeNull();
    rerender(
      <AssistantContent content={prefix + "<script>doWork()"} isStreaming />,
    );
    expect(screen.getByTitle("Trends").getAttribute("srcdoc")).toEqual(doc);
    const close = start.startsWith(fence) ? "\n" + fence : "</octop-artifact>";
    rerender(
      <AssistantContent
        content={prefix + "<script>doWork()</script>" + close}
      />,
    );
    expect(screen.getByTitle("Trends")).toHaveAttribute("sandbox", "");
    fireEvent.click(screen.getByText("genui.run"));
    expect(screen.getByTitle("Trends").getAttribute("srcdoc")).toContain(
      "doWork()",
    );
  });

  it("keeps interrupted markup out of chat and offers a manual repair", async () => {
    const review = vi.fn();
    render(
      <GenerativeContext.Provider
        value={{ review, threadId: "t", agentId: "a" }}
      >
        <AssistantContent
          content={
            "Summary\n" + fence + "octop-artifact Estimate\n<script>unfinished("
          }
        />
      </GenerativeContext.Provider>,
    );
    expect(await screen.findByText("genui.unsupported")).toBeVisible();
    expect(screen.getByText("Summary")).toBeVisible();
    expect(document.body.textContent).not.toContain("unfinished(");
    expect(review).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("genui.repair"));
    expect(review).toHaveBeenCalledWith("genui.repairRequest");
  });

  it("explains script-dependent previews without running or rewriting the source", () => {
    const source =
      "<style>canvas{width:100%}</style><canvas></canvas><script>draw()</script>";
    expect(previewDocument(source, false, "Run <to view>")).toContain(
      "Run &lt;to view&gt;",
    );
    expect(previewDocument(source, true, "Run <to view>")).toContain("draw()");
    const svg = "<svg><circle r='5'/></svg>";
    expect(previewDocument(svg, false, "Nothing here")).toContain("<circle");
    expect(previewDocument(svg, false, "Nothing here")).not.toContain(
      "Nothing here",
    );
  });

  it("inspects exact line values and leaves gaps for missing observations", () => {
    const data = {
      version: "1.0",
      createSurface: {
        surfaceId: "trend",
        catalogId: catalog,
        components: [
          {
            id: "root",
            component: "Chart",
            kind: "line",
            x: "period",
            y: "sales",
            rows: [
              { period: "Mon", sales: 39 },
              { period: "Tue", sales: null },
              { period: "Wed", sales: 43 },
            ],
          },
        ],
      },
    };
    render(<View kind="a2ui" data={data} identity="t" />);
    const slider = screen.getByRole("slider");
    expect(slider).toHaveAttribute("aria-valuetext", "Wed · 43");
    expect(
      screen
        .getByRole("img")
        .querySelector('path[fill="none"]')
        ?.getAttribute("d"),
    ).toMatch(/^M[^L]+M/);
    fireEvent.change(slider, { target: { value: "0" } });
    expect(slider).toHaveAttribute("aria-valuetext", "Mon · 39");
  });

  it("previews a tagged HTML reply only after the closing tag arrives", async () => {
    const prefix = 'Intro\n<octop-artifact type="text/html">\n' + demo.html;
    const { rerender } = render(
      <AssistantContent content={prefix} isStreaming />,
    );
    expect(screen.getByText("genui.building")).toBeVisible();
    expect(screen.queryByTitle("HTML")).toBeNull();
    expect(document.body.textContent).not.toContain("<script>");
    rerender(
      <AssistantContent content={prefix + "\n</octop-artifact>\nEnd"} />,
    );
    const frame = await screen.findByTitle("HTML");
    expect(frame).toHaveAttribute("sandbox", "");
    expect(frame.getAttribute("srcdoc")).toContain("Static");
    expect(frame.getAttribute("srcdoc")).not.toContain("<script>");
    expect(screen.getByText("End")).toBeVisible();
    fireEvent.click(screen.getByText("genui.run"));
    expect(screen.getByTitle("HTML")).toHaveAttribute(
      "sandbox",
      "allow-scripts",
    );
    expect(screen.getByTitle("HTML").getAttribute("srcdoc")).toContain(
      "<script>",
    );
  });
  it("keeps tagged documents separate from ordinary code and Markdown fences", () => {
    const tagged =
      "<octop-artifact title='Budget' type='text/html'><p>Ok</p></octop-artifact>";
    const fenced = fence + "octop-artifact Forecast\n<p>Next</p>\n" + fence;
    expect(splitViews(tagged + " Summary\nNext", false)).toEqual([
      { kind: "artifact", title: "Budget", source: "<p>Ok</p>" },
      { kind: "markdown", source: " Summary\nNext" },
    ]);
    expect(
      splitViews(fenced.replace("octop-artifact", "OCTOP-Artifact"), false),
    ).toEqual([{ kind: "artifact", title: "Forecast", source: "<p>Next</p>" }]);
    expect(splitViews(tagged + "\n" + fenced, false)).toEqual([
      { kind: "artifact", title: "Budget", source: "<p>Ok</p>" },
      { kind: "markdown", source: "\n" },
      { kind: "artifact", title: "Forecast", source: "<p>Next</p>" },
    ]);
    for (const content of [
      fence + "html\n" + tagged + "\n" + fence,
      "Example: " + tagged,
      tagged.replace("text/html", "text/plain"),
      tagged.replace("</octop-artifact>", ""),
      "    " + tagged,
      "<html><script>demo()</script></html>",
    ]) {
      expect(splitViews(content, false)).toEqual([
        { kind: "markdown", source: content },
      ]);
    }
  });
  it("preserves unlabelled HTML, incomplete replies and nested examples as code", () => {
    const nested =
      fence +
      "`md\n" +
      fence +
      "octop-artifact\n<h1>Hi</h1>\n" +
      fence +
      "\n" +
      fence +
      "`";
    for (const content of [
      nested,
      fence + "html\nHi\n" + fence,
      fence + "octop-artifact\nHi",
    ]) {
      expect(splitViews(content, false)).toEqual([
        { kind: "markdown", source: content },
      ]);
    }
  });
  it("does not render an incomplete document and keeps surrounding text", async () => {
    const prefix = "Intro\n" + fence + "octop-artifact Estimate\n" + demo.html;
    const { rerender } = render(
      <AssistantContent content={prefix} isStreaming />,
    );
    expect(screen.queryByTitle(demo.title)).toBeNull();
    rerender(<AssistantContent content={prefix + "\n" + fence + "\nEnd"} />);
    expect(await screen.findByTitle(demo.title)).toHaveAttribute("sandbox", "");
    expect(screen.getByText("Intro")).toBeVisible();
    expect(screen.getByText("End")).toBeVisible();
  });
  it("renders completed JSON lines while streaming and disables actions", () => {
    render(
      <View
        kind="a2ui"
        partial
        data={surface.map((x) => JSON.stringify(x)).join("\n") + "\n{"}
        identity="t"
      />,
    );
    expect(screen.getByText("Early")).toBeVisible();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });
  it("reviews only explicit bindings before routing through chat", () => {
    const review = vi.fn();
    render(
      <GenerativeContext.Provider
        value={{ threadId: "ab", agentId: "e", review }}
      >
        <View kind="a2ui" data={surface} identity="t" />
      </GenerativeContext.Provider>,
    );
    fireEvent.change(screen.getByLabelText("Topic"), {
      target: { value: "Later" },
    });
    expect(screen.getByText("Later")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(review).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "genui.backToForm" }));
    expect(review).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "genui.send" }));
    expect(JSON.parse(review.mock.calls[0][0])).toMatchObject({
      version: "1.0",
      action: {
        name: "confirm",
        sourceComponentId: "submit",
        surfaceId: "main",
        context: { topic: "Later" },
      },
    });
    expect(review.mock.calls[0][0]).not.toContain("unrelated");
  });
  it("uses the supplied fallback on unsupported catalogs", () => {
    render(<View kind="a2ui" data={[]} identity="t" fallback="See report" />);
    expect(screen.getByText("See report")).toBeVisible();
  });
  it("preserves readable week labels and uses the heading as the workspace title", () => {
    const open = vi.fn();
    const report = {
      version: "1.0",
      createSurface: {
        surfaceId: "weekly-report",
        catalogId: catalog,
        components: [
          { id: "root", component: "Column", children: ["heading", "chart"] },
          { id: "heading", component: "Text", text: "社区周报", variant: "h2" },
          {
            id: "chart",
            component: "Chart",
            kind: "bar",
            x: "week",
            y: "total",
            rows: [
              { week: "2026-11-30", total: 57 },
              { week: "2026-12-07", total: 53 },
            ],
          },
        ],
      },
    };
    render(
      <OpenWorkspace.Provider value={open}>
        <View kind="a2ui" data={report} identity="chart" />
      </OpenWorkspace.Provider>,
    );
    expect(screen.getByText("11-30")).toBeVisible();
    expect(screen.getByText("12-07")).toBeVisible();
    expect(screen.getByRole("img")).toHaveTextContent("2026-12-07 · 53");
    fireEvent.click(screen.getByText("genui.expand"));
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({ title: "社区周报" }),
    );
  });
  it("uses the form labels in review and history but submits the original values", async () => {
    const review = vi.fn();
    const data = {
      version: "1.0",
      createSurface: {
        surfaceId: "signup",
        catalogId: catalog,
        components: [
          {
            id: "root",
            component: "Column",
            children: ["title", "job", "training", "send"],
          },
          { id: "title", component: "Text", text: "志愿者报名", variant: "h2" },
          {
            id: "job",
            component: "ChoicePicker",
            label: "岗位",
            value: { path: "/job" },
            options: [{ label: "摄影", value: "photo" }],
          },
          {
            id: "training",
            component: "CheckBox",
            label: "参加培训",
            value: { path: "/training" },
          },
          {
            id: "send",
            component: "Button",
            child: "button",
            action: {
              event: {
                name: "signup_submit",
                context: {
                  role_id: { path: "/job" },
                  consent: { path: "/training" },
                },
              },
            },
          },
          { id: "button", component: "Text", text: "报名" },
        ],
        dataModel: { job: "", training: false },
      },
    };
    const host = { threadId: "thread", agentId: "expert", review };
    const { rerender, container } = render(
      <GenerativeContext.Provider value={host}>
        <View kind="a2ui" data={data} identity="signup" />
      </GenerativeContext.Provider>,
    );
    fireEvent.change(screen.getByLabelText("岗位"), {
      target: { value: "photo" },
    });
    fireEvent.click(screen.getByLabelText("参加培训"));
    fireEvent.click(screen.getByText("报名"));
    const summary = () =>
      Array.from(
        container.querySelectorAll("dl dt, dl dd"),
        (el) => el.textContent,
      );
    expect(summary()).toEqual(["岗位", "摄影", "参加培训", "genui.yes"]);
    fireEvent.click(screen.getByText("genui.backToForm"));
    expect(screen.getByLabelText("岗位")).toHaveValue("photo");
    fireEvent.click(screen.getByLabelText("参加培训"));
    fireEvent.click(screen.getByText("报名"));
    fireEvent.click(screen.getByText("genui.send"));
    const wire = review.mock.calls[0][0];
    expect(JSON.parse(wire).action.context).toEqual({
      role_id: "photo",
      consent: false,
    });
    const messages = [
      {
        id: "original",
        role: "assistant",
        content: fence + "a2ui\n" + JSON.stringify(data) + "\n" + fence,
      },
      { id: "reply", role: "user", content: wire },
    ];
    let copied = "";
    rerender(
      <GenerativeContext.Provider value={{ ...host, messages }}>
        <UserContent id="reply" content={wire}>
          {(receipt) => {
            copied = receipt?.text ?? wire;
            return receipt?.card ?? wire;
          }}
        </UserContent>
      </GenerativeContext.Provider>,
    );
    expect(await screen.findByText("志愿者报名")).toBeVisible();
    expect(summary()).toEqual(["岗位", "摄影", "参加培训", "genui.no"]);
    expect(copied).toContain("摄影");
    expect(copied).not.toContain("signup_submit");
    expect(screen.getByText(wire)).not.toBeVisible();
    fireEvent.click(screen.getByText("genui.details"));
    expect(screen.getByText(wire)).toBeVisible();
    rerender(
      <UserContent id="other" content={wire}>
        {(receipt) => receipt?.card ?? wire}
      </UserContent>,
    );
    expect(screen.getByText(wire)).toBeVisible();
  });
});

describe("Artifacts", () => {
  it("renders script-free previews and constrains user initiated execution", () => {
    const html =
      '<meta http-equiv="refresh" content="1"><base href="/"><a href="/test">Demo</a>' +
      demo.html;
    const staticDoc = previewDocument(html, false);
    expect(staticDoc).toContain("Static");
    expect(staticDoc).not.toContain("<script");
    expect(staticDoc).not.toContain("href=");
    const running = previewDocument(html, true);
    expect(running).toContain("<script>");
    expect(running).toContain("connect-src 'none'");
    expect(running).toContain("form-action 'none'");
    expect(running).not.toContain("refresh");
  });
  it("resizes the running view in place without resetting the frame", () => {
    render(<View kind="artifact" data={demo} identity="m" />);
    fireEvent.click(screen.getByRole("button", { name: "genui.run" }));
    const frame = screen.getByTitle(demo.title);
    const height = frame.className;
    fireEvent.click(screen.getByRole("button", { name: "genui.growPreview" }));
    expect(screen.getByTitle(demo.title)).toBe(frame);
    expect(frame.className).not.toBe(height);
    fireEvent.click(
      screen.getByRole("button", { name: "genui.collapsePreview" }),
    );
    expect(screen.getByTitle(demo.title)).toBe(frame);
    expect(frame.className).toBe(height);
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  });
  it("launches only after Run, stops on edit and replays the edit without running", () => {
    const element = (
      <GenerativeContext.Provider value={{ threadId: "abc", agentId: "a" }}>
        <View kind="artifact" data={demo} identity="m" />
      </GenerativeContext.Provider>
    );
    const { unmount } = render(element);
    expect(screen.getByTitle(demo.title)).toHaveAttribute("sandbox", "");
    fireEvent.click(screen.getByRole("button", { name: "genui.run" }));
    expect(screen.getByTitle(demo.title)).toHaveAttribute(
      "sandbox",
      "allow-scripts",
    );
    fireEvent.click(screen.getByRole("button", { name: "genui.source" }));
    expect(screen.queryByTitle(demo.title)).toBeNull();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "<p>edited</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "genui.save" }));
    unmount();
    render(element);
    expect(screen.getByTitle(demo.title)).toHaveAttribute("sandbox", "");
    expect(screen.getByTitle(demo.title).getAttribute("srcdoc")).toContain(
      "edited",
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "0" } });
    expect(screen.getByTitle(demo.title).getAttribute("srcdoc")).toContain(
      "Static",
    );
  });
  it("bounds stored edits and matches the exact original", () => {
    let history = ["start"];
    for (let i = 0; i < 12; i++)
      history = saveRevision("versions", history, String(i));
    expect(history).toHaveLength(11);
    expect(readRevisions("versions", "start")).toEqual(history);
    expect(readRevisions("versions", "different")).toEqual(["different"]);
    expect(readRevisions("another", "start")).toEqual(["start"]);
  });
});

it("keeps edits for separate replies at the same position in one thread", () => {
  const renderDoc = (html: string) => (
    <GenerativeContext.Provider value={{ threadId: "versions", agentId: "a" }}>
      <View kind="artifact" identity="0" data={{ title: "Examples", html }} />
    </GenerativeContext.Provider>
  );
  const { rerender } = render(renderDoc("First"));
  for (const source of ["First", "Second"]) {
    rerender(renderDoc(source));
    fireEvent.click(screen.getByRole("button", { name: "genui.source" }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: source + " edit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "genui.save" }));
  }
  rerender(renderDoc("First"));
  expect(screen.getByTitle("Examples").getAttribute("srcdoc")).toContain(
    "First edit",
  );
});

it("renders a compact standard catalog message with v1 bindings", () => {
  const data = {
    version: "1.0",
    createSurface: {
      surfaceId: "demo",
      catalogId:
        "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
      components: [
        { id: "root", component: "Text", text: { "@path": "/title" } },
      ],
      dataModel: { title: "Quarterly report" },
    },
  };
  render(<View kind="a2ui" data={data} identity="t" />);
  expect(screen.getByText("Quarterly report")).toBeVisible();
});

it("sorts the table locally and displays the other tab without a turn", () => {
  const data = {
    version: "1.0",
    createSurface: {
      surfaceId: "tabs",
      catalogId: catalog,
      components: [
        {
          id: "root",
          component: "Tabs",
          tabs: [
            { title: "Rows", child: "table" },
            { title: "Trend", child: "chart" },
          ],
        },
        {
          id: "table",
          component: "Table",
          columns: ["month", "total"],
          rows: { "@path": "/rows" },
        },
        {
          id: "chart",
          component: "Chart",
          kind: "line",
          x: "month",
          y: "total",
          rows: { "@path": "/rows" },
        },
      ],
      dataModel: {
        rows: [
          { month: "May", total: 40 },
          { month: "June", total: 5 },
        ],
      },
    },
  };
  render(<View kind="a2ui" data={data} identity="t" />);
  fireEvent.click(screen.getByRole("button", { name: "total" }));
  expect(screen.getAllByRole("cell")[0]).toHaveTextContent("June");
  fireEvent.click(screen.getByText("Trend"));
  expect(screen.getByRole("img", { name: "total" })).toBeVisible();
});

it("replaces a partial surface with the final data and keeps read-only replies inert", () => {
  const { rerender } = render(
    <View
      kind="a2ui"
      partial
      data={
        surface
          .slice(0, 2)
          .map((x) => JSON.stringify(x))
          .join("\n") + "\n"
      }
      identity="s"
    />,
  );
  expect(screen.getByLabelText("Topic")).toHaveValue("");
  expect(screen.getByLabelText("Topic")).toBeDisabled();
  rerender(<View kind="a2ui" data={surface} identity="s" />);
  expect(screen.getByLabelText("Topic")).toHaveValue("Early");
  expect(screen.getByText("genui.readOnly")).toBeVisible();
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
});

it("registers the two renderer IDs and accepts a tool result with offloaded UI data", async () => {
  const { ensureBuiltinToolRenderers } =
    await import("@/plugins/toolRenderers/ensureBuiltins");
  const { resolveToolRenderer } =
    await import("@/plugins/toolRenderers/registry");
  const { parseOctopToolOutput, resolvePluginUiData } =
    await import("@/plugins/toolRenderers/parseToolOutput");
  const { builtinPluginHost } = await import("@/plugins/toolRenderers/host");
  ensureBuiltinToolRenderers();
  for (const renderer of ["artifact", "a2ui"]) {
    const output = JSON.stringify({
      octop_ui: { renderer, version: 1 },
      data_ref: "artifact",
      text: "Fallback",
    });
    const parsed = parseOctopToolOutput(output);
    const entry = resolveToolRenderer({ parsed });
    expect(entry?.pluginId).toBe("builtin");
    const Tool = entry!.component;
    const data = resolvePluginUiData(
      parsed,
      renderer === "artifact" ? demo : surface,
      output,
    );
    const { unmount } = render(
      <Tool
        pluginId="builtin"
        toolName="demo"
        host={builtinPluginHost}
        data={data}
        args={{}}
        status="done"
        callId="call"
        isStreaming={false}
        textFallback={parsed.text}
      />,
    );
    if (renderer === "artifact")
      expect(await screen.findByTitle("Estimate")).toHaveAttribute(
        "sandbox",
        "",
      );
    else expect(await screen.findByLabelText("Topic")).toHaveValue("Early");
    unmount();
  }
});
