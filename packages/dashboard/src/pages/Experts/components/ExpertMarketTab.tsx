import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Result, Spin, cn } from "@octop/ui";
import { message } from "@/utils/message";

import { Layers, RefreshCw, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import PillScroller from "@/components/PillScroller";
import { expertMarketApi, type MarketExpert } from "@/api/modules/expertMarket";
import type { PublishedExpert } from "@/api/modules/publishedExperts";
import { PublishedExpertCard } from "./PublishedExpertCard";
import { OctopEmptyMascot } from "@/components/EmptyState";
import { CardSkeleton } from "@/components/Skeleton";
import { apiErrorMessage } from "@/utils/apiError";
import { isCatalogNetworkError } from "@/utils/networkError";
import {
  parseWorkflowFrontmatterMeta,
  splitMarkdownFrontmatter,
} from "@/utils/markdown";
import { MARKET_SCENE_FEATURED, visibleMarketExperts } from "./marketFeatured";
import { ExpertMarketCard, marketSceneLabel } from "./ExpertMarketCard";
import { ExpertMarketDetailSheet } from "./ExpertMarketDetailSheet";
import {
  CARD_GRID_CLASS,
  GRID_TOOLBAR_CLASS,
  GRID_TOOLBAR_RIGHT_CLASS,
  SPINNING_CLASS,
  TOOLBAR_ICON_BTN_CLASS,
} from "../expertStyles";

const MARKET_SOURCE_TAB_CLASS =
  "m-0 cursor-pointer appearance-none border-0 bg-transparent px-0 py-1 text-[15px] leading-5.5 font-medium whitespace-nowrap text-muted-foreground hover:text-muted-foreground";
const MARKET_SOURCE_TAB_ACTIVE_CLASS =
  "font-semibold text-foreground hover:text-foreground";
const MARKET_STAGE_CLASS =
  "flex min-h-60 w-full flex-1 items-center justify-center";
const EMPTY_STATE_CLASS =
  "flex flex-col items-center justify-center gap-2.5 px-5 py-15 text-center text-muted-foreground";
const EMPTY_HINT_CLASS =
  "max-w-[320px] text-[13px] leading-[1.6] text-muted-foreground";

interface ExpertMarketTabProps {
  onBrowsePeers?: () => void;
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

export default function ExpertMarketTab({
  onBrowsePeers,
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
      { value: SCENE_ALL, label: marketSceneLabel(SCENE_ALL, t) },
      ...scenes.map((scene) => ({
        value: scene,
        label: marketSceneLabel(scene, t),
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
      {onBrowsePeers && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{t("a2a.catalogHint")}</span>
          <button
            className="cursor-pointer font-medium underline"
            type="button"
            onClick={onBrowsePeers}
          >
            {t("a2a.catalog")}
          </button>
        </div>
      )}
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
              className="w-50 min-w-0 max-sm:w-auto max-sm:flex-[1_1_0]"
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
        (publishedCards ?? (
          <div className={EMPTY_STATE_CLASS}>
            <div className={EMPTY_HINT_CLASS}>
              {publishedLoading
                ? null
                : queryText
                  ? t("experts.filterEmpty")
                  : t("experts.published.emptyHint")}
            </div>
          </div>
        ))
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
              {visibleItems.map((expert) => (
                <ExpertMarketCard
                  key={expert.id}
                  expert={expert}
                  lang={lang}
                  installed={installedExpertIds.has(expert.id)}
                  onOpenDetail={(item) => void openDetail(item)}
                  onOpenCreate={openCreate}
                />
              ))}
            </div>
          )}
        </>
      )}

      <ExpertMarketDetailSheet
        selected={selected}
        lang={lang}
        detailLoading={detailLoading}
        installed={selected ? installedExpertIds.has(selected.id) : false}
        workflowDoc={workflowDoc}
        onClose={() => setSelected(null)}
        onOpenCreate={openCreate}
      />
    </div>
  );
}
