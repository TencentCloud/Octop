// dashboard/src/pages/Agent/Skills/components/SkillHubTab.tsx
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Button, Input, Spin } from "antd";
import { message } from "@/utils/antdMessage";

import { CircleCheck, Download, Link, RefreshCw, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import PillScroller from "../../../../components/PillScroller";
import { request } from "../../../../api/request";
import { apiErrorMessage } from "../../../../utils/apiError";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFlag,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHint,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../../components/OctopCard";
import { SkillHubDetailDrawer } from "./SkillHubDetailDrawer";
import type { SkillHubSkill } from "./SkillHubDetailDrawer";
import { loadRankingsCache, saveRankingsCache } from "./skillHubCache";
import {
  skillHubInstallPath,
  skillHubRankingsPath,
  skillHubSearchPath,
  skillListPath,
  type SkillInstallTarget,
} from "./skillInstallTarget";
import styles from "../index.module.less";

interface SkillHubTabProps {
  /** Install destination: agent workspace or global skill package. */
  target: SkillInstallTarget | null;
  /** Called after a successful install (e.g. refresh package detail). */
  onInstalled?: () => void;
  /** When set, cards pick a skill instead of installing it. */
  onPick?: (skill: SkillHubSkill) => void;
  pickedSlugs?: ReadonlySet<string>;
}

type RankingType = "recommended" | "trending" | "hot" | "newest";

const RANKING_TABS: { key: RankingType; labelKey: string }[] = [
  { key: "recommended", labelKey: "skills.rankingRecommended" },
  { key: "trending", labelKey: "skills.rankingTrending" },
  { key: "hot", labelKey: "skills.rankingHot" },
  { key: "newest", labelKey: "skills.rankingNewest" },
];

interface RankingsResponse {
  rankings?: Record<string, { section?: string; skills?: SkillHubSkill[] }>;
  errors?: Record<string, string>;
}

function requiresApiKey(skill: SkillHubSkill): boolean {
  const v = skill.labels?.["requires_api_key"];
  return v === true || v === "true";
}

function skillDesc(skill: SkillHubSkill): string {
  return skill.description_zh || skill.description || "";
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return "";
}

function localizedPair(
  zh: string,
  en: string,
): { zh?: string; en?: string } | undefined {
  const pair: { zh?: string; en?: string } = {};
  if (zh) pair.zh = zh;
  if (en && en !== zh) pair.en = en;
  return Object.keys(pair).length > 0 ? pair : undefined;
}

export function hubInstallPresentation(skill: SkillHubSkill): {
  label?: { zh?: string; en?: string };
  summary?: { zh?: string; en?: string };
} {
  const raw = skill as SkillHubSkill & Record<string, unknown>;
  return {
    label: localizedPair(
      firstText(raw.display_name_zh, raw.displayName, skill.name),
      firstText(raw.display_name_en, raw.displayNameEn),
    ),
    summary: localizedPair(
      firstText(skill.description_zh, raw.summary_zh, skill.description),
      firstText(raw.description_en, raw.summary_en),
    ),
  };
}

function normalizeHubSkill(raw: Record<string, unknown>): SkillHubSkill {
  const slug = String(raw.slug ?? raw.name ?? "");
  return {
    ...(raw as unknown as SkillHubSkill),
    slug,
    name: String(raw.name ?? raw.display_name_zh ?? raw.display_name ?? slug),
    iconUrl:
      (raw.iconUrl as string | null | undefined) ??
      (raw.icon_url as string | null | undefined) ??
      null,
  };
}

export default function SkillHubTab({
  target,
  onInstalled,
  onPick,
  pickedSlugs,
}: SkillHubTabProps) {
  const { t } = useTranslation();
  const [hubSkills, setHubSkills] = useState<SkillHubSkill[]>([]);
  const [rankings, setRankings] = useState<Record<string, SkillHubSkill[]>>(
    () => loadRankingsCache() ?? {},
  );
  const [activeRanking, setActiveRanking] =
    useState<RankingType>("recommended");
  const [loading, setLoading] = useState(
    () => Object.keys(loadRankingsCache() ?? {}).length === 0,
  );
  const [searching, setSearching] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchKeyword, setSearchKeyword] = useState("");
  const [selectedSkill, setSelectedSkill] = useState<SkillHubSkill | null>(
    null,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [installingSlug, setInstallingSlug] = useState<string | null>(null);
  const [installedSlugs, setInstalledSlugs] = useState<Set<string>>(new Set());
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const agentId = target?.type === "agent" ? target.agentId : undefined;
  const packageId = target?.type === "package" ? target.packageId : undefined;

  const browseTarget = useMemo<SkillInstallTarget>(() => {
    if (target?.type === "browse") {
      return { type: "browse" };
    }
    if (target?.type === "package" && packageId) {
      return { type: "package", packageId };
    }
    return { type: "agent", agentId: agentId ?? "_" };
  }, [target?.type, agentId, packageId]);

  const installTarget = useMemo<SkillInstallTarget | null>(() => {
    if (target?.type === "package" && packageId) {
      return { type: "package", packageId };
    }
    if (target?.type === "agent" && agentId) {
      return { type: "agent", agentId };
    }
    return null;
  }, [target?.type, agentId, packageId]);

  const fetchRankings = useCallback(
    async (force = false) => {
      if (!force) {
        const cached = loadRankingsCache();
        if (cached && Object.keys(cached).length > 0) {
          setRankings(cached);
          setLoading(false);
          return;
        }
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setLoadError(null);
      try {
        const resp = await request<RankingsResponse>(
          skillHubRankingsPath(browseTarget),
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          const sections = resp?.rankings ?? {};
          const map: Record<string, SkillHubSkill[]> = {};
          for (const key of Object.keys(sections)) {
            map[key] = (sections[key]?.skills ?? []).map((skill) =>
              normalizeHubSkill(skill as unknown as Record<string, unknown>),
            );
          }
          setRankings(map);
          if (Object.keys(resp?.errors ?? {}).length === 0) {
            saveRankingsCache(map);
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setLoadError(
            err instanceof Error
              ? err.message
              : "Failed to load SkillHub rankings",
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [browseTarget],
  );

  const fetchHubSkills = useCallback(
    async (query: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setSearching(true);
      setLoadError(null);
      try {
        const results = await request<Record<string, unknown>[]>(
          skillHubSearchPath(browseTarget, query),
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          setHubSkills((results ?? []).map(normalizeHubSkill));
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setLoadError(
            err instanceof Error ? err.message : "Failed to search SkillHub",
          );
        }
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    },
    [browseTarget],
  );

  useEffect(() => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    if (!searchKeyword) {
      void fetchRankings();
      return;
    }
    debounceTimer.current = setTimeout(() => {
      void fetchHubSkills(searchKeyword.trim());
    }, 350);
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [searchKeyword, fetchRankings, fetchHubSkills]);

  useEffect(() => {
    if (!installTarget) {
      setInstalledSlugs(new Set());
      return;
    }
    request<Array<{ name: string; slug?: string }>>(
      skillListPath(installTarget),
    )
      .then((rows) =>
        setInstalledSlugs(new Set((rows ?? []).map((r) => r.slug ?? r.name))),
      )
      .catch(() => {
        // non-critical: installed indicators may be stale
      });
  }, [installTarget]);

  const isInstalled = useCallback(
    (slug: string) => pickedSlugs?.has(slug) || installedSlugs.has(slug),
    [installedSlugs, pickedSlugs],
  );

  const handleInstall = useCallback(
    async (skill: SkillHubSkill) => {
      if (onPick) {
        onPick(skill);
        setDrawerOpen(false);
        return;
      }
      if (installingSlug) return;
      if (!installTarget) {
        message.warning(t("skills.noAgentSelected"));
        return;
      }
      setDrawerOpen(false);
      setInstallingSlug(skill.slug);
      try {
        const presentation = hubInstallPresentation(skill);
        const body: Record<string, unknown> = {
          skill_name: skill.slug,
          icon_url: skill.iconUrl ?? null,
          label: presentation.label,
          summary: presentation.summary,
          overwrite: true,
        };
        if (installTarget.type === "agent") {
          body.enable = true;
        }
        const result = await request<{ installed: boolean; name: string }>(
          skillHubInstallPath(installTarget),
          {
            method: "POST",
            body: JSON.stringify(body),
          },
        );
        if (result?.installed) {
          message.success(t("skills.installSuccess"));
          setInstalledSlugs((prev) => new Set([...prev, skill.slug]));
          onInstalled?.();
        } else {
          message.error(t("skills.installFailed"));
        }
      } catch (err) {
        message.error(apiErrorMessage(err, t("skills.installFailed"), t));
      } finally {
        setInstallingSlug(null);
      }
    },
    [installTarget, installingSlug, onInstalled, onPick, t],
  );

  const displaySkills = useMemo(() => {
    const base = searchKeyword ? hubSkills : rankings[activeRanking] ?? [];
    return base.slice().sort((a, b) => {
      const ai = isInstalled(a.slug) ? 0 : 1;
      const bi = isInstalled(b.slug) ? 0 : 1;
      return ai - bi;
    });
  }, [searchKeyword, hubSkills, rankings, activeRanking, isInstalled]);

  const handleCardClick = (skill: SkillHubSkill) => {
    setSelectedSkill(skill);
    setDrawerOpen(true);
  };

  if (loading && !searchKeyword) {
    return (
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          minHeight: 200,
        }}
      >
        <Spin size="large" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          minHeight: 200,
          gap: 16,
          paddingTop: 48,
        }}
      >
        <div style={{ color: "var(--fn-color-danger, #ff4d4f)" }}>
          {loadError}
        </div>
        <Button
          icon={<RefreshCw size={14} />}
          onClick={() => void fetchRankings(true)}
        >
          {t("common.refresh")}
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.skillHubContainer}>
      <div className={styles.skillHubTopRow}>
        {!searchKeyword ? (
          <PillScroller
            className={styles.rankingTabs}
            options={RANKING_TABS.map(({ key, labelKey }) => ({
              value: key,
              label: t(labelKey),
            }))}
            active={activeRanking}
            onSelect={(v) => setActiveRanking(v as RankingType)}
            prevLabel={t("experts.marketScenePrev")}
            nextLabel={t("experts.marketSceneNext")}
          />
        ) : null}
        <div className={styles.skillHubToolbar}>
          <Input
            className={styles.skillHubSearch}
            placeholder={t("skills.searchSkillHub")}
            value={searchKeyword}
            onChange={(e) => setSearchKeyword(e.target.value)}
            allowClear
            suffix={searching ? <Spin size="small" /> : undefined}
          />
          <Button
            icon={<Link size={14} />}
            href="https://skillhub.tencent.com/"
            target="_blank"
            type="text"
            size="small"
            style={{ color: "var(--fn-text-tertiary)" }}
          >
            {t("skills.skillHub")}
          </Button>
          <Button
            icon={<RefreshCw size={14} />}
            type="text"
            size="small"
            style={{ color: "var(--fn-text-tertiary)" }}
            onClick={() => void fetchRankings(true)}
          >
            {t("common.refresh")}
          </Button>
        </div>
      </div>

      {displaySkills.length === 0 ? (
        <div
          style={{
            color: "var(--fn-text-tertiary)",
            textAlign: "center",
            padding: "40px 0",
          }}
        >
          {t("skills.rankingsEmpty")}
        </div>
      ) : (
        <div className={styles.hubGrid}>
          {displaySkills.map((skill) => {
            const installed = isInstalled(skill.slug);
            const desc = skillDesc(skill) || t("skills.noDescription");
            return (
              <OctopCard
                key={skill.slug}
                className={styles.shrinkCard}
                clickable
                onClick={() => handleCardClick(skill)}
              >
                <OctopCardHeader>
                  <OctopCardIcon
                    style={
                      skill.iconUrl
                        ? undefined
                        : { color: "var(--fn-color-brand)" }
                    }
                  >
                    {skill.iconUrl ? (
                      <img
                        src={skill.iconUrl}
                        alt=""
                        style={{
                          width: "100%",
                          height: "100%",
                          borderRadius: "inherit",
                          objectFit: "cover",
                          display: "block",
                        }}
                      />
                    ) : (
                      <Zap size={26} fill="currentColor" />
                    )}
                  </OctopCardIcon>
                  <OctopCardTitleBlock>
                    <OctopCardNameRow>
                      <OctopCardName>{skill.name}</OctopCardName>
                      {installed ? (
                        <OctopCardState
                          style={{
                            color: "#52c41a",
                            background: "rgba(82, 196, 26, 0.12)",
                          }}
                        >
                          {t("skills.installed")}
                        </OctopCardState>
                      ) : null}
                      {skill.verified ? (
                        <CircleCheck
                          size={14}
                          style={{
                            color: "var(--fn-text-brand)",
                            flexShrink: 0,
                          }}
                        />
                      ) : null}
                      {requiresApiKey(skill) ? (
                        <OctopCardFlag>
                          {t("skills.requiresApiKey")}
                        </OctopCardFlag>
                      ) : null}
                    </OctopCardNameRow>
                    <OctopCardId
                      value={skill.slug}
                      label={t("skills.idLabel")}
                      copyTitle={t("skills.copyId")}
                    />
                  </OctopCardTitleBlock>
                </OctopCardHeader>
                <OctopCardDesc title={desc}>{desc}</OctopCardDesc>
                <OctopCardFooter>
                  <OctopCardFooterStart>
                    {typeof skill.downloads === "number" ? (
                      <OctopCardHint>
                        <Download size={12} style={{ marginRight: 4 }} />
                        {skill.downloads.toLocaleString()}
                      </OctopCardHint>
                    ) : null}
                  </OctopCardFooterStart>
                  <OctopCardFooterRight>
                    <OctopCardOutlineBtn
                      disabled={installingSlug === skill.slug}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleInstall(skill);
                      }}
                    >
                      {installingSlug === skill.slug ? (
                        t("common.loading")
                      ) : onPick ? (
                        installed ? (
                          t("experts.skillAlreadySelected")
                        ) : (
                          t("experts.pickSkill")
                        )
                      ) : installed ? (
                        <>
                          <RefreshCw size={13} />
                          {t("skills.reinstall")}
                        </>
                      ) : (
                        <>
                          <Download size={13} />
                          {t("skills.install")}
                        </>
                      )}
                    </OctopCardOutlineBtn>
                  </OctopCardFooterRight>
                </OctopCardFooter>
              </OctopCard>
            );
          })}
        </div>
      )}

      <SkillHubDetailDrawer
        open={drawerOpen}
        skill={selectedSkill}
        onClose={() => setDrawerOpen(false)}
        onInstall={(skill) => void handleInstall(skill)}
        installing={installingSlug === selectedSkill?.slug}
        isInstalled={!!selectedSkill && isInstalled(selectedSkill.slug)}
      />
    </div>
  );
}
