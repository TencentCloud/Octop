import type { KnowledgeBasesPageModel } from "./useKnowledgeBasesPage";
import { Button, Empty, Input, Segmented, Tooltip } from "@octop/ui";
import { ResizableTable } from "@/components/ResizableTable";
import {
  LayoutGrid,
  Lock,
  List as ListIcon,
  MessageSquarePlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { OctopCardGrid } from "@/components/OctopCard";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import {
  GRID_COUNT_CLASS,
  SPINNING_CLASS,
  TOOLBAR_BTN_PRIMARY_CLASS,
  TOOLBAR_ICON_BTN_CLASS,
  VIEW_MODE_LABEL_CLASS,
} from "../Agent/Skills/skillStyles";
import { KnowledgeBaseAvatar } from "@/components/knowledgeIcons";
import { KnowledgeBaseCard } from "./KnowledgeBaseCard";
import {
  TABLE_ACTIONS_CLASS,
  TABLE_FILENAME_CLASS,
  canManageKnowledgeBase,
  formatKnowledgeOwner,
  isKnowledgeOwner,
} from "./knowledgeBasesShared";

export function KnowledgeBasesCatalog({
  kbPage,
}: {
  kbPage: KnowledgeBasesPageModel;
}) {
  const {
    addBaseToChat,
    atBaseLimit,
    baseMenuItems,
    baseQuery,
    catalogView,
    confirmDeleteBase,
    canMakePrivate,
    confirmMakePrivate,
    graphAvailable,
    onCatalogViewChange,
    openBaseGraph,
    openCreate,
    openEdit,
    refresh,
    refreshing,
    selectBase,
    setBaseQuery,
    showCatalogCards,
    t,
    timeZone,
    usable,
    user,
    visibleBases,
  } = kbPage;
  return (
    <div className="flex min-h-0 flex-auto flex-col overflow-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 px-0 pt-1 pb-0">
        <span className={GRID_COUNT_CLASS}>
          {t("knowledgeBases.totalBases", {
            count: visibleBases.length,
          })}
        </span>
        <div className="flex flex-wrap items-center gap-2.5">
          <Input
            className="w-55 max-w-full min-w-35 max-sm:w-auto max-sm:flex-[1_1_160px]"
            prefix={<Search size={14} />}
            allowClear
            value={baseQuery}
            placeholder={t("knowledgeBases.searchPlaceholder")}
            onChange={(event) => setBaseQuery(event.target.value)}
          />
          <Segmented
            size="small"
            value={catalogView}
            onChange={onCatalogViewChange}
            options={[
              {
                value: "card",
                label: (
                  <span className={VIEW_MODE_LABEL_CLASS}>
                    <LayoutGrid size={14} />
                    {t("knowledgeBases.viewCard")}
                  </span>
                ),
              },
              {
                value: "table",
                label: (
                  <span className={VIEW_MODE_LABEL_CLASS}>
                    <ListIcon size={14} />
                    {t("knowledgeBases.viewTable")}
                  </span>
                ),
              },
            ]}
          />
          <Tooltip title={t("common.refresh")}>
            <button
              type="button"
              className={TOOLBAR_ICON_BTN_CLASS}
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              <RefreshCw
                size={14}
                className={refreshing ? SPINNING_CLASS : undefined}
              />
            </button>
          </Tooltip>
          <button
            type="button"
            className={TOOLBAR_BTN_PRIMARY_CLASS}
            disabled={!usable || atBaseLimit}
            onClick={openCreate}
          >
            <Plus size={14} />
            {t("knowledgeBases.create")}
          </button>
        </div>
      </div>
      {visibleBases.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t("knowledgeBases.filterEmpty")}
        />
      ) : showCatalogCards ? (
        <OctopCardGrid>
          {visibleBases.map((base) => (
            <KnowledgeBaseCard
              key={base.id}
              base={base}
              owned={isKnowledgeOwner(base, user)}
              usable={usable}
              menuItems={baseMenuItems(base)}
              onOpen={selectBase}
              onOpenGraph={graphAvailable ? openBaseGraph : undefined}
              onAddToChat={addBaseToChat}
            />
          ))}
        </OctopCardGrid>
      ) : (
        <ResizableTable
          storageKey="kb-bases"
          size="small"
          rowKey="id"
          pagination={false}
          scroll={{ x: 880 }}
          dataSource={visibleBases}
          onRow={(base) => ({
            onClick: () => selectBase(base),
            style: { cursor: "pointer" },
          })}
          columns={[
            {
              title: t("knowledgeBases.name"),
              key: "name",
              ellipsis: true,
              render: (_, base) => (
                <span className={TABLE_FILENAME_CLASS}>
                  <KnowledgeBaseAvatar
                    iconUrl={base.icon_url}
                    iconName={base.icon_name}
                    size={18}
                  />
                  {base.name}
                </span>
              ),
            },
            {
              title: t("knowledgeBases.description"),
              dataIndex: "description",
              key: "description",
              ellipsis: true,
              render: (description: string) =>
                description || t("knowledgeBases.noDescription"),
            },
            {
              title: t("knowledgeBases.documents"),
              dataIndex: "doc_count",
              key: "doc_count",
              width: 96,
            },
            {
              title: t("knowledgeBases.owner"),
              key: "owner",
              width: 140,
              ellipsis: true,
              render: (_, base) => formatKnowledgeOwner(base),
            },
            {
              title: t("knowledgeBases.defaultOpen"),
              key: "default_open",
              width: 120,
              render: (_, base) =>
                base.default_open ? t("knowledgeBases.defaultOpenBadge") : "—",
            },
            {
              title: t("knowledgeBases.updatedAt"),
              dataIndex: "updated_at",
              key: "updated_at",
              width: 170,
              render: (updatedAt: number) =>
                formatServerDateTime(updatedAt, timeZone),
            },
            {
              title: t("common.actions"),
              key: "actions",
              width: 120,
              render: (_, base) => (
                <div
                  className={TABLE_ACTIONS_CLASS}
                  onClick={(event) => event.stopPropagation()}
                >
                  {usable ? (
                    <Tooltip title={t("knowledgeBases.addToChat")}>
                      <Button
                        type="text"
                        size="small"
                        icon={<MessageSquarePlus size={14} />}
                        aria-label={t("knowledgeBases.addToChat")}
                        onClick={() => addBaseToChat(base)}
                      />
                    </Tooltip>
                  ) : null}
                  {canMakePrivate(base) && (
                    <Tooltip title={t("knowledgeBases.makePrivate")}>
                      <Button
                        type="text"
                        size="small"
                        icon={<Lock size={14} />}
                        aria-label={t("knowledgeBases.makePrivate")}
                        onClick={() => confirmMakePrivate(base)}
                      />
                    </Tooltip>
                  )}
                  {canManageKnowledgeBase(base, user) ? (
                    <Tooltip title={t("common.edit")}>
                      <Button
                        type="text"
                        size="small"
                        icon={<Pencil size={14} />}
                        aria-label={t("common.edit")}
                        onClick={() => openEdit(base)}
                      />
                    </Tooltip>
                  ) : null}
                  {canManageKnowledgeBase(base, user) ? (
                    <Tooltip title={t("common.delete")}>
                      <Button
                        type="text"
                        size="small"
                        danger
                        icon={<Trash2 size={14} />}
                        aria-label={t("common.delete")}
                        onClick={() => confirmDeleteBase(base)}
                      />
                    </Tooltip>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
