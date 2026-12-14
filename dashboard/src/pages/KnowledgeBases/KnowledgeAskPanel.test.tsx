import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../components/Markdown", () => ({
  default: ({ content }: { content: string }) => <div>{content}</div>,
}));

import { knowledgeBasesApi } from "../../api/modules/knowledgeBases";
import { KnowledgeAskPanel, formatPassageScore } from "./KnowledgeAskPanel";

const passage = {
  index: 1,
  kb_id: "kb-1",
  doc_id: "doc-1",
  filename: "Guide.html",
  path: "web/Guide.html",
  source_url: "https://example.com/guide",
  ordinal: 2,
  text: "Octop runs cron jobs.",
  score: 0.8123,
};

describe("<KnowledgeAskPanel />", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("asks the base and shows the answer with its passages", async () => {
    const user = userEvent.setup();
    const ask = vi.spyOn(knowledgeBasesApi, "ask").mockResolvedValue({
      answer: "It runs cron jobs [1].",
      model: "provider/chat",
      passages: [passage],
      facts: [],
      reranked: true,
    });
    const onOpenDocument = vi.fn();

    render(
      <KnowledgeAskPanel
        kbId="kb-1"
        defaultK={8}
        onOpenDocument={onOpenDocument}
      />,
    );
    await user.type(
      screen.getByPlaceholderText("knowledgeBases.askPlaceholder"),
      "What runs?",
    );
    await user.click(
      screen.getByRole("button", { name: /knowledgeBases.askSubmit/ }),
    );

    await waitFor(() =>
      expect(screen.getByText("It runs cron jobs [1].")).toBeTruthy(),
    );
    expect(ask).toHaveBeenCalledWith("kb-1", { question: "What runs?" });
    expect(screen.getByText("provider/chat")).toBeTruthy();
    expect(screen.getByText("knowledgeBases.askReranked")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "knowledgeBases.openSourcePage" })
        .getAttribute("href"),
    ).toBe("https://example.com/guide");

    await user.click(screen.getByRole("button", { name: "Guide.html" }));
    expect(onOpenDocument).toHaveBeenCalledWith(passage);
  });

  it("runs a retrieval test without asking a model", async () => {
    const user = userEvent.setup();
    const ask = vi.spyOn(knowledgeBasesApi, "ask");
    const search = vi.spyOn(knowledgeBasesApi, "search").mockResolvedValue({
      passages: [],
      facts: [],
      reranked: false,
    });

    render(<KnowledgeAskPanel kbId="kb-1" />);
    await user.click(screen.getByText("knowledgeBases.askModeSearch"));
    await user.type(
      screen.getByPlaceholderText("knowledgeBases.askPlaceholder"),
      "cron{Enter}",
    );

    await waitFor(() =>
      expect(search).toHaveBeenCalledWith("kb-1", { query: "cron" }),
    );
    expect(ask).not.toHaveBeenCalled();
    expect(
      await screen.findByText("knowledgeBases.askNoPassages"),
    ).toBeTruthy();
  });

  it("formats scores and graph passages", () => {
    expect(formatPassageScore(0.81234)).toBe("0.812");
    expect(formatPassageScore(null)).toBe("—");
  });
});
