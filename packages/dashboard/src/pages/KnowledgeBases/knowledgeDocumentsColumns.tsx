import type { ReactNode } from "react";
import { Tag, Tooltip, type ColumnsType } from "@octop/ui";
import type { TFunction } from "i18next";
import type { KnowledgeDocument } from "@/api/modules/knowledgeBases";
import { OctopCardChips } from "@/components/OctopCard";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import { DocumentPath } from "./KnowledgeDocumentCard";
import { knowledgeBasename } from "./knowledgeFolder";
import {
  DocumentFormatIcon,
  TABLE_ACTIONS_CLASS,
  TABLE_FILENAME_CLASS,
  documentStatusColor,
} from "./knowledgeBasesShared";

const DOC_TABLE_ICON_CLASS =
  "inline-flex size-5.5 shrink-0 items-center justify-center rounded-[6px]";
const CHUNK_COUNT_BTN_CLASS =
  "cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-primary disabled:cursor-not-allowed disabled:opacity-50";

interface BuildKnowledgeDocumentColumnsParams {
  filenameColWidth: number;
  showPath?: boolean;
  timeZone: string;
  onOpenChunks: (document: KnowledgeDocument) => void;
  renderEntryName: (
    document: KnowledgeDocument,
    nameClass?: string,
    options?: { extension?: boolean; rename?: boolean },
  ) => ReactNode;
  renderDocumentQuickActions: (
    document: KnowledgeDocument,
    slot?: "start" | "end" | "all",
  ) => ReactNode;
  renderDocumentMenu: (document: KnowledgeDocument) => ReactNode;
  t: TFunction;
}

export function buildKnowledgeDocumentColumns({
  filenameColWidth,
  showPath,
  timeZone,
  onOpenChunks,
  renderEntryName,
  renderDocumentQuickActions,
  renderDocumentMenu,
  t,
}: BuildKnowledgeDocumentColumnsParams): ColumnsType<KnowledgeDocument> {
  return [
    {
      title: t("knowledgeBases.filename"),
      key: "filename",
      width: filenameColWidth,
      ellipsis: true,
      render: (_, document) => {
        const name = knowledgeBasename(document.path || document.filename);
        return (
          <span className={TABLE_FILENAME_CLASS}>
            <DocumentFormatIcon
              filename={name}
              size={13}
              className={DOC_TABLE_ICON_CLASS}
              isDir={document.is_dir}
            />
            {showPath ? (
              <span className="flex min-w-0 flex-col">
                <span className="flex min-w-0 items-center gap-2">
                  {renderEntryName(document)}
                </span>
                <DocumentPath path={document.path} />
              </span>
            ) : (
              renderEntryName(document)
            )}
          </span>
        );
      },
    },
    {
      title: t("knowledgeBases.entryType"),
      key: "entry_type",
      width: 88,
      render: (_, document) =>
        document.is_dir ? t("knowledgeBases.folder") : t("knowledgeBases.file"),
    },
    {
      title: t("knowledgeBases.status"),
      key: "status",
      width: 100,
      render: (_, document) =>
        document.is_dir ? (
          "—"
        ) : (
          <Tooltip title={document.error_message || undefined}>
            <Tag color={documentStatusColor(document.status)}>
              {t(`knowledgeBases.statusesShort.${document.status}`)}
            </Tag>
          </Tooltip>
        ),
    },
    {
      title: t("knowledgeBases.chunks"),
      dataIndex: "chunk_count",
      key: "chunk_count",
      width: 80,
      render: (chunkCount: number, document) =>
        document.is_dir ? (
          "—"
        ) : (
          <button
            type="button"
            className={CHUNK_COUNT_BTN_CLASS}
            disabled={!chunkCount}
            onClick={(event) => {
              event.stopPropagation();
              onOpenChunks(document);
            }}
          >
            {chunkCount}
          </button>
        ),
    },
    {
      title: t("knowledgeBases.updatedAt"),
      dataIndex: "updated_at",
      key: "updated_at",
      width: 170,
      render: (updatedAt: number) => formatServerDateTime(updatedAt, timeZone),
    },
    {
      title: t("common.actions"),
      key: "actions",
      width: 280,
      render: (_, document) => (
        <div
          className={TABLE_ACTIONS_CLASS}
          data-kb-doc-actions=""
          onClick={(event) => event.stopPropagation()}
        >
          <OctopCardChips>
            {renderDocumentQuickActions(document)}
          </OctopCardChips>
          {renderDocumentMenu(document)}
        </div>
      ),
    },
  ];
}
