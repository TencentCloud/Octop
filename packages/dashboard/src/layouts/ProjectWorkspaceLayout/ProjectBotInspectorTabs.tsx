import type { CSSProperties, FormEvent, ReactNode } from "react";
import type { TFunction } from "i18next";
import { Button, Input, cn } from "@octop/ui";
import {
  Bot,
  ChevronRight,
  FileText,
  Lightbulb,
  Plus,
  Search,
  Sparkles,
  Users,
} from "lucide-react";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { TeamMemberSummary } from "@/api/modules/teams";
import type { AtomItem } from "@/api/modules/memoryDashboard";
import type { AgentProfileSkill } from "@/components/agentProfileContext";
import type { OctopAgent } from "@/context/AgentContext";
import { ExpertIcon, metaForFile } from "@/components/iconForName";
import {
  incomingShareProps,
  SharedAvatarMark,
} from "@/components/SharedResourceBadge";
import { ManagedAvatarMark } from "@/pages/Experts/components/ManagedAvatarMark";
import { DEFAULT_SKILL_EMOJI } from "@/pages/Agent/Skills/skillMarkdown";
import type { SkillLabelInput } from "@/pages/Agent/Skills/skillDisplayNames";
import {
  resolveSubagentAccent,
  subagentAccentIconStyle,
} from "@/utils/expertColor";

export const DEFAULT_ACCENT = "#0d9488";
const SKILL_ICON_ACCENT = "#8B5CF6";

export function tint(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

function skillIconStyle(hasImage: boolean): CSSProperties {
  return {
    color: SKILL_ICON_ACCENT,
    background: hasImage ? "transparent" : tint(SKILL_ICON_ACCENT, 12),
  };
}

function stateTone(state?: string | null): { dot: string; pill: string } {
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

export function StateBadge({
  state,
  busy = false,
  t,
  className,
}: {
  state?: string | null;
  busy?: boolean;
  t: TFunction;
  className?: string;
}) {
  const key = state || "unknown";
  const tone = stateTone(key);
  return (
    <span
      data-slot="inspector-state"
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full px-2 text-[11px] leading-none font-medium whitespace-nowrap",
        tone.pill,
        className,
      )}
    >
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          busy ? "animate-pulse bg-amber-500" : tone.dot,
        )}
        aria-hidden
      />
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

function InspectorEntityRow({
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
          data-slot="inspector-row-title"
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
    "group flex w-full min-w-0 items-start gap-2.5 rounded-lg px-2 py-2 text-left";
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          base,
          "cursor-pointer border-0 bg-transparent transition-colors duration-150 hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none",
        )}
      >
        {content}
      </button>
    );
  }
  return <div className={base}>{content}</div>;
}

export function RowSkeletons({ count = 3 }: { count?: number }) {
  return (
    <div className="flex flex-col gap-1.5" aria-busy="true">
      {Array.from({ length: count }, (_, idx) => (
        <div
          key={idx}
          className="flex items-center gap-2.5 rounded-lg px-2 py-2"
        >
          <div className="size-8 shrink-0 animate-pulse rounded-lg bg-muted" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="h-3.5 w-2/5 animate-pulse rounded bg-muted" />
            <div className="h-3 w-3/5 animate-pulse rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

function EmptyCard({
  icon,
  title,
  hint,
  action,
}: {
  icon: ReactNode;
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-border/55 bg-muted/20 px-4 py-6 text-center dark:border-white/8 dark:bg-white/2">
      <div className="mx-auto flex size-8 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground dark:bg-white/6">
        {icon}
      </div>
      <div className="mt-2.5 text-[13px] font-medium text-foreground">
        {title}
      </div>
      {hint ? (
        <p className="mt-1 mb-0 text-xs leading-relaxed text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function MembersTabBody({
  members,
  agents,
  viewerId,
  t,
}: {
  members: TeamMemberSummary[];
  agents: OctopAgent[];
  viewerId: string | number | undefined;
  t: TFunction;
}) {
  if (members.length === 0) {
    return (
      <EmptyCard
        icon={<Users className="size-4" aria-hidden />}
        title={t("chat.teamProfile.emptyMembers")}
      />
    );
  }
  return (
    <div className="flex flex-col gap-0.5">
      {members.map((member) => {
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
          <InspectorEntityRow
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
      })}
    </div>
  );
}

export function ConfigTabBody({
  files,
  loading,
  ready,
  onOpenFile,
  t,
}: {
  files: string[];
  loading: boolean;
  ready: boolean;
  onOpenFile: (path: string) => void;
  t: TFunction;
}) {
  return (
    <div className="space-y-2.5">
      <p className="m-0 px-1 text-xs leading-relaxed text-muted-foreground">
        {t("chat.agentProfile.configHint")}
      </p>
      {loading ? (
        <RowSkeletons count={3} />
      ) : files.length === 0 ? (
        <EmptyCard
          icon={<FileText className="size-4" aria-hidden />}
          title={
            ready
              ? t("experts.noWorkspaceFiles")
              : t("workspace.requiresRunning")
          }
        />
      ) : (
        <div className="flex flex-col gap-0.5">
          {files.map((file) => {
            const basename = file.replace(/^\//, "");
            const meta = metaForFile(basename, t);
            return (
              <InspectorEntityRow
                key={file}
                onClick={() => onOpenFile(file)}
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
                    <ChevronRight className="size-3" aria-hidden />
                  </span>
                }
                description={basename}
                descriptionMono
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SkillsTabBody({
  skills,
  filteredSkills,
  loading,
  skillQuery,
  onSkillQueryChange,
  skillDisplayName,
  onOpenCatalog,
  t,
}: {
  skills: AgentProfileSkill[];
  filteredSkills: AgentProfileSkill[];
  loading: boolean;
  skillQuery: string;
  onSkillQueryChange: (value: string) => void;
  skillDisplayName: (skill: SkillLabelInput) => string;
  onOpenCatalog: () => void;
  t: TFunction;
}) {
  return (
    <div className="space-y-2.5">
      <p className="m-0 px-1 text-xs leading-relaxed text-muted-foreground">
        {t("chat.agentProfile.skillsHint")}
      </p>
      {skills.length > 4 ? (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={skillQuery}
            onChange={(e) => onSkillQueryChange(e.target.value)}
            placeholder={t("project.bot.searchSkills", "搜技能…")}
            className="h-8 border-border/45 bg-muted/35 pl-8 text-xs focus-visible:border-border/60 focus-visible:ring-0 dark:border-white/6 dark:bg-white/4 dark:focus-visible:border-white/10"
          />
        </div>
      ) : null}
      {loading ? (
        <RowSkeletons count={3} />
      ) : filteredSkills.length === 0 ? (
        <EmptyCard
          icon={<Sparkles className="size-4" aria-hidden />}
          title={t("experts.noSkillFiles")}
          action={
            skills.length === 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-3 text-xs"
                onClick={onOpenCatalog}
              >
                <span>{t("chat.agentProfile.viewAll")}</span>
                <ChevronRight className="size-3" aria-hidden />
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="flex flex-col gap-0.5">
          {filteredSkills.map((skill) => {
            const iconUrl = skill.icon_url?.trim();
            const label = skillDisplayName(skill);
            const enabled = skill.enabled !== false;
            return (
              <InspectorEntityRow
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
          })}
        </div>
      )}
    </div>
  );
}

export function SubagentsTabBody({
  subagents,
  loading,
  onOpenCatalog,
  t,
}: {
  subagents: AgentSubagentSummary[];
  loading: boolean;
  onOpenCatalog: () => void;
  t: TFunction;
}) {
  return (
    <div className="space-y-2.5">
      <p className="m-0 px-1 text-xs leading-relaxed text-muted-foreground">
        {t("experts.subagentFilesHint")}
      </p>
      {loading ? (
        <RowSkeletons count={3} />
      ) : subagents.length === 0 ? (
        <EmptyCard
          icon={<Bot className="size-4" aria-hidden />}
          title={t("experts.noSubagentFiles")}
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-3 text-xs"
              onClick={onOpenCatalog}
            >
              <span>{t("chat.agentProfile.viewAll")}</span>
              <ChevronRight className="size-3" aria-hidden />
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-0.5">
          {subagents.map((sub) => (
            <InspectorEntityRow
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
                <span className="inline-block h-5 max-w-36 truncate rounded-md bg-muted px-1.5 font-mono text-[11px] leading-5 text-muted-foreground">
                  {sub.slug}
                </span>
              }
              description={sub.description}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function MemoryTabBody({
  displayName,
  memoryQuery,
  onMemoryQueryChange,
  atoms,
  loading,
  addingMemory,
  onSetAddingMemory,
  newMemoryText,
  onNewMemoryTextChange,
  savingMemory,
  memoryError,
  onClearMemoryError,
  onSaveMemory,
  t,
}: {
  displayName: string;
  memoryQuery: string;
  onMemoryQueryChange: (value: string) => void;
  atoms: AtomItem[];
  loading: boolean;
  addingMemory: boolean;
  onSetAddingMemory: (adding: boolean) => void;
  newMemoryText: string;
  onNewMemoryTextChange: (value: string) => void;
  savingMemory: boolean;
  memoryError: string | null;
  onClearMemoryError: () => void;
  onSaveMemory: (e: FormEvent) => Promise<void>;
  t: TFunction;
}) {
  const hasQuery = Boolean(memoryQuery.trim());
  const showSearch = atoms.length > 0 || hasQuery;
  return (
    <div className="space-y-3">
      {showSearch ? (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={memoryQuery}
            onChange={(e) => onMemoryQueryChange(e.target.value)}
            placeholder={t("project.bot.searchMemory", "搜 {{name}} 的记忆", {
              name: displayName,
            })}
            className="h-8 border-border/45 bg-muted/35 pl-8 text-xs focus-visible:border-border/60 focus-visible:ring-0 dark:border-white/6 dark:bg-white/4 dark:focus-visible:border-white/10"
          />
        </div>
      ) : null}

      {addingMemory ? (
        <form
          onSubmit={(e) => void onSaveMemory(e)}
          className="space-y-2 rounded-xl border border-border/45 bg-muted/25 p-3 dark:border-white/6 dark:bg-white/3"
        >
          <Input
            value={newMemoryText}
            onChange={(e) => onNewMemoryTextChange(e.target.value)}
            placeholder={t(
              "project.bot.memoryPlaceholder",
              "写下一条偏好或约定…",
            )}
            autoFocus
            className="h-8 text-xs"
          />
          {memoryError ? (
            <div className="text-[11px] text-destructive">{memoryError}</div>
          ) : null}
          <div className="flex items-center justify-end gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => {
                onSetAddingMemory(false);
                onNewMemoryTextChange("");
                onClearMemoryError();
              }}
            >
              {t("common.cancel", "取消")}
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-6 px-2.5 text-xs"
              disabled={!newMemoryText.trim() || savingMemory}
            >
              {t("common.save", "保存")}
            </Button>
          </div>
        </form>
      ) : null}

      {loading ? (
        <div className="py-6 text-center text-xs text-muted-foreground">
          {t("common.loading", "加载中…")}
        </div>
      ) : atoms.length > 0 ? (
        <div className="space-y-2">
          {!addingMemory ? (
            <button
              type="button"
              onClick={() => onSetAddingMemory(true)}
              className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-dashed border-border/45 bg-transparent py-1.5 text-xs text-muted-foreground transition-colors hover:border-border/60 hover:bg-muted/40 hover:text-foreground dark:border-white/8 dark:hover:border-white/12"
            >
              <Plus className="size-3.5" aria-hidden />
              <span>{t("project.bot.addMemory", "记一条")}</span>
            </button>
          ) : null}
          {atoms.map((atom) => (
            <div
              key={atom.id}
              className="rounded-lg border border-border/40 bg-muted/25 px-3 py-2 text-xs leading-relaxed text-foreground dark:border-white/5 dark:bg-white/3"
            >
              {atom.assertion}
            </div>
          ))}
        </div>
      ) : !addingMemory ? (
        <EmptyCard
          icon={<Lightbulb className="size-4" aria-hidden />}
          title={
            hasQuery
              ? t("project.bot.noMemoryMatch", "没有匹配的记忆")
              : t("project.bot.noMemoryTitle", "还没有记忆")
          }
          hint={
            hasQuery
              ? undefined
              : t(
                  "project.bot.noMemoryHint",
                  "在长期协作中学到的偏好与约定会沉淀在这里，你也可以随时手动记下规则。",
                )
          }
          action={
            hasQuery ? undefined : (
              <Button
                type="button"
                size="sm"
                className="h-7 gap-1 px-3 text-xs"
                onClick={() => onSetAddingMemory(true)}
              >
                <Plus className="size-3.5" aria-hidden />
                <span>{t("project.bot.addFirstMemory", "记下第一条")}</span>
              </Button>
            )
          }
        />
      ) : null}
    </div>
  );
}
