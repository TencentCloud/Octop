import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Button, Input, Result, Spin, Tag, Tooltip } from "@/ui";
import { message } from "@/utils/message";

import {
  Bookmark,
  CheckCircle,
  Download,
  Layers,
  RefreshCw,
  Search,
  Zap,
} from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  cn,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import PillScroller from "../../../components/PillScroller";
import {
  expertMarketApi,
  type ExpertMarketQuickPrompt,
  type MarketExpert,
} from "../../../api/modules/expertMarket";
import type { PublishedExpert } from "../../../api/modules/publishedExperts";
import { PublishedExpertCard } from "./PublishedExpertCard";
import { OctopEmptyMascot } from "../../../components/EmptyState";
import { CardSkeleton } from "../../../components/Skeleton";
import Markdown from "../../../components/Markdown/LazyMarkdown";
import { apiErrorMessage } from "../../../utils/apiError";
import { isCatalogNetworkError } from "../../../utils/networkError";
import { pickLocale } from "../../../utils/localizedText";
import { pastelIconBackground } from "../../../utils/pastelIconBackground";
import {
  parseWorkflowFrontmatterMeta,
  splitMarkdownFrontmatter,
} from "../../../utils/markdown";
import { ExpertIcon, iconForName } from "./iconForName";
import { MARKET_SCENE_FEATURED, visibleMarketExperts } from "./marketFeatured";
import { interactiveDivProps } from "@/utils/a11y";
import {
  AGENT_CARD2_CHIPS_CLASS,
  AGENT_CARD2_DESC_CLASS,
  AGENT_CARD2_FOOTER_CLASS,
  AGENT_CARD2_HEADER_CENTERED_CLASS,
  AGENT_CARD2_HEADER_CLASS,
  AGENT_CARD2_ICON_CLASS,
  AGENT_CARD2_ICON_FILL_CLASS,
  AGENT_CARD2_NAME_CLASS,
  AGENT_CARD2_NAME_ROW_CLASS,
  AGENT_CARD2_TITLE_BLOCK_CLASS,
  CARD_GRID_CLASS,
  EXPERT_INSTALLED_LABEL_CLASS,
  EXPERT_TEMPLATE_CARD_CLASS,
  GRID_TOOLBAR_CLASS,
  GRID_TOOLBAR_RIGHT_CLASS,
  MARKET_CREATE_BTN_CLASS,
  MARKET_META_CLASS,
  SPINNING_CLASS,
  TOOLBAR_ICON_BTN_CLASS,
} from "../expertStyles";
import "../experts.css";

const MARKET_SOURCE_TAB_CLASS =
  "m-0 cursor-pointer appearance-none border-0 bg-transparent px-0 py-1 text-[15px] leading-[22px] font-medium whitespace-nowrap text-muted-foreground hover:text-muted-foreground";
const MARKET_SOURCE_TAB_ACTIVE_CLASS =
  "font-semibold text-foreground hover:text-foreground";
const MARKET_STAGE_CLASS =
  "flex min-h-[240px] w-full flex-1 items-center justify-center";
const EMPTY_STATE_CLASS =
  "flex flex-col items-center justify-center gap-2.5 px-5 py-[60px] text-center text-muted-foreground";
const EMPTY_HINT_CLASS =
  "max-w-[320px] text-[13px] leading-[1.6] text-muted-foreground";
const MARKET_SECTION_TITLE_CLASS =
  "mb-2 text-[11px] font-semibold tracking-[0.06em] uppercase text-muted-foreground";
const MARKET_WORKFLOW_PREVIEW_CLASS =
  "max-h-[360px] min-h-[120px] overflow-auto rounded-md border border-border bg-muted px-4 py-3.5 text-foreground";
const MARKET_WORKFLOW_EMPTY_CLASS =
  "text-[13px] leading-[1.6] text-muted-foreground";

interface ExpertMarketTabProps {
  lang: "zh" | "en";
  installedExpertIds: Set<string>;
  onRequestCreate: (expert: MarketExpert) => void;
  publishedExperts: PublishedExpert[];
  publishedLoading: boolean;
  onInstallPublished: (expert: PublishedExpert) => void;
  onPublishedChanged: () => void;
}

const SCENE_ALL = "";
const SOURCE_REMOTE = "remote";
const SOURCE_PUBLISHED = "published";

function descOf(expert: MarketExpert, lang: "zh" | "en"): string {
  return pickLocale(expert.description, lang) || "";
}

function labelOf(expert: MarketExpert, lang: "zh" | "en"): string {
  return pickLocale(expert.label, lang) || expert.slug;
}

function sceneLabel(scene: string, t: TFunction): string {
  if (!scene) return t("experts.sceneAll", "全部");
  return t(`experts.scenes.${scene}`, { defaultValue: scene });
}

function promptText(
  prompt: ExpertMarketQuickPrompt,
  lang: "zh" | "en",
  field: "title" | "description",
): string {
  return pickLocale(prompt[field], lang) || "";
}

function taskExampleTexts(expert: MarketExpert, lang: "zh" | "en"): string[] {
  const raw = expert.task_examples;
  if (!raw) return [];
  const primary = lang === "zh" ? raw.zh : raw.en;
  const fallback = lang === "zh" ? raw.en : raw.zh;
  const picked = primary?.length ? primary : fallback;
  return (picked ?? []).map((item) => item.trim()).filter(Boolean);
}

export default function ExpertMarketTab({
  lang,
  installedExpertIds,
  onRequestCreate,
  publishedExperts,
  publishedLoading,
  onInstallPublished,
  onPublishedChanged,
}: ExpertMarketTabProps) {
  const { t } = useTranslation();
  const [items, setItems] = useState<MarketExpert[]>([]);
  const [scenes, setScenes] = useState<string[]>([]);
  const [activeScene, setActiveScene] = useState(MARKET_SCENE_FEATURED);
  const [source, setSource] = useState<
    typeof SOURCE_REMOTE | typeof SOURCE_PUBLISHED
  >(SOURCE_REMOTE);
  const [keyword, setKeyword] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [networkFailure, setNetworkFailure] = useState(false);
  const [listQuery, setListQuery] = useState<string | null>(null);
  const listQueryRef = useRef<string | null>(null);
  const reqGen = useRef(0);
  const [selected, setSelected] = useState<MarketExpert | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const fetchMarket = useCallback(
    async (query: string, gen: number, force = false) => {
      if (gen !== reqGen.current) return;
      const trimmed = query.trim();
      if (force) setRefreshing(true);
      else if (listQueryRef.current === null) setLoading(true);
      try {
        const resp = await expertMarketApi.list(trimmed);
        if (gen !== reqGen.current) return;
        setItems(resp?.items ?? []);
        if (Array.isArray(resp?.scenes) && resp.scenes.length > 0) {
          setScenes(resp.scenes);
        }
        listQueryRef.current = trimmed;
        setListQuery(trimmed);
        setLoadFailed(false);
        setNetworkFailure(false);
      } catch (err) {
        if (gen !== reqGen.current) return;
        const network = isCatalogNetworkError(err, "NETWORK_ERROR");
        setNetworkFailure(network);
        if (listQueryRef.current === null) {
          setLoadFailed(true);
        } else {
          listQueryRef.current = trimmed;
          setListQuery(trimmed);
          message.error(
            network
              ? t("apiErrors.NETWORK_ERROR")
              : t("experts.marketUnavailable"),
          );
        }
      } finally {
        if (gen === reqGen.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [t],
  );

  useEffect(() => {
    const gen = ++reqGen.current;
    const query = keyword;
    const timer = setTimeout(() => {
      void fetchMarket(query, gen);
    }, 300);
    return () => clearTimeout(timer);
  }, [keyword, fetchMarket]);

  const reloadMarket = useCallback(() => {
    const gen = ++reqGen.current;
    void fetchMarket(keyword, gen, true);
  }, [fetchMarket, keyword]);

  const openDetail = useCallback(
    async (expert: MarketExpert) => {
      setSelected(expert);
      setDetailLoading(true);
      try {
        const detail = await expertMarketApi.get(expert.slug);
        setSelected(detail);
      } catch (err) {
        message.error(
          apiErrorMessage(err, t("experts.marketDetailLoadFailed"), t),
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [t],
  );

  const openCreate = useCallback(
    (expert: MarketExpert) => {
      setSelected(null);
      onRequestCreate(expert);
    },
    [onRequestCreate],
  );

  const selectedTaskExamples = selected ? taskExampleTexts(selected, lang) : [];

  const visibleItems = useMemo(() => {
    const queryText = keyword.trim();
    const searching = Boolean(queryText) && listQuery === queryText;
    return visibleMarketExperts(items, activeScene, searching);
  }, [activeScene, items, keyword, listQuery]);

  const sceneOptions = useMemo(
    () => [
      {
        value: MARKET_SCENE_FEATURED,
        label: t("experts.sceneFeatured", "精选"),
      },
      { value: SCENE_ALL, label: sceneLabel(SCENE_ALL, t) },
      ...scenes.map((scene) => ({
        value: scene,
        label: sceneLabel(scene, t),
      })),
    ],
    [scenes, t],
  );

  const workflowDoc = useMemo(() => {
    const raw =
      selected?.content?.[lang] ||
      selected?.content?.zh ||
      selected?.content?.en ||
      "";
    if (!raw.trim()) {
      return {
        body: "",
        meta: parseWorkflowFrontmatterMeta(null),
      };
    }
    const split = splitMarkdownFrontmatter(raw);
    return {
      body: split.body,
      meta: parseWorkflowFrontmatterMeta(split.raw),
    };
  }, [lang, selected]);

  const queryText = keyword.trim();
  const catalogReady = listQuery !== null;
  const catalogFailed = loadFailed && !catalogReady;
  const initialLoading = loading && !catalogReady;
  const marketAwaiting = catalogReady && listQuery !== queryText;
  const visiblePublished = useMemo(() => {
    const query = queryText.toLowerCase();
    if (!query) return publishedExperts;
    return publishedExperts.filter((expert) =>
      [expert.name, expert.description, expert.creator_username].some((part) =>
        (part ?? "").toLowerCase().includes(query),
      ),
    );
  }, [publishedExperts, queryText]);
  const publishedOnly = source === SOURCE_PUBLISHED;
  const publishedCards =
    visiblePublished.length > 0 ? (
      <div className={CARD_GRID_CLASS}>
        {visiblePublished.map((expert) => (
          <PublishedExpertCard
            key={expert.id}
            expert={expert}
            onInstall={onInstallPublished}
            onDeleted={onPublishedChanged}
          />
        ))}
      </div>
    ) : null;
  const showSceneTabs =
    source === SOURCE_REMOTE &&
    !catalogFailed &&
    catalogReady &&
    !marketAwaiting &&
    !queryText &&
    sceneOptions.length > 1;

  return (
    <div className="flex h-full min-w-0 flex-col">
      {!initialLoading && (
        <div className={cn(GRID_TOOLBAR_CLASS, "flex-nowrap items-center")}>
          <div
            className="flex min-w-0 shrink-0 items-center gap-5"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              aria-selected={source === SOURCE_REMOTE}
              className={cn(
                MARKET_SOURCE_TAB_CLASS,
                source === SOURCE_REMOTE && MARKET_SOURCE_TAB_ACTIVE_CLASS,
              )}
              onClick={() => setSource(SOURCE_REMOTE)}
            >
              {t("experts.marketSourceRemote")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={source === SOURCE_PUBLISHED}
              className={cn(
                MARKET_SOURCE_TAB_CLASS,
                source === SOURCE_PUBLISHED && MARKET_SOURCE_TAB_ACTIVE_CLASS,
              )}
              onClick={() => setSource(SOURCE_PUBLISHED)}
            >
              {t("experts.published.scene")}
            </button>
          </div>
          <div
            className={cn(
              GRID_TOOLBAR_RIGHT_CLASS,
              "min-w-0 flex-1 flex-nowrap justify-end",
            )}
          >
            <Input
              className="w-[200px] min-w-0 max-[640px]:w-auto max-[640px]:flex-[1_1_0]"
              prefix={<Search size={14} />}
              allowClear
              value={keyword}
              placeholder={t("experts.marketSearchPlaceholder")}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <button
              className={cn(TOOLBAR_ICON_BTN_CLASS, "shrink-0")}
              disabled={refreshing}
              onClick={() => {
                onPublishedChanged();
                reloadMarket();
              }}
              type="button"
            >
              <RefreshCw
                size={14}
                className={refreshing ? SPINNING_CLASS : undefined}
              />
            </button>
          </div>
        </div>
      )}

      {showSceneTabs ? (
        <PillScroller
          className="mt-2.5 mb-0"
          options={sceneOptions}
          active={activeScene}
          onSelect={setActiveScene}
          prevLabel={t("experts.marketScenePrev")}
          nextLabel={t("experts.marketSceneNext")}
        />
      ) : null}

      {initialLoading ? (
        <div className={MARKET_STAGE_CLASS}>
          <Spin />
        </div>
      ) : publishedOnly ? (
        publishedCards ?? (
          <div className={EMPTY_STATE_CLASS}>
            <div className={EMPTY_HINT_CLASS}>
              {publishedLoading
                ? null
                : queryText
                ? t("experts.filterEmpty")
                : t("experts.published.emptyHint")}
            </div>
          </div>
        )
      ) : catalogFailed ? (
        <>
          <div className={MARKET_STAGE_CLASS}>
            <Result
              className="p-4"
              icon={<OctopEmptyMascot size={120} />}
              title={t("experts.marketLoadFailed")}
              subTitle={
                networkFailure
                  ? t("apiErrors.NETWORK_ERROR")
                  : t("experts.marketUnavailable")
              }
              extra={
                <Button
                  type="primary"
                  loading={refreshing}
                  onClick={() => {
                    onPublishedChanged();
                    reloadMarket();
                  }}
                >
                  {t("common.retry")}
                </Button>
              }
            />
          </div>
        </>
      ) : (
        <>
          {marketAwaiting ? (
            <div>
              <CardSkeleton
                count={6}
                containerStyle={{
                  gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
                  rowGap: 16,
                  columnGap: 12,
                  padding: "20px 0 24px",
                }}
              />
            </div>
          ) : visibleItems.length === 0 ? (
            <div className={EMPTY_STATE_CLASS}>
              <Layers size={48} style={{ color: "var(--muted-foreground)" }} />
              <div className="mt-1 text-[15px] font-semibold text-muted-foreground">
                {t("experts.emptyMarket")}
              </div>
              <div className={EMPTY_HINT_CLASS}>
                {t("experts.emptyMarketHint")}
              </div>
            </div>
          ) : (
            <div className={CARD_GRID_CLASS}>
              {visibleItems.map((expert) => {
                const installed = installedExpertIds.has(expert.id);
                const label = labelOf(expert, lang);
                const desc = descOf(expert, lang);
                const accent = expert.color || "#6366f1";
                const featured = expert.featured === true;
                return (
                  <div
                    key={expert.id}
                    className={EXPERT_TEMPLATE_CARD_CLASS}
                    {...interactiveDivProps(() => void openDetail(expert))}
                    style={
                      {
                        "--expert-accent": accent,
                      } as CSSProperties
                    }
                  >
                    {featured ? (
                      <Tooltip title={t("experts.featuredHint")}>
                        <span
                          className="absolute top-2.5 right-3.5 z-[1] inline-flex cursor-default leading-none text-[var(--expert-accent,var(--primary))]"
                          aria-label={t("experts.sceneFeatured", "精选")}
                        >
                          <Bookmark
                            size={16}
                            fill="currentColor"
                            strokeWidth={1.75}
                            aria-hidden
                          />
                        </span>
                      </Tooltip>
                    ) : null}
                    <div
                      className={cn(
                        AGENT_CARD2_HEADER_CLASS,
                        AGENT_CARD2_HEADER_CENTERED_CLASS,
                        featured && "pr-9",
                      )}
                    >
                      <div
                        className={AGENT_CARD2_ICON_CLASS}
                        style={{ color: accent }}
                      >
                        <ExpertIcon
                          iconUrl={expert.icon_url}
                          iconName={expert.icon_name || "zap"}
                          size={expert.icon_url ? 44 : 26}
                          className={
                            expert.icon_url
                              ? AGENT_CARD2_ICON_FILL_CLASS
                              : undefined
                          }
                        />
                      </div>
                      <div className={AGENT_CARD2_TITLE_BLOCK_CLASS}>
                        <div className={AGENT_CARD2_NAME_ROW_CLASS}>
                          <div className={AGENT_CARD2_NAME_CLASS}>{label}</div>
                        </div>
                      </div>
                    </div>
                    <div className={AGENT_CARD2_DESC_CLASS}>
                      {desc || t("experts.noMarketDescription")}
                    </div>
                    <div className={AGENT_CARD2_FOOTER_CLASS}>
                      <div className={AGENT_CARD2_CHIPS_CLASS}>
                        <span className={MARKET_META_CLASS}>
                          <Zap size={13} />
                          {t("experts.marketSkillCount", {
                            count:
                              expert.skill_count ??
                              expert.skill_slugs?.length ??
                              0,
                          })}
                        </span>
                        {installed ? (
                          <div className={EXPERT_INSTALLED_LABEL_CLASS}>
                            <CheckCircle size={12} />
                            {t("experts.installedBadge")}
                          </div>
                        ) : null}
                      </div>
                      <Button
                        size="small"
                        type="default"
                        className={MARKET_CREATE_BTN_CLASS}
                        onClick={(e) => {
                          e.stopPropagation();
                          openCreate(expert);
                        }}
                      >
                        {installed
                          ? t("experts.createAgainFromMarket")
                          : t("experts.createFromMarket")}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      <Sheet
        open={!!selected}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setSelected(null);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 560, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {selected ? labelOf(selected, lang) : ""}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            {selected && (
              <div className="flex min-w-0 flex-col gap-[18px]">
                <p className="m-0 text-sm leading-[1.7] break-words text-muted-foreground">
                  {descOf(selected, lang) || t("experts.noMarketDescription")}
                </p>
                <div>
                  <div className={MARKET_SECTION_TITLE_CLASS}>
                    {t("experts.marketQuickPrompts")}
                  </div>
                  {detailLoading ? (
                    <Spin size="small" />
                  ) : selected.quick_prompts &&
                    selected.quick_prompts.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      {selected.quick_prompts.map((card, idx) => (
                        <div
                          key={`${promptText(card, lang, "title")}-${idx}`}
                          className="flex min-w-0 items-start gap-2.5 rounded-md border border-border bg-muted px-3 py-2.5"
                        >
                          <div
                            className="flex size-7 shrink-0 items-center justify-center rounded-[8px] text-[rgba(15,23,42,0.62)] dark:text-[rgba(15,23,42,0.72)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]"
                            style={{
                              background: pastelIconBackground(card.color, idx),
                            }}
                          >
                            {iconForName(card.icon_name || "zap", 16)}
                          </div>
                          <div>
                            <div className="truncate text-[13px] leading-[1.4] font-semibold text-foreground">
                              {promptText(card, lang, "title")}
                            </div>
                            <div className="mt-0.5 line-clamp-2 overflow-hidden text-xs leading-[1.45] break-words text-muted-foreground">
                              {promptText(card, lang, "description")}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className={MARKET_WORKFLOW_PREVIEW_CLASS}>
                      {t("experts.marketQuickPromptsEmpty")}
                    </div>
                  )}
                </div>
                <div>
                  <div className={MARKET_SECTION_TITLE_CLASS}>
                    {t("experts.marketTaskExamples")}
                  </div>
                  {detailLoading ? (
                    <Spin size="small" />
                  ) : selectedTaskExamples.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      {selectedTaskExamples.map((text, idx) => (
                        <div
                          key={`${text}-${idx}`}
                          className="line-clamp-2 overflow-hidden rounded-md border border-border bg-muted px-3 py-2.5 text-left text-xs leading-[1.45] text-muted-foreground"
                          title={text}
                        >
                          {text}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className={MARKET_WORKFLOW_EMPTY_CLASS}>
                      {t("experts.marketTaskExamplesEmpty")}
                    </div>
                  )}
                </div>
                <div>
                  <div className={MARKET_SECTION_TITLE_CLASS}>
                    {t("experts.marketWorkflowPrompt")}
                  </div>
                  {detailLoading ? (
                    <div className={MARKET_WORKFLOW_PREVIEW_CLASS}>
                      <Spin size="small" />
                    </div>
                  ) : workflowDoc.body ||
                    workflowDoc.meta.version ||
                    workflowDoc.meta.children.length > 0 ? (
                    <div className="flex min-w-0 flex-col gap-2.5">
                      {(workflowDoc.meta.displayName ||
                        workflowDoc.meta.version ||
                        workflowDoc.meta.packageType ||
                        workflowDoc.meta.children.length > 0) && (
                        <div className="rounded-md border border-border bg-muted px-3.5 py-3">
                          <div className="mb-2 text-[11px] font-semibold tracking-[0.04em] text-muted-foreground">
                            {t("experts.marketWorkflowMeta")}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {workflowDoc.meta.displayName && (
                              <Tag bordered={false}>
                                {workflowDoc.meta.displayName}
                              </Tag>
                            )}
                            {workflowDoc.meta.version && (
                              <Tag bordered={false}>
                                {t("experts.marketWorkflowVersion", {
                                  version: workflowDoc.meta.version,
                                })}
                              </Tag>
                            )}
                            {workflowDoc.meta.packageType && (
                              <Tag bordered={false}>
                                {workflowDoc.meta.packageType}
                              </Tag>
                            )}
                          </div>
                          {workflowDoc.meta.children.length > 0 && (
                            <div className="mt-2.5">
                              <div className="mb-1.5 text-xs text-muted-foreground">
                                {t("experts.marketWorkflowChildren")}
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {workflowDoc.meta.children.map((slug) => (
                                  <Tag key={slug}>{slug}</Tag>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      {workflowDoc.body ? (
                        <div className={MARKET_WORKFLOW_PREVIEW_CLASS}>
                          <Markdown
                            content={workflowDoc.body}
                            className="octop-expert-workflow-markdown"
                          />
                        </div>
                      ) : (
                        <div className={MARKET_WORKFLOW_PREVIEW_CLASS}>
                          <span className={MARKET_WORKFLOW_EMPTY_CLASS}>
                            {t("experts.marketWorkflowEmpty")}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className={MARKET_WORKFLOW_PREVIEW_CLASS}>
                      <span className={MARKET_WORKFLOW_EMPTY_CLASS}>
                        {t("experts.marketWorkflowEmpty")}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          {selected ? (
            <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
              <Button
                type="primary"
                size="large"
                block
                icon={<Download size={14} />}
                onClick={() => openCreate(selected)}
              >
                {installedExpertIds.has(selected.id)
                  ? t("experts.createAgainFromMarket")
                  : t("experts.createFromMarket")}
              </Button>
            </SheetFooter>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
