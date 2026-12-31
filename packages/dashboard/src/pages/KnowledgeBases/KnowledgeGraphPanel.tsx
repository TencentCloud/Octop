import { createPortal } from "react-dom";
import {
  Alert,
  Button,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Skeleton,
  Spin,
  Tag,
  Tooltip,
  Typography,
  cn as cx,
} from "@octop/ui";
import {
  LocateFixed,
  RefreshCw,
  Search,
  Trash2,
  Waypoints,
  X,
} from "lucide-react";
import KnowledgeGraphCanvas, { GRAPH_KEYFRAMES } from "./KnowledgeGraphCanvas";
import { entityType } from "./knowledgeGraphView";
import { typeClass, highlight } from "./useKnowledgeGraphModel";
import type { KnowledgeGraphModel } from "./useKnowledgeGraphModel";

export function KnowledgeGraphView({
  kbPage,
}: {
  kbPage: KnowledgeGraphModel;
}) {
  const {
    actionsHost,
    bodyRef,
    building,
    built,
    canBuild,
    canWrite,
    canvasHeight,
    canvasWidth,
    confirmBuild,
    detail,
    detailLoading,
    edges,
    embedded,
    extracting,
    frameRef,
    goTo,
    graph,
    hiddenTypes,
    kbName,
    layoutKey,
    loading,
    locate,
    nodes,
    onClose,
    open,
    passagesDone,
    passagesTotal,
    peekId,
    pending,
    positions,
    progressPercent,
    remove,
    search,
    searchDraft,
    select,
    selectedId,
    setPeekId,
    setSearch,
    setSearchDraft,
    setSelectedId,
    showBuildingNotice,
    stats,
    t,
    toggleType,
    typeCounts,
    typeLabel,
  } = kbPage;
  const renderCanvas = () => {
    if (!graph || !stats) return null;
    if (!built) {
      return (
        <div className="graph-placeholder absolute inset-0 flex size-full min-h-130 flex-1 items-center justify-center p-6 text-(--fn-text-tertiary) animate-[graphFadeIn_0.3s_ease-out] motion-reduce:animate-none">
          <Empty
            image={
              <span className="inline-flex text-(--fn-text-tertiary) animate-[graphFloat_3.2s_ease-in-out_infinite] motion-reduce:animate-none">
                <Waypoints size={40} strokeWidth={1.5} />
              </span>
            }
            description={
              <>
                <div className="font-medium text-(--fn-text-primary)">
                  {t("knowledgeBases.graphNotBuilt")}
                </div>
                <div className="mx-auto mt-1 max-w-105 text-[13px] leading-[1.6] text-(--fn-text-secondary)">
                  {t(
                    canWrite
                      ? canBuild
                        ? "knowledgeBases.graphNotBuiltHint"
                        : "knowledgeBases.graphNeedsModel"
                      : "knowledgeBases.graphNotBuiltReader",
                  )}
                </div>
              </>
            }
          >
            {canWrite && canBuild
              ? confirmBuild(
                  <Button
                    type="primary"
                    loading={building}
                    disabled={stats.documents_total === 0}
                  >
                    {t("knowledgeBases.graphBuild")}
                  </Button>,
                )
              : null}
          </Empty>
        </div>
      );
    }
    if (nodes.length === 0 && !search && extracting) {
      return (
        <div className="graph-placeholder absolute inset-0 flex size-full min-h-130 flex-1 items-center justify-center p-6 text-(--fn-text-tertiary) animate-[graphFadeIn_0.3s_ease-out] motion-reduce:animate-none">
          <div
            className="flex flex-col items-center gap-1.5 text-center"
            role="status"
          >
            <span className="relative mb-2 inline-flex rounded-full p-3.5 text-(--fn-color-brand) before:absolute before:inset-0 before:rounded-full before:border-2 before:border-(--fn-color-brand) before:animate-[graphHalo_1.8s_ease-out_infinite] before:content-[''] motion-reduce:before:animate-none">
              <Waypoints size={36} strokeWidth={1.5} />
            </span>
            <div className="font-medium text-(--fn-text-primary)">
              {t("knowledgeBases.graphBuilding")}
            </div>
            <div className="mx-auto mt-1 max-w-105 text-[13px] leading-[1.6] text-(--fn-text-secondary)">
              {t("knowledgeBases.graphPassagesExtracted", {
                done: passagesDone,
                total: passagesTotal,
              })}
            </div>
          </div>
        </div>
      );
    }
    if (nodes.length === 0) {
      return (
        <div className="graph-placeholder absolute inset-0 flex size-full min-h-130 flex-1 items-center justify-center p-6 text-(--fn-text-tertiary) animate-[graphFadeIn_0.3s_ease-out] motion-reduce:animate-none">
          <Empty
            description={t(
              search
                ? "knowledgeBases.graphNoMatch"
                : pending > 0
                  ? "knowledgeBases.graphBuilding"
                  : "knowledgeBases.graphEmpty",
            )}
          />
        </div>
      );
    }
    return (
      <KnowledgeGraphCanvas
        nodes={nodes}
        edges={edges}
        layout={positions}
        layoutKey={layoutKey}
        width={canvasWidth}
        height={canvasHeight}
        label={t("knowledgeBases.graphTitle", { name: kbName })}
        selectedId={selectedId}
        peekId={peekId}
        hiddenTypes={hiddenTypes}
        locate={locate}
        typeClass={typeClass}
        typeLabel={typeLabel}
        onSelect={select}
      />
    );
  };

  const renderDetail = () => {
    if (!selectedId) {
      return (
        <div className="flex flex-col items-center gap-2.5 px-2 py-8 text-center text-(--fn-text-tertiary)">
          <Waypoints size={28} strokeWidth={1.5} aria-hidden />
          <Typography.Text
            type="secondary"
            className="block text-[13px] leading-[1.6]"
          >
            {t("knowledgeBases.graphSelectHint")}
          </Typography.Text>
        </div>
      );
    }
    if (detailLoading && !detail) {
      return <Skeleton active title paragraph={{ rows: 6 }} />;
    }
    if (!detail) return null;
    const entity = detail.entity;
    const onGraph =
      positions.has(entity.id) && !hiddenTypes.has(entityType(entity.type));
    return (
      <div
        key={entity.id}
        className={cx(
          "transition-opacity duration-150 animate-[graphSlideIn_0.22s_ease-out] motion-reduce:animate-none",
          detailLoading && "opacity-55",
        )}
        aria-busy={detailLoading}
      >
        <div className="flex items-start justify-between gap-2">
          <span className="text-base font-semibold wrap-break-word text-(--fn-text-primary)">
            {entity.name}
          </span>
          <div className="-mt-0.5 -mr-1.5 flex flex-none gap-0.5">
            {onGraph ? (
              <Tooltip title={t("knowledgeBases.graphLocate")}>
                <Button
                  type="text"
                  size="small"
                  icon={<LocateFixed size={15} />}
                  aria-label={t("knowledgeBases.graphLocate")}
                  onClick={() => goTo(entity.id)}
                />
              </Tooltip>
            ) : null}
            <Tooltip title={t("knowledgeBases.graphCloseDetail")}>
              <Button
                type="text"
                size="small"
                icon={<X size={15} />}
                aria-label={t("knowledgeBases.graphCloseDetail")}
                onClick={() => setSelectedId(null)}
              />
            </Tooltip>
          </div>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-(--fn-text-tertiary)">
          <Tag className="m-0 inline-flex items-center gap-1">
            <span
              className={cx(
                "inline-block size-2 shrink-0 rounded-full",
                typeClass(entity.type),
              )}
            />
            {typeLabel(entity.type)}
          </Tag>
          <span>
            {t("knowledgeBases.graphMentions", { count: entity.mentions })}
          </span>
        </div>
        {entity.description ? (
          <p className="mt-2 mb-0 text-[13px] leading-[1.6] text-(--fn-text-secondary)">
            {entity.description}
          </p>
        ) : null}
        <div className="mt-4 mb-1.5 text-xs font-medium text-(--fn-text-tertiary)">
          {t("knowledgeBases.graphRelations", {
            count: detail.relations.length,
          })}
        </div>
        {detail.relations.length === 0 ? (
          <Typography.Text type="secondary">
            {t("knowledgeBases.graphNoRelations")}
          </Typography.Text>
        ) : (
          <ul className="m-0 list-none p-0">
            {detail.relations.map((relation) => {
              const outgoing = relation.source.id === entity.id;
              const other = outgoing ? relation.target : relation.source;
              return (
                <li
                  key={`${relation.source.id}>${relation.target.id}>${relation.label}`}
                  className="-mx-2 rounded-(--fn-radius-sm,4px) border-b border-(--fn-border-secondary) px-2 py-1.5 transition-colors duration-150 last:border-b-0 hover:bg-(--fn-bg-secondary)"
                  onPointerEnter={() => setPeekId(other.id)}
                  onPointerLeave={() => setPeekId(null)}
                >
                  <div className="flex flex-wrap items-baseline gap-1.5 text-[13px]">
                    <span className="text-(--fn-text-tertiary)" aria-hidden>
                      {outgoing ? "→" : "←"}
                    </span>
                    <span className="text-(--fn-text-secondary)">
                      {relation.label}
                    </span>
                    <button
                      type="button"
                      className="cursor-pointer border-0 bg-none p-0 text-left font-[inherit] font-medium text-(--fn-color-brand) transition-opacity duration-150 hover:opacity-75"
                      onClick={() => goTo(other.id)}
                      onFocus={() => setPeekId(other.id)}
                      onBlur={() => setPeekId(null)}
                    >
                      {other.name}
                    </button>
                  </div>
                  {relation.description ? (
                    <div className="mt-0.5 text-xs leading-normal text-(--fn-text-tertiary)">
                      {relation.description}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-4 mb-1.5 text-xs font-medium text-(--fn-text-tertiary)">
          {t("knowledgeBases.graphPassages", {
            count: detail.passages.length,
          })}
        </div>
        <ul className="m-0 list-none p-0">
          {detail.passages.map((passage) => (
            <li
              key={`${passage.doc_id}:${passage.ordinal}`}
              className="mb-2 rounded-(--fn-radius-md) bg-(--fn-bg-secondary) px-2.5 py-2"
            >
              <div className="mb-1 text-xs text-(--fn-text-tertiary)">
                {passage.filename} ·{" "}
                {t("knowledgeBases.chunkLabel", { n: passage.ordinal + 1 })}
              </div>
              <div className="text-xs leading-[1.6] wrap-break-word whitespace-pre-wrap text-(--fn-text-secondary)">
                {highlight(
                  passage.text,
                  entity.name,
                  "rounded-sm bg-[color-mix(in_srgb,var(--fn-color-brand)_18%,transparent)] px-px text-[var(--fn-text-primary)]",
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    );
  };

  const graphActions = built ? (
    <div className="flex items-center gap-2">
      <Input
        className="w-55"
        allowClear
        prefix={<Search size={14} />}
        placeholder={t("knowledgeBases.graphSearch")}
        value={searchDraft}
        onChange={(event) => {
          setSearchDraft(event.target.value);
          if (!event.target.value) setSearch("");
        }}
        onPressEnter={() => setSearch(searchDraft.trim())}
      />
      {canWrite
        ? confirmBuild(
            <Button
              icon={<RefreshCw size={14} />}
              loading={building}
              disabled={!canBuild}
              title={t(
                canBuild
                  ? "knowledgeBases.graphRebuildHint"
                  : "knowledgeBases.graphNeedsModel",
              )}
            >
              {t("knowledgeBases.graphRebuild")}
            </Button>,
          )
        : null}
      {canWrite ? (
        <Popconfirm
          title={t("knowledgeBases.graphDeleteConfirm")}
          okText={t("common.confirm")}
          cancelText={t("common.cancel")}
          onConfirm={() => void remove()}
        >
          <Button
            danger
            icon={<Trash2 size={14} />}
            aria-label={t("knowledgeBases.graphDelete")}
            title={t("knowledgeBases.graphDelete")}
          />
        </Popconfirm>
      ) : null}
    </div>
  ) : null;

  const panel = (
    <>
      <div className="mb-3 flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-x-0 gap-y-1">
          {stats && built ? (
            <>
              <Tag>
                {t("knowledgeBases.graphEntities", { count: stats.entities })}
              </Tag>
              <Tag>
                {t("knowledgeBases.graphRelationsTotal", {
                  count: stats.relations,
                })}
              </Tag>
              <Tag color={pending > 0 ? "processing" : undefined}>
                {t("knowledgeBases.graphDocuments", {
                  ready: stats.documents_ready,
                  total: stats.documents_total,
                })}
              </Tag>
              {passagesTotal > 0 ? (
                <Tag color={pending > 0 ? "processing" : undefined}>
                  {t("knowledgeBases.graphPassagesExtracted", {
                    done: passagesDone,
                    total: passagesTotal,
                  })}
                  {extracting ? ` · ${progressPercent}%` : null}
                </Tag>
              ) : null}
              {(stats.passages_failed ?? 0) > 0 ? (
                <Tag color="warning">
                  {t("knowledgeBases.graphPassagesFailed", {
                    count: stats.passages_failed,
                  })}
                </Tag>
              ) : null}
              {stats.documents_failed > 0 ? (
                <Tag color="error">
                  {t("knowledgeBases.graphDocumentsFailed", {
                    count: stats.documents_failed,
                  })}
                </Tag>
              ) : null}
            </>
          ) : null}
        </div>
        {embedded && actionsHost
          ? createPortal(graphActions, actionsHost)
          : graphActions}
      </div>
      {stats && showBuildingNotice ? (
        <Alert
          className="mb-3 shrink-0"
          type={canBuild ? "info" : "warning"}
          showIcon
          message={t(
            canBuild
              ? "knowledgeBases.graphBuildingNotice"
              : "knowledgeBases.graphWaitingNotice",
            { count: pending },
          )}
        />
      ) : null}
      {stats && built && pending === 0 && stats.documents_partial > 0 ? (
        <Alert
          className="mb-3 shrink-0"
          type="warning"
          showIcon
          message={t("knowledgeBases.graphPartialNotice", {
            count: stats.documents_partial,
          })}
        />
      ) : null}
      <Spin spinning={loading} delay={200}>
        <div
          ref={bodyRef}
          className={cx(
            "flex min-h-[520px] gap-4 max-[900px]:flex-col",
            embedded && "h-auto min-h-0! w-full flex-[1_1_0] items-stretch",
          )}
          onKeyDown={(event) => {
            // Escape first lets go of the entity; only the next one closes the dialog.
            if (event.key !== "Escape" || !selectedId) return;
            event.stopPropagation();
            setSelectedId(null);
          }}
        >
          <div
            className={cx(
              "flex min-w-0 flex-1 flex-col overflow-hidden rounded-[var(--fn-radius-md)] border border-[var(--fn-border-secondary)] bg-[var(--fn-bg-primary)]",
              embedded &&
                "h-auto max-h-full min-h-0 flex-[1_1_0] self-stretch [&_.graph-placeholder]:min-h-0! [&_svg]:min-h-0!",
            )}
          >
            {extracting ? (
              <div
                className="relative h-0.75 flex-none overflow-hidden bg-(--fn-bg-secondary)"
                role="progressbar"
                aria-label={t("knowledgeBases.graphPassagesExtracted", {
                  done: passagesDone,
                  total: passagesTotal,
                })}
                aria-valuemin={0}
                aria-valuemax={passagesTotal}
                aria-valuenow={passagesDone}
              >
                <div
                  className="relative h-full overflow-hidden bg-(--fn-color-brand) transition-[width] duration-600 ease-out after:absolute after:inset-0 after:bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.55),transparent)] after:animate-[graphShimmer_1.4s_ease-in-out_infinite] after:content-[''] motion-reduce:transition-none motion-reduce:after:animate-none"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            ) : null}
            <div
              ref={frameRef}
              className={cx(
                "relative min-h-0 min-w-0 flex-[1_1_0] overflow-hidden",
                !embedded && "h-[520px] flex-none",
              )}
            >
              {renderCanvas()}
            </div>
            {built && nodes.length > 0 ? (
              <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-(--fn-border-secondary) px-3 py-2 text-xs text-(--fn-text-secondary)">
                {typeCounts.map(({ type, count }) => {
                  const hidden = hiddenTypes.has(type);
                  return (
                    <button
                      key={type}
                      type="button"
                      className={cx(
                        "-m-1.5 inline-flex cursor-pointer items-center gap-1 rounded-[var(--fn-radius-sm,4px)] border-0 bg-none px-1.5 py-px font-[inherit] text-inherit transition-[background,opacity] duration-150 hover:bg-[var(--fn-bg-secondary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--fn-color-brand)]",
                        hidden &&
                          "opacity-45 line-through [&>span:first-child]:bg-[var(--fn-text-tertiary)]",
                      )}
                      aria-pressed={!hidden}
                      title={t(
                        hidden
                          ? "knowledgeBases.graphLegendShow"
                          : "knowledgeBases.graphLegendHide",
                        { type: typeLabel(type) },
                      )}
                      onClick={() => toggleType(type)}
                    >
                      <span
                        className={cx(
                          "inline-block size-2 shrink-0 rounded-full",
                          typeClass(type),
                        )}
                      />
                      {typeLabel(type)}
                      <span className="tabular-nums text-(--fn-text-tertiary)">
                        {count}
                      </span>
                    </button>
                  );
                })}
                {stats && stats.entities > nodes.length && !search ? (
                  <span className="ml-auto text-(--fn-text-tertiary)">
                    {t("knowledgeBases.graphTopNote", {
                      shown: nodes.length,
                      total: stats.entities,
                    })}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          {built ? (
            <aside
              className={cx(
                "max-h-[560px] w-[340px] flex-none overflow-y-auto rounded-[var(--fn-radius-md)] border border-[var(--fn-border-secondary)] px-3.5 py-3 max-[900px]:max-h-none max-[900px]:w-auto",
                embedded && "box-border h-auto max-h-full min-h-0 self-stretch",
              )}
            >
              {renderDetail()}
            </aside>
          ) : null}
        </div>
      </Spin>
    </>
  );

  if (embedded) {
    if (!open) return null;
    return (
      <div className="flex min-h-0 min-w-0 flex-none flex-col overflow-visible [&_.ant-spin-container]:flex [&_.ant-spin-container]:h-auto [&_.ant-spin-container]:min-h-0 [&_.ant-spin-container]:flex-none [&_.ant-spin-container]:flex-col [&_.ant-spin-container]:overflow-visible [&_.ant-spin-nested-loading]:flex [&_.ant-spin-nested-loading]:h-auto [&_.ant-spin-nested-loading]:min-h-0 [&_.ant-spin-nested-loading]:flex-none [&_.ant-spin-nested-loading]:flex-col [&_.ant-spin-nested-loading]:overflow-visible [&_.octop-spin-container]:flex [&_.octop-spin-container]:h-auto [&_.octop-spin-container]:min-h-0 [&_.octop-spin-container]:flex-none [&_.octop-spin-container]:flex-col [&_.octop-spin-container]:overflow-visible [&_.octop-spin-nested-loading]:flex [&_.octop-spin-nested-loading]:h-auto [&_.octop-spin-nested-loading]:min-h-0 [&_.octop-spin-nested-loading]:flex-none [&_.octop-spin-nested-loading]:flex-col [&_.octop-spin-nested-loading]:overflow-visible">
        {panel}
      </div>
    );
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={1160}
      style={{ maxWidth: "calc(100vw - 24px)" }}
      destroyOnHidden
      title={t("knowledgeBases.graphTitle", { name: kbName })}
    >
      <style>{GRAPH_KEYFRAMES}</style>
      {panel}
    </Modal>
  );
}
