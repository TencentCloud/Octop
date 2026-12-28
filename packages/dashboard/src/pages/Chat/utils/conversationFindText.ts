import { layoutAssistantTurnHitl } from "./layoutAssistantTurnHitl";
import { splitAssistantTurn } from "./messageContent";
import type { MessageGroup } from "./messageGrouping";

// Approximate unmounted Markdown. Mounted rows use the actual rendered text.
function answerText(markdown: string): string {
  return markdown
    .split(/^ {0,3}(?:`{3,}|~{3,})[^\n]*\n?/gm)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/^ {0,3}(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, "")
            .replace(/!?\[([^\][\n]*)\]\([^\n)]*\)/g, (link, label) =>
              link.startsWith("!") ? "" : label,
            )
            .replace(/(`|\*{1,3}|__|~~)([^`*~\n]+?)\1/g, "$2"),
    )
    .join("");
}

export function conversationFindText({ messages }: MessageGroup): string {
  if (messages[0]?.role === "user") return messages[0].content;
  const { segments, trailingMessages } = layoutAssistantTurnHitl(messages);
  const joinAnswerFragments = messages.some((m) => m.status === "streaming");
  return [...segments.map((s) => s.processMessages), trailingMessages]
    .map((turn) => {
      const { answerMessage } = splitAssistantTurn(
        turn.filter((m) => m.role === "assistant" || m.toolData),
        { joinAnswerFragments },
      );
      return answerMessage ? answerText(answerMessage.content) : "";
    })
    .filter(Boolean)
    .join("\n");
}
