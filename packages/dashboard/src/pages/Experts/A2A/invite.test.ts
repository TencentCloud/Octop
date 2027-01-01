import { describe, it, expect } from "vitest";
import { collaborationDraft, invitation, inviteUrl } from "./invite";

const address = "https://example.org/a2a/agent-1/" + "a".repeat(32);
const code = "b".repeat(43);
const link = inviteUrl(address, code);

describe("expert invitation", () => {
  it("only keeps the code in the fragment", () => {
    expect(new URL(link).pathname).toEqual("/join-expert");
    expect(invitation(link)).toEqual({ url: address, code });
    for (const bad of [
      link.slice(0, -1),
      link.replace("https", "http"),
      link.replace("example", "u@example"),
      link.replace("#", "?token=1#"),
    ]) {
      expect(invitation(bad)).toBeUndefined();
    }
  });
  it("intercepts invitation codes even after an unrelated URL", () => {
    expect(
      collaborationDraft("https://docs.example/ 请添加 " + link + "。", "")
        ?.draft,
    ).toEqual({ address: link });
  });
  it("creates a limited draft for review and ignores ordinary messages", () => {
    const draft = collaborationDraft(
      "帮我把这个专家分享给设计组，有效期七天，只允许分析报表",
      "a",
    );
    expect(draft?.draft).toMatchObject({
      label: "设计组",
      days: 7,
      mode: "skills",
    });
    expect(collaborationDraft("把文章分享给同事", "a")).toBeUndefined();
    expect(collaborationDraft("不要把专家分享给他", "a")).toBeUndefined();
    expect(
      collaborationDraft("share my expert with Li, 30 days, chat only", "a")
        ?.draft,
    ).toMatchObject({ label: "Li", days: 30, mode: "chat" });
  });
});
