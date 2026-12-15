import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { KnowledgeBase } from "../../../api/modules/knowledgeBases";
import ChatInputPreviewBar from "./ChatInputPreviewBar";
import KnowledgePickerPopover from "./KnowledgePickerPopover";
import MentionPickerMenu from "./MentionPickerMenu";
import UserMessageComposerTags from "./UserMessageComposerTags";

const portrait = "https://cdn.example/portrait.png";

function knowledgeBase(overrides: Partial<KnowledgeBase> = {}): KnowledgeBase {
  return {
    id: "kb1",
    owner_user_id: 1,
    name: "手册",
    description: "",
    default_open: false,
    shared: false,
    icon_name: "atom",
    icon_url: portrait,
    embedding_model: "",
    embedding_dim: 0,
    doc_count: 0,
    max_documents: 1,
    created_at: 0,
    updated_at: 0,
    ...overrides,
  };
}

function portraitSrc(): string | null {
  return document.querySelector("img")?.getAttribute("src") ?? null;
}

describe("chat composer resource icons", () => {
  it("uses the knowledge base portrait on the picker, chip, and history tag", () => {
    const base = knowledgeBase();
    const picker = render(
      <MemoryRouter>
        <KnowledgePickerPopover
          knowledgeBases={[base]}
          selectedKnowledgeBaseIds={["kb1"]}
          onKnowledgeBaseIdsChange={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(portraitSrc()).toBe(portrait);
    picker.unmount();

    const chip = render(
      <ChatInputPreviewBar
        attachments={[]}
        uploading={false}
        selectedConnectors={[]}
        selectedKnowledgeBaseIds={["kb1"]}
        availableKnowledgeBases={[base]}
        onRemoveAttachment={vi.fn()}
        onKnowledgeBaseIdsChange={vi.fn()}
      />,
    );
    expect(portraitSrc()).toBe(portrait);
    chip.unmount();

    render(
      <UserMessageComposerTags
        context={{ knowledgeBaseIds: ["kb1"] }}
        lookups={{ knowledgeBases: [base] }}
      />,
    );
    expect(portraitSrc()).toBe(portrait);
  });

  it("keeps the chosen knowledge icon when the base has no portrait", () => {
    render(
      <MemoryRouter>
        <KnowledgePickerPopover
          knowledgeBases={[knowledgeBase({ icon_url: "" })]}
          selectedKnowledgeBaseIds={["kb1"]}
          onKnowledgeBaseIdsChange={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("svg")).toBeTruthy();
  });

  it("uses a custom connector avatar on the selected chip and mention row", () => {
    const connector = {
      mcp_server_name: "mine",
      label: "Mine",
      kind: "custom-mcp",
      avatar_url: portrait,
      avatar_icon: "plug",
    };
    const chip = render(
      <ChatInputPreviewBar
        attachments={[]}
        uploading={false}
        selectedConnectors={["mine"]}
        selectedKnowledgeBaseIds={[]}
        availableConnectors={[connector]}
        onRemoveAttachment={vi.fn()}
        onConnectorsChange={vi.fn()}
      />,
    );
    expect(portraitSrc()).toBe(portrait);
    chip.unmount();

    render(
      <MentionPickerMenu
        items={[{ kind: "connector", name: "mine", label: "Mine" }]}
        query=""
        connectors={[connector]}
        activeIndex={0}
        onSelect={vi.fn()}
        onHover={vi.fn()}
      />,
    );
    expect(portraitSrc()).toBe(portrait);
  });
});
