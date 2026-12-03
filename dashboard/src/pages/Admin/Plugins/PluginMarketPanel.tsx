import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Drawer, Empty, Input, Result, Tag } from "antd";
import { message } from "@/utils/antdMessage";
import {
  ArrowUpCircle,
  Check,
  Download,
  RefreshCw,
  Search,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import { pluginsApi, type MarketPlugin } from "../../../api/modules/plugins";
import { OctopEmptyMascot } from "../../../components/EmptyState";
import PillScroller from "../../../components/PillScroller";
import { CardSkeleton } from "../../../components/Skeleton";
import { apiErrorMessage } from "../../../utils/apiError";
import { isCatalogNetworkError } from "../../../utils/networkError";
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
} from "../../../components/OctopCard";
import styles from "./index.module.less";
import { PluginDetailIdentity } from "./PluginDetailIdentity";
import { PluginIconView } from "./PluginIconView";
import { PLUGIN_GROUP_ORDER, isKnownPluginGroup } from "./pluginGroups";
import { notifyPluginsChanged } from "./pluginsEvents";

const GROUP_ALL = "all";

function matchesMarketQuery(row: MarketPlugin, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    row.id,
    row.name,
    row.description,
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
          prev ? rows.find((row) => row.id === prev.id) ?? prev : prev,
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
    return byGroup.filter((row) => matchesMarketQuery(row, keyword));
  }, [activeGroup, items, keyword]);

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
    <div className={styles.panel}>
      {!catalogFailed && (
        <div className={styles.toolbar}>
          <div className={styles.toolbarLeft}>
            {loading ? null : (
              <span className={styles.toolbarCount}>
                {t("plugins.totalMarket", { count: filtered.length })}
              </span>
            )}
          </div>
          <div className={cx(styles.toolbarRight, styles.marketToolbarRight)}>
            <Input
              className={styles.marketSearch}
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

      {!catalogFailed && !keyword.trim() && groupOptions.length > 1 ? (
        <PillScroller
          className={styles.marketGroupScroller}
          options={groupOptions}
          active={activeGroup}
          onSelect={setActiveGroup}
          prevLabel={t("experts.marketScenePrev")}
          nextLabel={t("experts.marketSceneNext")}
        />
      ) : null}

      <div className={styles.listScroll}>
        {loading ? (
          <div className={styles.loadingSkeleton}>
            <CardSkeleton
              count={6}
              containerStyle={{
                gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
                rowGap: 16,
                columnGap: 12,
                padding: "4px 0 24px",
              }}
            />
          </div>
        ) : catalogFailed ? (
          <div className={styles.marketStage}>
            <Result
              className={styles.marketLoadResult}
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
          <OctopCardGrid className={styles.cardGrid}>
            {filtered.map((row) => {
              const installed = !!row.installed;
              const canUpdate = !!row.update_available;
              const desc =
                row.error || row.description || t("plugins.noDescription");
              const okStyle = {
                color: "#52c41a",
                background: "rgba(82, 196, 26, 0.12)",
              } as const;
              return (
                <OctopCard
                  key={row.id}
                  clickable
                  role="button"
                  tabIndex={0}
                  onClick={() => setDetail(row)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setDetail(row);
                  }}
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
                          <OctopCardState style={okStyle}>
                            {t("plugins.marketUpdateAvailable")}
                          </OctopCardState>
                        ) : installed ? (
                          <OctopCardState style={okStyle}>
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
                        {t("plugins.clickToViewDetails")}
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

      <Drawer
        title={t("plugins.detailTitle")}
        open={!!detail}
        onClose={() => setDetail(null)}
        width={520}
        destroyOnHidden
      >
        {detail ? (
          <div className={styles.drawerContent}>
            <PluginDetailIdentity
              icon={detail.icon}
              name={detail.name}
              id={detail.id}
              description={detail.description}
              error={detail.error}
              version={detail.version}
              crossOrigin="anonymous"
              trailing={
                detail.installed_version ? (
                  <Tag bordered={false}>
                    {t("plugins.marketInstalled")} v{detail.installed_version}
                  </Tag>
                ) : null
              }
            />
            {(detail.requires || []).length > 0 ? (
              <section className={styles.drawerSection}>
                <h4 className={styles.drawerSectionTitle}>
                  {t("plugins.colRequires")}
                </h4>
                <div className={styles.requiresTags}>
                  {detail.requires!.map((req) => (
                    <Tag key={req}>{req}</Tag>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
