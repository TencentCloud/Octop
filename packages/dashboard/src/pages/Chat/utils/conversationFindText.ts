import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { countFindMatches } from "@/utils/domSearchHighlight";
import { layoutAssistantTurnHitl } from "./layoutAssistantTurnHitl";
import { splitAssistantTurn } from "./messageContent";
import type { MessageGroup } from "./messageGrouping";

// Match the renderer's Markdown grammar without mounting offscreen messages.
const parser = unified().use(remarkParse).use(remarkGfm);

function visibleText(node: Nodes): string {
  if ("value" in node) return node.value;
  if (node.type === "break") return "\n";
  if (!("children" in node)) return "";
  // Match findTextRanges: join inline spans, separate blocks and table cells.
  const block = [
    "root",
    "blockquote",
    "list",
    "listItem",
    "table",
    "tableRow",
    "footnoteDefinition",
  ].includes(node.type);
  return node.children.map(visibleText).join(block ? "\n" : "");
}

function answerText(markdown: string): string {
  // Plain one-line replies need no parsing.
  if (!/[\\\r\n`*_~[&<>]|^(?:[#>+-]|\d+[.)])/.test(markdown)) return markdown;
  return visibleText(parser.parse(markdown));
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

// Pagination and streaming rebuild group wrappers. Cache the visible text
// across queries, invalidating it if any message in the group changes.
export function createConversationCounter() {
  type Messages = MessageGroup["messages"];
  const cache = new WeakMap<
    Messages[number],
    {
      messages: Messages;
      text?: string;
      query?: string;
      count: number;
    }
  >();
  return (
    group: MessageGroup,
    query: string,
    rendered?: number,
    shouldYield?: () => boolean,
  ) => {
    const { messages } = group;
    let entry = cache.get(messages[0]);
    const previous = entry?.messages;
    if (
      !entry ||
      previous?.length !== messages.length ||
      messages.some((message, i) => previous[i] !== message)
    ) {
      entry = { messages, count: 0 };
      cache.set(messages[0], entry);
    }
    if (rendered !== undefined) entry.count = rendered;
    else if (entry.query !== query) {
      if (entry.text === undefined && shouldYield?.()) return undefined;
      entry.text ??= conversationFindText(group);
      entry.count = countFindMatches(entry.text, query);
    }
    entry.query = query;
    return entry.count;
  };
}
