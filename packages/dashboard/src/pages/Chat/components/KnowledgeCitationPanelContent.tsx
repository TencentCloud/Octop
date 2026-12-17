import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { App, Tooltip } from "@/ui";
import { ArrowDownToLine, ArrowUpToLine, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { knowledgeBasesApi } from "../../../api/modules/knowledgeBases";
import DocumentPreviewCore from "../../../components/DocumentPreviewCore";
import DocumentPreviewLoading from "../../../components/DocumentPreviewLoading";
import Markdown from "../../../components/Markdown";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { apiErrorMessage, isNotFoundApiError } from "../../../utils/apiError";
import { saveBlobAsFile } from "../../../utils/saveBlobAsFile";
import { getDocKind, type DocKind } from "../../../utils/docKind";
import { knowledgeCitationHref } from "../../../utils/knowledgeCitationDisplay";
import {
  isEditableKnowledgeDocument,
  isKnowledgeMarkdownDocument,
  isRichPreviewFilename,
} from "../../../utils/knowledgeDocPreview";
import { stripFrontmatter } from "../../../utils/markdown";
import type { KnowledgeCitation } from "../../../utils/parseKnowledgeCitations";
import { resolveCitationDocument } from "../utils/resolveKnowledgeCitationDocument";

const PANEL_CLASS =
  "box-border flex h-full min-h-0 flex-1 flex-col overflow-hidden p-3";
const CENTERED_CLASS = "flex min-h-0 flex-1 items-center justify-center p-3";
const FILE_MODAL_ICON_BTN_CLASS =
  "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 leading-none text-muted-foreground hover:not-disabled:bg-muted hover:not-disabled:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45";

type PreviewMode = "rich" | "markdown" | "text";

interface KnowledgeCitationPanelContentProps {
  citation: KnowledgeCitation;
  /** Lift toolbar actions into the shared dock shell (active tab only). */
  onActionsChange?: (actions: ReactNode | null) => void;
}

/**
 * Knowledge citation preview body for a chat dock tab (same shell as workspace
 * file tabs opened from “编辑了 N 个文件”).
 */
export default function KnowledgeCitationPanelContent({
  citation,
  onActionsChange,
}: KnowledgeCitationPanelContentProps) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const currentUser = useCurrentUser();
  const currentUserKey = currentUser
    ? `${currentUser.id ?? ""}:${currentUser.username ?? ""}`
    : "";
  const citationKey = `${currentUserKey}:${citation.kbId}:${citation.docId}`;
  const textBodyRef = useRef<HTMLDivElement | null>(null);
  const requestSeqRef = useRef(0);
  const activeCitationKeyRef = useRef(citationKey);
  activeCitationKeyRef.current = citationKey;
  const originalNotFoundKeyRef = useRef<string | null>(null);

  const [mode, setMode] = useState<PreviewMode>("text");
  const [kind, setKind] = useState<DocKind | null>(null);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [filename, setFilename] = useState(citation.filename);
  const [resolvedPath, setResolvedPath] = useState<string | undefined>(
    citation.path,
  );
  const [canDownload, setCanDownload] = useState(false);
  const [richMissingKey, setRichMissingKey] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const richMissing = richMissingKey === citationKey;
  const isRich = mode === "rich" && kind != null && !richMissing;

  const loadTextPreview = useCallback(
    async (c: KnowledgeCitation, isStale: () => boolean) => {
      if (isStale()) return;
      setLoading(true);
      try {
        const asMarkdown = isKnowledgeMarkdownDocument({
          filename: c.filename,
        });
        const editable = isEditableKnowledgeDocument({ filename: c.filename });
        if (asMarkdown || editable) {
          const payload = await knowledgeBasesApi.getTextDocument(
            c.kbId,
            c.docId,
          );
          if (isStale()) return;
          setFilename((prev) => payload.filename || prev || c.filename);
          setText(
            payload.text.trim()
              ? payload.text
              : t("knowledgeBases.previewEmpty"),
          );
          setMode(asMarkdown ? "markdown" : "text");
          return;
        }
        const preview = await knowledgeBasesApi.previewDocument(
          c.kbId,
          c.docId,
        );
        if (isStale()) return;
        setFilename((prev) => preview.filename || prev || c.filename);
        setText(
          preview.text.trim() ? preview.text : t("knowledgeBases.previewEmpty"),
        );
        setMode("text");
      } finally {
        if (!isStale()) {
          setLoading(false);
        }
      }
    },
    [t],
  );

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    if (originalNotFoundKeyRef.current !== citationKey) {
      originalNotFoundKeyRef.current = null;
    }
    const controller = new AbortController();
    const isStale = () =>
      controller.signal.aborted || requestSeqRef.current !== seq;

    if (!citation.kbId || !citation.docId) {
      message.error(t("chat.citationPreviewFailed"));
      setLoadFailed(true);
      setLoading(false);
      setCanDownload(false);
      setRichMissingKey(null);
      return () => {
        if (requestSeqRef.current === seq) {
          requestSeqRef.current += 1;
        }
        controller.abort();
      };
    }

    setLoadFailed(false);
    setText("");
    setFilename(citation.filename);
    setResolvedPath(citation.path);
    setRichMissingKey(null);
    setKind(null);
    setCanDownload(false);
    textBodyRef.current?.scrollTo?.({ top: 0 });

    const hydrateMeta = async () => {
      try {
        const doc = await resolveCitationDocument(
          citation.kbId,
          citation.docId,
          {
            userScope: currentUserKey,
            signal: controller.signal,
          },
        );
        if (isStale() || !doc) return;
        if (doc.path) setResolvedPath(doc.path);
        if (doc.filename) setFilename(doc.filename);
        const originalOk =
          doc.has_original !== false &&
          originalNotFoundKeyRef.current !== citationKey;
        setCanDownload(originalOk);
        if (!originalOk && isRichPreviewFilename(citation.filename)) {
          setRichMissingKey(citationKey);
        }
      } catch {
        // Meta is best-effort; preview can still proceed.
      }
    };
    void hydrateMeta();

    const richKind = getDocKind(citation.filename);
    if (
      richKind &&
      richKind !== "ppt" &&
      richKind !== "doc" &&
      isRichPreviewFilename(citation.filename)
    ) {
      setKind(richKind);
      setMode("rich");
      setLoading(false);
      setCanDownload(true);
      return () => {
        if (requestSeqRef.current === seq) {
          requestSeqRef.current += 1;
        }
        controller.abort();
      };
    }

    setMode("text");
    setLoading(true);
    void loadTextPreview(citation, isStale).catch((error: unknown) => {
      if (isStale()) return;
      message.error(apiErrorMessage(error, t("chat.citationPreviewFailed"), t));
      setLoadFailed(true);
    });

    return () => {
      if (requestSeqRef.current === seq) {
        requestSeqRef.current += 1;
      }
      controller.abort();
    };
  }, [citation, citationKey, currentUserKey, loadTextPreview, message, t]);

  useEffect(() => {
    if (!richMissing) return;
    const seq = requestSeqRef.current;
    let cancelled = false;
    const isStale = () => cancelled || requestSeqRef.current !== seq;
    setCanDownload(false);
    void loadTextPreview(citation, isStale).catch((error: unknown) => {
      if (isStale()) return;
      message.error(apiErrorMessage(error, t("chat.citationPreviewFailed"), t));
      setLoadFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [citation, loadTextPreview, message, richMissing, t]);

  const fetchBlob = useCallback(
    async (
      onProgress?: (loaded: number, total: number) => void,
      signal?: AbortSignal,
    ) => {
      const activeKey = citationKey;
      try {
        const blob = await knowledgeBasesApi.fetchDocumentFile(
          citation.kbId,
          citation.docId,
          "inline",
          onProgress,
          signal,
        );
        if (
          activeCitationKeyRef.current === activeKey &&
          originalNotFoundKeyRef.current !== activeKey
        ) {
          setCanDownload(true);
        }
        return blob;
      } catch (error) {
        if (
          activeCitationKeyRef.current === activeKey &&
          isNotFoundApiError(error)
        ) {
          originalNotFoundKeyRef.current = activeKey;
          setRichMissingKey(activeKey);
          setCanDownload(false);
        }
        throw error;
      }
    },
    [citation.docId, citation.kbId, citationKey],
  );

  const downloadOriginal = useCallback(async () => {
    if (!canDownload) return;
    const activeKey = citationKey;
    try {
      const blob = await knowledgeBasesApi.fetchDocumentFile(
        citation.kbId,
        citation.docId,
        "attachment",
      );
      await saveBlobAsFile(blob, filename || citation.filename || "download");
    } catch (error) {
      if (
        activeCitationKeyRef.current === activeKey &&
        isNotFoundApiError(error)
      ) {
        originalNotFoundKeyRef.current = activeKey;
        setCanDownload(false);
      }
      if (activeCitationKeyRef.current === activeKey) {
        message.error(
          apiErrorMessage(error, t("knowledgeBases.downloadOriginalFailed"), t),
        );
      }
    }
  }, [
    canDownload,
    citation.docId,
    citation.filename,
    citation.kbId,
    citationKey,
    filename,
    message,
    t,
  ]);

  const openInKnowledgeBase = useCallback(() => {
    const hrefCitation =
      resolvedPath && resolvedPath !== citation.path
        ? { ...citation, path: resolvedPath }
        : citation;
    navigate(knowledgeCitationHref(hrefCitation));
  }, [citation, navigate, resolvedPath]);

  const scrollMarkdownTop = () => {
    textBodyRef.current?.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  useLayoutEffect(() => {
    if (!onActionsChange) return;
    const actions = (
      <>
        {canDownload ? (
          <Tooltip title={t("knowledgeBases.downloadOriginal")}>
            <button
              type="button"
              className={FILE_MODAL_ICON_BTN_CLASS}
              onClick={() => void downloadOriginal()}
              aria-label={t("knowledgeBases.downloadOriginal")}
            >
              <ArrowDownToLine size={16} strokeWidth={2} />
            </button>
          </Tooltip>
        ) : null}
        <Tooltip title={t("chat.citationViewInKnowledgeBase")}>
          <button
            type="button"
            className={FILE_MODAL_ICON_BTN_CLASS}
            onClick={openInKnowledgeBase}
            aria-label={t("chat.citationViewInKnowledgeBase")}
          >
            <ExternalLink size={16} strokeWidth={2} />
          </button>
        </Tooltip>
      </>
    );
    onActionsChange(actions);
    return () => onActionsChange(null);
  }, [canDownload, downloadOriginal, onActionsChange, openInKnowledgeBase, t]);

  if (loadFailed) {
    return (
      <div className={CENTERED_CLASS}>
        <span className="text-[13px] text-muted-foreground">
          {t("chat.citationPreviewFailed")}
        </span>
      </div>
    );
  }

  if (loading) {
    return (
      <div className={CENTERED_CLASS}>
        <DocumentPreviewLoading phase="file" />
      </div>
    );
  }

  if (isRich && kind) {
    return (
      <div className={PANEL_CLASS}>
        <div className="flex min-h-0 flex-auto flex-col overflow-hidden rounded-md border border-border bg-background">
          <DocumentPreviewCore
            key={citationKey}
            kind={kind}
            filename={filename || citation.filename || ""}
            fetchBlob={fetchBlob}
            onDownload={canDownload ? () => void downloadOriginal() : undefined}
          />
        </div>
      </div>
    );
  }

  if (mode === "markdown") {
    return (
      <div className={PANEL_CLASS}>
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-none justify-end pb-1.5">
            <Tooltip title={t("chat.citationScrollTop")}>
              <button
                type="button"
                className={FILE_MODAL_ICON_BTN_CLASS}
                onClick={scrollMarkdownTop}
                aria-label={t("chat.citationScrollTop")}
              >
                <ArrowUpToLine size={14} strokeWidth={2} />
              </button>
            </Tooltip>
          </div>
          <div ref={textBodyRef} className="min-h-0 flex-1 overflow-auto">
            <Markdown content={stripFrontmatter(text)} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={PANEL_CLASS}>
      <div ref={textBodyRef} className="min-h-0 flex-1 overflow-auto">
        <pre className="m-0 font-mono text-[13px] leading-normal wrap-break-word whitespace-pre-wrap">
          {text}
        </pre>
      </div>
    </div>
  );
}
