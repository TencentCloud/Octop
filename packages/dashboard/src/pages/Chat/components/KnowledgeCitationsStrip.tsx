import { useLayoutEffect, useRef, useState } from "react";
import { Tooltip } from "@/ui";
import { FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KnowledgeCitation } from "../../../utils/parseKnowledgeCitations";
import {
  knowledgeCitationHasNestedPath,
  knowledgeCitationTooltip,
} from "../../../utils/knowledgeCitationDisplay";
import { useChatFilePreview } from "../ChatFilePreviewContext";

function isOverflowing(el: HTMLElement | null): boolean {
  if (!el) return false;
  return el.scrollWidth - el.clientWidth > 1;
}

function KnowledgeCitationChip({
  citation,
  onOpen,
}: {
  citation: KnowledgeCitation;
  onOpen: () => void;
}) {
  const nameRef = useRef<HTMLSpanElement>(null);
  const kbRef = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      setTruncated(
        isOverflowing(nameRef.current) || isOverflowing(kbRef.current),
      );
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [citation.filename, citation.kbName, citation.path]);

  const showTooltip = knowledgeCitationHasNestedPath(citation) || truncated;
  const tip = knowledgeCitationTooltip(citation);

  // Span wrapper keeps Tooltip + keyboard focus on the real <button>.
  const button = (
    <span className="inline-flex max-w-full">
      <button
        type="button"
        className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-[12px] leading-[1.4] text-muted-foreground hover:border-[color-mix(in_srgb,var(--primary)_38%,transparent)] hover:text-primary focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
        onClick={onOpen}
      >
        <FileText size={13} strokeWidth={2} aria-hidden />
        <span
          ref={nameRef}
          className="min-w-0 max-w-[14rem] overflow-hidden text-ellipsis whitespace-nowrap"
        >
          {citation.filename}
        </span>
        {citation.kbName ? (
          <span
            ref={kbRef}
            className="min-w-0 max-w-[8rem] shrink overflow-hidden text-ellipsis whitespace-nowrap text-muted-foreground"
          >
            {citation.kbName}
          </span>
        ) : null}
      </button>
    </span>
  );

  if (!showTooltip) return button;

  return (
    <Tooltip title={tip} mouseEnterDelay={0.35}>
      {button}
    </Tooltip>
  );
}

export function KnowledgeCitationsStrip({
  citations,
}: {
  citations: KnowledgeCitation[];
}) {
  const { t } = useTranslation();
  const filePreview = useChatFilePreview();

  if (citations.length === 0) return null;

  return (
    <div
      className="flex min-w-0 flex-col gap-1.5"
      aria-label={t("chat.citations")}
    >
      <div className="text-[12px] font-medium text-muted-foreground">
        {t("chat.citations")}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {citations.map((citation) => (
          <KnowledgeCitationChip
            key={citation.docId}
            citation={citation}
            onOpen={() => filePreview?.openKnowledgeCitation(citation)}
          />
        ))}
      </div>
    </div>
  );
}
