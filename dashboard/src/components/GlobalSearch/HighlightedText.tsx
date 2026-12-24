import type { SearchHighlightSpan } from "../../api/modules/threadSearch";
import { splitHighlightParts } from "../../utils/searchHighlight";

export default function HighlightedText({
  text,
  highlights,
}: {
  text: string;
  highlights?: SearchHighlightSpan[] | null;
}) {
  const parts = splitHighlightParts(text, highlights);
  return (
    <>
      {parts.map((part, index) =>
        part.highlighted ? (
          <mark key={index}>{part.text}</mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}
