import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Empty,
  Input,
  Result,
  Tag,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { message } from "@/utils/message";
import {
  ArrowUpCircle,
  Check,
  Download,
  RefreshCw,
  Search,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { pluginsApi, type MarketPlugin } from "@/api/modules/plugins";
import { OctopEmptyMascot } from "@/components/EmptyState";
import PillScroller from "@/components/PillScroller";
import { CardSkeleton } from "@/components/Skeleton";
import { apiErrorMessage } from "@/utils/apiError";
import { isCatalogNetworkError } from "@/utils/networkError";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHint,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardState,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import {
  PLUGIN_CARD_GRID_CLASS,
  PLUGIN_DRAWER_CONTENT_CLASS,
  PLUGIN_DRAWER_SECTION_CLASS,
  PLUGIN_DRAWER_SECTION_TITLE_CLASS,
  PLUGIN_LIST_SCROLL_CLASS,
  PLUGIN_PANEL_CLASS,
  PLUGIN_REQUIRES_TAGS_CLASS,
  PLUGIN_TOOLBAR_CLASS,
  PLUGIN_TOOLBAR_COUNT_CLASS,
  PLUGIN_TOOLBAR_RIGHT_CLASS,
} from "@/components/plugins/pluginStyles";
import { PluginDetailIdentity } from "./PluginDetailIdentity";
import { PluginIconView } from "@/components/plugins/PluginIconView";
import {
  PLUGIN_GROUP_ORDER,
  isKnownPluginGroup,
} from "@/components/plugins/pluginGroups";
import { notifyPluginsChanged } from "./pluginsEvents";

const GROUP_ALL = "all";

function matchesMarketQuery(
  row: MarketPlugin,
  query: string,
  officialLabel: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    row.id,
    row.name,
    row.description,
    row.author?.trim() || officialLabel,
    row.kind,
    row.group,
    row.version,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(q);
}

export function PluginMarketPanel() {
  const { t } = useTranslation();
  const [items, setItems] = useState<MarketPlugin[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [networkFailure, setNetworkFailure] = useState(false);
  const itemsRef = useRef(items);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MarketPlugin | null>(null);
  const [activeGroup, setActiveGroup] = useState<string>(GROUP_ALL);
  const [keyword, setKeyword] = useState("");
  itemsRef.current = items;

  const fetchMarket = useCallback(
    async (force = false) => {
      if (force) setRefreshing(true);
      else setLoading(true);
      try {
        const rows = await pluginsApi.listMarket();
        setItems(rows);
        setDetail((prev) =>
          prev ? (rows.find((row) => row.id === prev.id) ?? prev) : prev,
        );
        setLoadFailed(false);
        setNetworkFailure(false);
      } catch (err) {
        const network = isCatalogNetworkError(err, "NETWORK_ERROR");
        setNetworkFailure(network);
        setLoadFailed(true);
        if (itemsRef.current.length > 0) {
          message.error(
            network
              ? t("apiErrors.NETWORK_ERROR")
              : t("plugins.marketUnavailable"),
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void fetchMarket();
  }, [fetchMarket]);

  const handleInstall = async (row: MarketPlugin) => {
    setInstallingId(row.id);
    try {
      await pluginsApi.installFromMarket(row.id, row.version);
      message.success(
        row.update_available
          ? t("plugins.marketUpdateSuccess")
          : t("plugins.installSuccess"),
      );
      notifyPluginsChanged();
      await fetchMarket(true);
    } catch (err) {
      message.error(apiErrorMessage(err, t("plugins.installFailed"), t));
    } finally {
      setInstallingId(null);
    }
  };

  const groupOptions = useMemo(() => {
    const present = new Set<string>();
    for (const row of items) {
      const g = (row.group || "").trim().toLowerCase();
      if (g) present.add(g);
    }
    const ordered = PLUGIN_GROUP_ORDER.filter((g) => present.has(g));
    const extras = [...present]
      .filter((g) => !isKnownPluginGroup(g))
      .sort((a, b) => a.localeCompare(b));
    return [
      { value: GROUP_ALL, label: t("plugins.groupAll") },
      ...ordered.map((g) => ({
        value: g,
        label: t(`plugins.groups.${g}`),
      })),
      ...extras.map((g) => ({
        value: g,
        label: t("plugins.groupUnknown"),
      })),
    ];
  }, [items, t]);

  const filtered = useMemo(() => {
    const byGroup =
      keyword.trim() || activeGroup === GROUP_ALL
        ? items
        : items.filter(
            (row) => (row.group || "").trim().toLowerCase() === activeGroup,
          );
    if (!keyword.trim()) return byGroup;
    const officialLabel = t("plugins.officialAuthor");
    return byGroup.filter((row) =>
      matchesMarketQuery(row, keyword, officialLabel),
    );
  }, [activeGroup, items, keyword, t]);

  useEffect(() => {
    if (
      activeGroup !== GROUP_ALL &&
      !groupOptions.some((opt) => opt.value === activeGroup)
    ) {
      setActiveGroup(GROUP_ALL);
    }
  }, [activeGroup, groupOptions]);

  const catalogFailed = loadFailed && items.length === 0;

  return (
    <div className={PLUGIN_PANEL_CLASS}>
      {!catalogFailed && (
        <div className={cn(PLUGIN_TOOLBAR_CLASS, "gap-x-3 gap-y-2.5")}>
          <div className="flex min-w-0 flex-[1_1_280px] items-center gap-3 max-md:basis-full">
            {loading ? null : (
              <span className={PLUGIN_TOOLBAR_COUNT_CLASS}>
                {t("plugins.totalMarket", { count: filtered.length })}
              </span>
            )}
            {!keyword.trim() && groupOptions.length > 1 ? (
              <PillScroller
                className="m-0 min-w-0 flex-1"
                options={groupOptions}
                active={activeGroup}
                onSelect={setActiveGroup}
                prevLabel={t("experts.marketScenePrev")}
                nextLabel={t("experts.marketSceneNext")}
              />
            ) : null}
          </div>
          <div
            className={cn(
              PLUGIN_TOOLBAR_RIGHT_CLASS,
              "min-w-0 flex-none flex-nowrap justify-end max-md:w-full",
            )}
          >
            <Input
              className="w-55 min-w-0 max-md:w-auto max-md:flex-1"
              prefix={<Search size={14} />}
              allowClear
              value={keyword}
              placeholder={t("plugins.marketSearchPlaceholder")}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <Button
              aria-label={t("plugins.marketRefresh")}
              title={t("plugins.marketRefresh")}
              icon={<RefreshCw size={14} />}
              loading={refreshing}
              onClick={() => void fetchMarket(true)}
            />
          </div>
        </div>
      )}

      <div className={PLUGIN_LIST_SCROLL_CLASS}>
        {loading ? (
          <CardSkeleton
            count={6}
            containerStyle={{
              gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
              rowGap: 16,
              columnGap: 12,
              padding: "4px 0 24px",
            }}
          />
        ) : catalogFailed ? (
          <div className="flex min-h-60 w-full flex-1 items-center justify-center">
            <Result
              className="p-4"
              icon={<OctopEmptyMascot size={120} />}
              title={t("plugins.marketLoadError")}
              subTitle={
                networkFailure
                  ? t("apiErrors.NETWORK_ERROR")
                  : t("plugins.marketUnavailable")
              }
              extra={
                <Button
                  type="primary"
                  loading={refreshing}
                  onClick={() => void fetchMarket(true)}
                >
                  {t("common.retry")}
                </Button>
              }
            />
          </div>
        ) : filtered.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              items.length === 0
                ? t("plugins.marketEmpty")
                : keyword.trim()
                  ? t("plugins.marketSearchEmpty")
                  : t("plugins.emptyGroup")
            }
          />
        ) : (
          <OctopCardGrid className={PLUGIN_CARD_GRID_CLASS}>
            {filtered.map((row) => {
              const installed = !!row.installed;
              const canUpdate = !!row.update_available;
              const desc =
                row.error || row.description || t("plugins.noDescription");
              return (
                <OctopCard
                  key={row.id}
                  clickable
                  onClick={() => setDetail(row)}
                >
                  <OctopCardHeader>
                    <OctopCardIcon style={{ background: "transparent" }}>
                      <PluginIconView
                        icon={row.icon}
                        size={44}
                        crossOrigin="anonymous"
                        fadeIn
                      />
                    </OctopCardIcon>
                    <OctopCardTitleBlock>
                      <OctopCardNameRow>
                        <OctopCardName>{row.name || row.id}</OctopCardName>
                        {canUpdate ? (
                          <OctopCardState tone="success">
                            {t("plugins.marketUpdateAvailable")}
                          </OctopCardState>
                        ) : installed ? (
                          <OctopCardState tone="success">
                            {t("plugins.marketInstalled")}
                          </OctopCardState>
                        ) : null}
                      </OctopCardNameRow>
                      <OctopCardId
                        value={row.id}
                        label={t("skills.idLabel")}
                        copyTitle={t("skills.copyId")}
                      />
                    </OctopCardTitleBlock>
                  </OctopCardHeader>
                  <OctopCardDesc title={desc}>{desc}</OctopCardDesc>
                  <OctopCardFooter>
                    <OctopCardFooterStart>
                      <OctopCardHint>
                        {row.author?.trim() || t("plugins.officialAuthor")}
                      </OctopCardHint>
                    </OctopCardFooterStart>
                    <OctopCardFooterRight onClick={(e) => e.stopPropagation()}>
                      {canUpdate ? (
                        <OctopCardOutlineBtn
                          disabled={installingId === row.id}
                          onClick={() => void handleInstall(row)}
                        >
                          <ArrowUpCircle size={13} />
                          {installingId === row.id
                            ? t("common.loading")
                            : t("plugins.marketUpdate")}
                        </OctopCardOutlineBtn>
                      ) : installed ? (
                        <OctopCardOutlineBtn disabled>
                          <Check size={13} />
                          {t("plugins.marketInstalled")}
                        </OctopCardOutlineBtn>
                      ) : (
                        <OctopCardOutlineBtn
                          disabled={installingId === row.id}
                          onClick={() => void handleInstall(row)}
                        >
                          <Download size={13} />
                          {installingId === row.id
                            ? t("common.loading")
                            : t("plugins.marketInstall")}
                        </OctopCardOutlineBtn>
                      )}
                    </OctopCardFooterRight>
                  </OctopCardFooter>
                </OctopCard>
              );
            })}
          </OctopCardGrid>
        )}
      </div>

      <Sheet
        open={!!detail}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDetail(null);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("plugins.detailTitle")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            {detail ? (
              <div className={PLUGIN_DRAWER_CONTENT_CLASS}>
                <PluginDetailIdentity
                  icon={detail.icon}
                  name={detail.name}
                  id={detail.id}
                  description={detail.description}
                  author={detail.author}
                  error={detail.error}
                  version={detail.version}
                  crossOrigin="anonymous"
                  trailing={
                    detail.installed_version ? (
                      <Tag bordered={false}>
                        {t("plugins.marketInstalled")} v
                        {detail.installed_version}
                      </Tag>
                    ) : null
                  }
                />
                {(detail.requires || []).length > 0 ? (
                  <section className={PLUGIN_DRAWER_SECTION_CLASS}>
                    <h4 className={PLUGIN_DRAWER_SECTION_TITLE_CLASS}>
                      {t("plugins.colRequires")}
                    </h4>
                    <div className={PLUGIN_REQUIRES_TAGS_CLASS}>
                      {detail.requires!.map((req) => (
                        <Tag key={req}>{req}</Tag>
                      ))}
                    </div>
                  </section>
                ) : null}
              </div>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
