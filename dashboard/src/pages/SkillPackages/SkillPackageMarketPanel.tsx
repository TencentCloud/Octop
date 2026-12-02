import { useEffect, useRef, useState } from "react";
import { Empty, Spin } from "antd";
import { Download } from "lucide-react";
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
import { PackageIcon } from "./PackageIcon";

interface SkillPackageMarketPanelProps {
  onCreated: (pkg: SkillPackageDetail) => void;
}

export function SkillPackageMarketPanel({
  onCreated,
}: SkillPackageMarketPanelProps) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<MarketExpert[]>([]);
  const [loading, setLoading] = useState(false);
  const [importingSlug, setImportingSlug] = useState<string | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const lang = i18n.language.startsWith("zh") ? "zh" : "en";

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const response = await expertMarketApi.list("");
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
    };
    void load();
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

  if (items.length === 0) {
    return <Empty description={t("skillPackages.marketEmpty")} />;
  }

  return (
    <div>
      <p
        style={{
          margin: "0 0 8px",
          fontSize: 13,
          color: "var(--fn-text-secondary)",
        }}
      >
        {t("skillPackages.fromSkillHubHint")}
      </p>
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
                    color: "#8B5CF6",
                    backgroundColor: expert.icon_url
                      ? "transparent"
                      : "#8B5CF618",
                  }}
                >
                  <PackageIcon
                    iconUrl={expert.icon_url ?? undefined}
                    iconName={expert.icon_name ?? undefined}
                    size={expert.icon_url ? 42 : 22}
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
    </div>
  );
}
