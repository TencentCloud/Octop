import { uniqBy } from "es-toolkit";
import { parseKnowledgeCitations } from "./parseKnowledgeCitations";
import type { KnowledgeCitation } from "./parseKnowledgeCitations";
import type { AssistantTurnSplit } from "../pages/Chat/utils/messageContent";

export type { KnowledgeCitation };

/** Collect unique knowledge citations from tool results in an assistant turn. */
export function collectTurnKnowledgeCitations(
  split: AssistantTurnSplit,
): KnowledgeCitation[] {
  return uniqBy(
    (split?.tools ?? [])
      .filter((msg) => msg.toolData?.name === "search_knowledge")
      .flatMap(
        (msg) => parseKnowledgeCitations(msg.toolData?.output).citations,
      ),
    (citation) => citation.docId,
  );
}
