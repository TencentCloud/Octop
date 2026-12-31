import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { Tooltip, cn } from "@octop/ui";
import { ChevronDown, ChevronRight, Info } from "lucide-react";
import type { TFunction } from "i18next";
import { isAgentChatReady } from "../utils/agentError";
import { isTeamAgent } from "../utils/teamAgent";
import MbtiPersonaTag from "./MbtiPersonaTag";
import { CopyableResourceId } from "./CopyableResourceId";
import { ExpertIcon, metaForFile } from "@/components/iconForName";
import {
  ManagedAvatarMark,
  managedRunnerId,
} from "../pages/Experts/components/ManagedAvatarMark";
import { incomingShareProps, SharedAvatarMark } from "./SharedResourceBadge";
import { DEFAULT_SKILL_EMOJI } from "../pages/Agent/Skills/skillMarkdown";
import {
  resolveSubagentAccent,
  subagentAccentIconStyle,
} from "../utils/expertColor";
import { useAgentProfileContext } from "./agentProfileContext";

export const SKILL_ICON_ACCENT = "#8B5CF6";
const DEFAULT_ACCENT = "#0d9488";

/** Theme-safe translucent version of an accent colour. */
function tint(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

export function skillIconStyle(hasImage: boolean): {
  color: string;
  background: string;
} {
  return {
    color: SKILL_ICON_ACCENT,
    background: hasImage ? "transparent" : tint(SKILL_ICON_ACCENT, 10),
  };
}

type StateTone = { dot: string; pill: string };

function stateTone(state?: string | null): StateTone {
  switch (state) {
    case "running":
      return { dot: "bg-success", pill: "bg-success/10 text-success" };
    case "starting":
    case "stopping":
      return {
        dot: "bg-warning animate-pulse",
        pill: "bg-warning/10 text-warning",
      };
    case "failed":
    case "error":
      return {
        dot: "bg-destructive",
        pill: "bg-destructive/10 text-destructive",
      };
    default:
      return {
        dot: "bg-muted-foreground/50",
        pill: "bg-muted text-muted-foreground",
      };
  }
}

function StateBadge({
  state,
  t,
  className,
}: {
  state?: string | null;
  t: TFunction;
  className?: string;
}) {
  const key = state || "unknown";
  const tone = stateTone(key);
  return (
    <span
      data-slot="profile-state"
      className={cn(
        "inline-flex h-5.5 shrink-0 items-center gap-1.5 rounded-full px-2 text-[11px] leading-none font-medium whitespace-nowrap",
        tone.pill,
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full", tone.dot)} aria-hidden />
      {t(`common.agentState.${key}`, { defaultValue: key })}
    </span>
  );
}

function IconTile({
  style,
  children,
}: {
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div
      className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg text-[15px] leading-none"
      style={style}
    >
      {children}
    </div>
  );
}

/**
 * One row inside a profile section: icon, title line (with an optional
 * trailing badge) and an optional description below.
 */
export function ProfileEntityRow({
  icon,
  title,
  trailing,
  description,
  descriptionMono = false,
  onClick,
}: {
  icon: ReactNode;
  title: ReactNode;
  trailing?: ReactNode;
  description?: ReactNode;
  descriptionMono?: boolean;
  onClick?: () => void;
}) {
  const content = (
    <>
      {icon}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 pt-px">
        <div
          data-slot="profile-row-title"
          className="flex min-h-5 min-w-0 items-center gap-2"
        >
          <span className="min-w-0 truncate text-[13px] leading-5 font-medium text-foreground">
            {title}
          </span>
          {trailing ? (
            <span className="ml-auto inline-flex shrink-0 items-center">
              {trailing}
            </span>
          ) : null}
        </div>
        {description ? (
          <div
            className={cn(
              "text-xs leading-normal text-muted-foreground",
              descriptionMono
                ? "truncate font-mono text-[11px]"
                : "line-clamp-2 wrap-break-word",
            )}
          >
            {description}
          </div>
        ) : null}
      </div>
    </>
  );
  const base =
    "group flex w-full min-w-0 items-start gap-3 rounded-lg px-2 py-2 text-left";
  if (onClick) {
    return (
      <button
        type="button"
        className={cn(
          base,
          "cursor-pointer border-0 bg-transparent transition-colors duration-150 hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none",
        )}
        onClick={onClick}
      >
        {content}
      </button>
    );
  }
  return <div className={base}>{content}</div>;
}

function ProfileSection({
  id,
  title,
  count,
  hint,
  action,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: ReactNode;
  count?: number | null;
  hint?: ReactNode;
  action?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const bodyId = `${id}-body`;
  return (
    <section id={id} className="group/section scroll-mt-3">
      <div
        data-slot="profile-section-divider"
        aria-hidden
        className="mx-4 h-px bg-border/60 group-first/section:hidden"
      />
      <div className="py-3.5">
        <div className="flex items-center gap-2 px-4">
          <button
            type="button"
            data-slot="profile-section-header"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={onToggle}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left"
          >
            <ChevronDown
              size={14}
              aria-hidden
              className={cn(
                "shrink-0 text-muted-foreground transition-transform duration-200",
                !open && "-rotate-90",
              )}
            />
            <span className="truncate text-sm font-semibold text-foreground">
              {title}
            </span>
            {count != null ? (
              <span
                data-slot="profile-section-count"
                className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] leading-none font-medium text-muted-foreground tabular-nums"
              >
                {count}
              </span>
            ) : null}
          </button>
          {action}
        </div>
        {open ? (
          <div id={bodyId} className="mt-1.5 px-2">
            {hint ? (
              <p className="m-0 px-2 pb-1.5 text-xs leading-normal text-muted-foreground">
                {hint}
              </p>
            ) : null}
            {children}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function SectionAction({
  label,
  disabled,
  title,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}) {
  const button = (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-md border-0 bg-transparent px-1.5 py-1 text-xs leading-none whitespace-nowrap text-primary transition-colors hover:enabled:bg-primary/10 disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-50"
    >
      {label}
      <ChevronRight size={12} aria-hidden />
    </button>
  );
  if (!title) return button;
  return (
    <Tooltip title={title}>
      <span className="inline-flex">{button}</span>
    </Tooltip>
  );
}

function EmptyRow({ children }: { children: ReactNode }) {
  return (
    <div className="px-2 py-2.5 text-xs text-muted-foreground">{children}</div>
  );
}

function ProfileSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex animate-pulse flex-col divide-y divide-border"
    >
      <div>
        <div>
          <div className="h-16 bg-muted" />
          <div className="-mt-8 flex flex-col gap-3 px-4 pb-4">
            <div className="w-fit rounded-[14px] bg-card p-1">
              <div className="size-14 rounded-[10px] bg-muted" />
            </div>
            <div className="h-5 w-2/5 rounded bg-muted" />
            <div className="h-3 w-3/5 rounded bg-muted" />
            <div className="h-3 w-4/5 rounded bg-muted" />
          </div>
        </div>
        <div className="mx-4 h-px bg-border/60" />
        <div className="grid grid-cols-3 divide-x divide-border/60">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-1.5 px-4 py-3">
              <div className="h-5 w-8 rounded bg-muted" />
              <div className="h-3 w-12 rounded bg-muted" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-2.5 px-4 py-3.5">
        <div className="h-4 w-24 rounded bg-muted" />
        <div className="h-11 rounded-lg bg-muted" />
        <div className="h-11 rounded-lg bg-muted" />
      </div>
    </div>
  );
}

type SectionKey = "members" | "config" | "skills" | "subagents";

export function AgentProfileBody() {
  const {
    loading,
    agent,
    t,
    detail,
    visibleTeamMembers,
    agents,
    viewerId,
    workspaceFiles,
    setWorkspaceDrawerOpen,
    filesLoading,
    displayName,
    openFileView,
    agentSkills,
    setSkillCatalogOpen,
    skillDisplayName,
    subagents,
    setSubagentCatalogOpen,
  } = useAgentProfileContext();
  const idPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [collapsed, setCollapsed] = useState<
    Partial<Record<SectionKey, boolean>>
  >({});

  if (loading) {
    return <ProfileSkeleton />;
  }

  if (!agent) {
    return null;
  }

  const isTeam = isTeamAgent(agent);
  const ready = isAgentChatReady(agent.state);
  const accent = agent.color || DEFAULT_ACCENT;
  const name = detail?.name ?? agent.name;
  const description =
    detail?.description || agent.description || t("chat.agentNoDescription");
  const defaultModel = agent.default_model?.trim();

  const sectionId = (key: SectionKey) => `profile-${idPrefix}-${key}`;
  const isOpen = (key: SectionKey) => !collapsed[key];
  const toggle = (key: SectionKey) =>
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  const jumpTo = (key: SectionKey) => {
    setCollapsed((prev) => ({ ...prev, [key]: false }));
    document
      .getElementById(sectionId(key))
      ?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const configCount = filesLoading ? null : workspaceFiles.length;
  const stats: Array<{
    key: SectionKey;
    label: string;
    value: number | null;
  }> = isTeam
    ? [
        {
          key: "members",
          label: t("chat.agentProfile.sections.members"),
          value: visibleTeamMembers.length,
        },
        {
          key: "config",
          label: t("chat.agentProfile.sections.configFiles"),
          value: configCount,
        },
      ]
    : [
        {
          key: "config",
          label: t("chat.agentProfile.sections.configFiles"),
          value: configCount,
        },
        {
          key: "skills",
          label: t("chat.agentProfile.sections.skills"),
          value: agentSkills.length,
        },
        {
          key: "subagents",
          label: t("chat.agentProfile.sections.subagents"),
          value: subagents.length,
        },
      ];

  return (
    <div
      data-slot="profile-body"
      className="flex flex-col divide-y divide-border"
    >
      {/* Block 1: Overview (identity + stats) */}
      <div data-slot="profile-overview">
        {/* Identity */}
        <section data-slot="profile-hero">
          <div
            aria-hidden
            className="h-16"
            style={{
              background: `linear-gradient(120deg, ${tint(accent, 30)} 0%, ${tint(accent, 10)} 55%, transparent 100%)`,
            }}
          />
          <div className="-mt-8 flex flex-col gap-3 px-4 pb-4">
            <div className="flex items-end justify-between gap-3">
              <SharedAvatarMark {...incomingShareProps(agent)}>
                <ManagedAvatarMark runner={managedRunnerId(agent)}>
                  <div className="rounded-[14px] bg-card p-1 shadow-sm">
                    <div
                      className="flex size-14 items-center justify-center rounded-[10px]"
                      style={{ color: accent, background: tint(accent, 14) }}
                    >
                      <ExpertIcon
                        iconUrl={agent.icon_url}
                        iconName={agent.icon_name}
                        size={28}
                      />
                    </div>
                  </div>
                </ManagedAvatarMark>
              </SharedAvatarMark>
              <StateBadge state={agent.state} t={t} className="mb-1" />
            </div>

            <div className="flex min-w-0 flex-col gap-1">
              <h3 className="m-0 text-lg leading-snug font-semibold wrap-break-word text-foreground">
                {name}
              </h3>
              <CopyableResourceId
                label={isTeam ? t("experts.teamId") : t("experts.agentId")}
                value={agent.agent_id}
                copyTitle={
                  isTeam ? t("experts.copyTeamId") : t("experts.copyAgentId")
                }
                className="min-w-0"
              />
            </div>

            <p className="m-0 text-[13px] leading-[1.65] whitespace-pre-wrap wrap-break-word text-muted-foreground">
              {description}
            </p>

            {isTeam ? (
              <div className="flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs leading-normal text-muted-foreground">
                <Info size={14} className="mt-px shrink-0" aria-hidden />
                <span>{t("chat.teamProfile.hostNote")}</span>
              </div>
            ) : (
              <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-t border-border/60 pt-3 text-xs">
                <dt className="text-muted-foreground">
                  {t("experts.table.persona")}
                </dt>
                <dd className="m-0 min-w-0">
                  <MbtiPersonaTag value={agent.persona_mbti} />
                </dd>
                {defaultModel ? (
                  <>
                    <dt className="text-muted-foreground">
                      {t("experts.defaultModel")}
                    </dt>
                    <dd className="m-0 min-w-0 truncate font-mono text-xs text-foreground">
                      {defaultModel}
                    </dd>
                  </>
                ) : null}
              </dl>
            )}
          </div>
        </section>

        <div aria-hidden className="mx-4 h-px bg-border/60" />

        {/* At a glance */}
        <div
          data-slot="profile-stats"
          className={cn(
            "grid divide-x divide-border/60",
            isTeam ? "grid-cols-2" : "grid-cols-3",
          )}
        >
          {stats.map((stat) => (
            <button
              key={stat.key}
              type="button"
              onClick={() => jumpTo(stat.key)}
              className="flex min-w-0 cursor-pointer flex-col items-start gap-0.5 border-0 bg-transparent px-4 py-3 text-left transition-colors duration-150 hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
            >
              <span className="text-lg leading-6 font-semibold text-foreground tabular-nums">
                {stat.value ?? "–"}
              </span>
              <span className="max-w-full truncate text-xs text-muted-foreground">
                {stat.label}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Block 2: Sections */}
      <div data-slot="profile-sections" className="flex flex-col">
        {/* Team members */}
        {isTeam ? (
          <ProfileSection
            id={sectionId("members")}
            title={t("chat.agentProfile.sections.members")}
            count={visibleTeamMembers.length}
            open={isOpen("members")}
            onToggle={() => toggle("members")}
          >
            {visibleTeamMembers.length === 0 ? (
              <EmptyRow>{t("chat.teamProfile.emptyMembers")}</EmptyRow>
            ) : (
              visibleTeamMembers.map((member) => {
                const memberAccent = member.color || DEFAULT_ACCENT;
                const memberAgent = agents.find(
                  (item) => item.agent_id === member.agent_id,
                );
                const shareSource =
                  memberAgent ??
                  (member.user_id != null && viewerId != null
                    ? {
                        is_shared: member.is_shared,
                        is_owner: Number(member.user_id) === Number(viewerId),
                        user_id: member.user_id,
                      }
                    : null);
                return (
                  <ProfileEntityRow
                    key={member.agent_id}
                    icon={
                      <SharedAvatarMark {...incomingShareProps(shareSource)}>
                        <ManagedAvatarMark runner={member.managed_runner}>
                          <IconTile
                            style={{
                              color: memberAccent,
                              background: tint(memberAccent, 12),
                            }}
                          >
                            <ExpertIcon
                              iconUrl={member.icon_url}
                              iconName={member.icon_name}
                              size={16}
                            />
                          </IconTile>
                        </ManagedAvatarMark>
                      </SharedAvatarMark>
                    }
                    title={member.name}
                    trailing={<StateBadge state={member.state} t={t} />}
                    description={member.agent_id}
                    descriptionMono
                  />
                );
              })
            )}
          </ProfileSection>
        ) : null}

        {/* Config files */}
        <ProfileSection
          id={sectionId("config")}
          title={t("chat.agentProfile.sections.configFiles")}
          count={configCount}
          hint={t("chat.agentProfile.configHint")}
          open={isOpen("config")}
          onToggle={() => toggle("config")}
          action={
            <SectionAction
              label={t("chat.agentProfile.viewAll")}
              disabled={!ready}
              title={ready ? undefined : t("workspace.requiresRunning")}
              onClick={() => {
                if (ready) setWorkspaceDrawerOpen(true);
              }}
            />
          }
        >
          {filesLoading ? (
            <div className="flex flex-col gap-1.5 px-2 py-1" aria-busy="true">
              {[0, 1].map((i) => (
                <div
                  key={i}
                  className="h-11 animate-pulse rounded-lg bg-muted"
                />
              ))}
            </div>
          ) : workspaceFiles.length === 0 ? (
            <EmptyRow>
              {ready
                ? t("experts.noWorkspaceFiles")
                : t("workspace.requiresRunning")}
            </EmptyRow>
          ) : (
            workspaceFiles.map((file) => {
              const basename = displayName(file);
              const meta = metaForFile(basename, t);
              return (
                <ProfileEntityRow
                  key={file}
                  onClick={() => void openFileView(file)}
                  icon={
                    <IconTile
                      style={{
                        color: meta.color,
                        background: tint(meta.color, 12),
                      }}
                    >
                      {meta.icon}
                    </IconTile>
                  }
                  title={meta.label}
                  trailing={
                    <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground transition-colors group-hover:text-primary">
                      {t("common.view")}
                      <ChevronRight size={12} aria-hidden />
                    </span>
                  }
                  description={basename}
                  descriptionMono
                />
              );
            })
          )}
        </ProfileSection>

        {!isTeam ? (
          <>
            {/* Skills */}
            <ProfileSection
              id={sectionId("skills")}
              title={t("chat.agentProfile.sections.skills")}
              count={agentSkills.length}
              hint={t("chat.agentProfile.skillsHint")}
              open={isOpen("skills")}
              onToggle={() => toggle("skills")}
              action={
                <SectionAction
                  label={t("chat.agentProfile.viewAll")}
                  onClick={() => setSkillCatalogOpen(true)}
                />
              }
            >
              {agentSkills.length === 0 ? (
                <EmptyRow>{t("experts.noSkillFiles")}</EmptyRow>
              ) : (
                agentSkills.map((skill) => {
                  const iconUrl = skill.icon_url?.trim();
                  const label = skillDisplayName(skill);
                  const enabled = skill.enabled !== false;
                  return (
                    <ProfileEntityRow
                      key={skill.slug ?? skill.name}
                      icon={
                        <IconTile style={skillIconStyle(Boolean(iconUrl))}>
                          {iconUrl ? (
                            <img
                              src={iconUrl}
                              alt={label}
                              className="block size-full object-cover"
                            />
                          ) : (
                            skill.emoji?.trim() || DEFAULT_SKILL_EMOJI
                          )}
                        </IconTile>
                      }
                      title={label}
                      trailing={
                        <span
                          className={cn(
                            "inline-flex h-5 items-center rounded-full px-2 text-[11px] leading-none font-medium",
                            enabled
                              ? "bg-success/10 text-success"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {enabled ? t("common.enabled") : t("common.disabled")}
                        </span>
                      }
                      description={skill.description}
                    />
                  );
                })
              )}
            </ProfileSection>

            {/* Subagents */}
            <ProfileSection
              id={sectionId("subagents")}
              title={t("chat.agentProfile.sections.subagents")}
              count={subagents.length}
              hint={t("experts.subagentFilesHint")}
              open={isOpen("subagents")}
              onToggle={() => toggle("subagents")}
              action={
                <SectionAction
                  label={t("chat.agentProfile.viewAll")}
                  onClick={() => setSubagentCatalogOpen(true)}
                />
              }
            >
              {subagents.length === 0 ? (
                <EmptyRow>{t("experts.noSubagentFiles")}</EmptyRow>
              ) : (
                subagents.map((sub) => (
                  <ProfileEntityRow
                    key={sub.slug}
                    icon={
                      <IconTile
                        style={subagentAccentIconStyle(
                          resolveSubagentAccent(sub.color),
                        )}
                      >
                        {sub.emoji ?? "🤖"}
                      </IconTile>
                    }
                    title={sub.name}
                    trailing={
                      <span className="inline-block h-5 max-w-40 truncate rounded-md bg-muted px-1.5 font-mono text-[11px] leading-5 text-muted-foreground">
                        {sub.slug}
                      </span>
                    }
                    description={sub.description}
                  />
                ))
              )}
            </ProfileSection>
          </>
        ) : null}
      </div>
    </div>
  );
}
