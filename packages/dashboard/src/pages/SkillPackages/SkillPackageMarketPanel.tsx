import { useCallback, useEffect, useRef, useState } from "react";
import { Spin, Tooltip } from "@/ui";
import { EmptyState } from "../../components/EmptyState";
import { Download, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  expertMarketApi,
  type MarketExpert,
} from "../../api/modules/expertMarket";
import { skillPackagesApi } from "../../api/modules/skillPackages";
import type { SkillPackageDetail } from "../../api/types/skillPackage";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFlag,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardTitleBlock,
} from "../../components/OctopCard";
import { pickLocale } from "../../utils/localizedText";
import { showApiError } from "../../utils/showApiToast";
import {
  GRID_COUNT_CLASS,
  GRID_TOOLBAR_CLASS,
  GRID_TOOLBAR_RIGHT_CLASS,
  SPINNING_CLASS,
  TOOLBAR_ICON_BTN_CLASS,
} from "../Agent/Skills/skillStyles";
import { PackageIcon } from "./PackageIcon";

interface SkillPackageMarketPanelProps {
  onCreated: (pkg: SkillPackageDetail) => void;
}

export function SkillPackageMarketPanel({
  onCreated,
}: SkillPackageMarketPanelProps) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<MarketExpert[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [importingSlug, setImportingSlug] = useState<string | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const lang = i18n.language.startsWith("zh") ? "zh" : "en";

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const response = await expertMarketApi.list("", "", { skillset: true });
      setItems(response.items);
    } catch (error) {
      showApiError(
        error,
        tRef.current("skillPackages.loadFailed"),
        tRef.current,
      );
    } finally {
      if (silent) setRefreshing(false);
      else setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      setLoading(true);
      try {
        const response = await expertMarketApi.list("", "", { skillset: true });
        if (active) setItems(response.items);
      } catch (error) {
        if (active) {
          showApiError(
            error,
            tRef.current("skillPackages.loadFailed"),
            tRef.current,
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const importSkillset = async (expert: MarketExpert) => {
    if (importingSlug) return;
    setImportingSlug(expert.slug);
    try {
      const pkg = await skillPackagesApi.fromSkillHub({ slug: expert.slug });
      await onCreated(pkg);
    } catch (error) {
      showApiError(error, t("skillPackages.importFailed"), t);
    } finally {
      setImportingSlug(null);
    }
  };

  if (loading) {
    return (
      <div style={{ display: "grid", placeItems: "center", minHeight: 240 }}>
        <Spin />
      </div>
    );
  }

  return (
    <div>
      <div className={GRID_TOOLBAR_CLASS}>
        <span className={GRID_COUNT_CLASS}>
          {t("skillPackages.marketTotal", { count: items.length })}
        </span>
        <div className={GRID_TOOLBAR_RIGHT_CLASS}>
          <Tooltip title={t("common.refresh")}>
            <button
              type="button"
              className={TOOLBAR_ICON_BTN_CLASS}
              disabled={refreshing}
              onClick={() => void load({ silent: true })}
            >
              <RefreshCw
                size={14}
                className={refreshing ? SPINNING_CLASS : undefined}
              />
            </button>
          </Tooltip>
        </div>
      </div>
      {items.length === 0 ? (
        <EmptyState
          variant="mascot"
          description={t("skillPackages.marketEmpty")}
        />
      ) : (
        <OctopCardGrid>
          {items.map((expert) => {
            const name = pickLocale(expert.label, lang) || expert.slug;
            const description = pickLocale(expert.description, lang);
            const skillCount =
              expert.skill_count ?? expert.skill_slugs?.length ?? 0;
            return (
              <OctopCard key={expert.slug}>
                <OctopCardHeader>
                  <OctopCardIcon
                    style={{
                      color: "var(--primary)",
                      backgroundColor: "transparent",
                    }}
                  >
                    <PackageIcon
                      iconUrl={expert.icon_url ?? undefined}
                      iconName={expert.icon_name ?? undefined}
                      size={expert.icon_url ? 44 : 26}
                      imageClassName={
                        expert.icon_url
                          ? "block size-full rounded-[inherit] object-cover"
                          : undefined
                      }
                    />
                  </OctopCardIcon>
                  <OctopCardTitleBlock>
                    <OctopCardNameRow>
                      <OctopCardName>{name}</OctopCardName>
                      <OctopCardFlag>
                        {t("skillPackages.skillCount", { count: skillCount })}
                      </OctopCardFlag>
                    </OctopCardNameRow>
                    <OctopCardId
                      value={expert.slug}
                      label={t("skills.idLabel")}
                      copyTitle={t("skills.copyId")}
                    />
                  </OctopCardTitleBlock>
                </OctopCardHeader>
                <OctopCardDesc title={description || undefined}>
                  {description || t("skillPackages.noDescription")}
                </OctopCardDesc>
                <OctopCardFooter>
                  <OctopCardFooterStart />
                  <OctopCardFooterRight>
                    <OctopCardOutlineBtn
                      disabled={Boolean(importingSlug)}
                      onClick={() => void importSkillset(expert)}
                    >
                      <Download size={13} />
                      {importingSlug === expert.slug
                        ? t("common.loading")
                        : t("skillPackages.addAsPackage")}
                    </OctopCardOutlineBtn>
                  </OctopCardFooterRight>
                </OctopCardFooter>
              </OctopCard>
            );
          })}
        </OctopCardGrid>
      )}
    </div>
  );
}
