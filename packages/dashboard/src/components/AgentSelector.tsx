import {
  Dropdown,
  Select,
  Spin,
  cn,
  type DefaultOptionType,
  type MenuProps,
} from "@octop/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { useAgent, type OctopAgent } from "../context/AgentContext";
import { ownedSoloExperts, ownedTeamAgents } from "../utils/sharedExpert";
import {
  labelSelectorGroups,
  nextPickerSelection,
  showSelectorGroupLabels,
  splitBarOverflow,
  type BarChipSize,
} from "../utils/agentSelector";
import { isTeamAgent } from "../utils/teamAgent";
import { ExpertIcon } from "@/components/iconForName";
import {
  ManagedAvatarMark,
  managedRunnerId,
} from "../pages/Experts/components/ManagedAvatarMark";
import { incomingShareProps, SharedAvatarMark } from "./SharedResourceBadge";
import RemoteExpertHint from "../pages/Chat/components/RemoteExpertHint";

const STATE_DOT_CLASS =
  "size-1.25 shrink-0 rounded-full bg-muted-foreground/70 data-[state=running]:bg-[#22c55e] data-[state=stopped]:bg-[#eab308] data-[state=created]:bg-[#eab308] data-[state=stopping]:bg-[#eab308] data-[state=starting]:bg-[#eab308] data-[state=failed]:bg-[#ef4444] data-[state=error]:bg-[#ef4444]";

const CHIP_ICON_CLASS =
  "inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-full leading-none text-(--chip-accent,var(--foreground)) [&_img]:block [&_svg]:block";

const OPTION_ICON_CLASS =
  "inline-flex size-3.5 shrink-0 items-center justify-center overflow-hidden rounded-full leading-none [&_img]:block [&_svg]:block";

interface AgentSelectorProps {
  style?: React.CSSProperties;
  className?: string;
  /** bar = chip row, more only on overflow; select = dropdown. */
  variant?: "auto" | "select" | "bar";
  showLabel?: boolean;
  /**
   * Include owned team hosts (memory / channels). Other pages stay
   * expert-only.
   */
  showTeams?: boolean;
  /** Tools / plugins / MBTI pages do not list managed experts. */
  hideManaged?: boolean;
  /**
   * 受控模式：只改这个面板自己的专家，不写入全局当前 Agent。
   * 传入 onChange 即生效。
   */
  value?: string | null;
  onChange?: (agentId: string) => void;
}

function agentAccent(agent: OctopAgent): string | null {
  const cfg = agent.config ?? {};
  const fromConfig = typeof cfg.color === "string" ? cfg.color : null;
  return agent.color || fromConfig || null;
}

function AgentIcon({
  agent,
  size,
  className,
  style,
}: {
  agent: OctopAgent;
  size: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  const photo = Boolean(agent.icon_url?.trim());
  return (
    <SharedAvatarMark {...incomingShareProps(agent)}>
      <ManagedAvatarMark runner={managedRunnerId(agent)}>
        <span className={className} style={style}>
          <ExpertIcon
            iconUrl={agent.icon_url}
            iconName={agent.icon_name}
            size={photo ? size : Math.max(12, Math.round(size * 0.55))}
          />
        </span>
      </ManagedAvatarMark>
    </SharedAvatarMark>
  );
}

function readBarChipSizes(
  measure: HTMLElement,
  showLabels: boolean,
): BarChipSize[] {
  const labelWidth = new Map<string, number>();
  if (showLabels) {
    for (const el of measure.querySelectorAll<HTMLElement>(
      "[data-group-label]",
    )) {
      labelWidth.set(el.dataset.groupKey ?? "", el.offsetWidth);
    }
  }
  return [...measure.querySelectorAll<HTMLElement>("[data-chip-id]")].map(
    (el) => {
      const groupKey = el.dataset.groupKey ?? "";
      return {
        id: el.dataset.chipId ?? "",
        width: el.offsetWidth,
        groupKey,
        groupLabelWidth: labelWidth.get(groupKey) ?? 0,
      };
    },
  );
}

function AgentChip({
  agent,
  active,
  onSelect,
  measure,
  groupKey,
}: {
  agent: OctopAgent;
  active: boolean;
  onSelect: (id: string) => void;
  measure?: boolean;
  groupKey?: string;
}) {
  const { t } = useTranslation();
  const accent = agentAccent(agent);
  const disconnected = Boolean(agent.bridge_disconnected);
  const title = disconnected
    ? `${agent.name} · ${t("agentSelector.disconnected")}`
    : (agent.description ?? agent.name);
  return (
    <button
      type="button"
      tabIndex={measure ? -1 : undefined}
      data-chip-id={measure ? agent.agent_id : undefined}
      data-group-key={measure ? groupKey : undefined}
      className={cn(
        "inline-flex h-7 max-w-57 cursor-pointer items-center gap-1.25 rounded-full border py-0.75 pr-2.5 pl-1.5 text-xs leading-none font-medium transition-[border-color,background-color,color] duration-150",
        active
          ? accent
            ? "border-[color-mix(in_srgb,var(--chip-accent)_45%,transparent)] bg-[color-mix(in_srgb,var(--chip-accent)_12%,var(--background))] text-foreground"
            : "border-foreground/25 bg-background text-foreground shadow-2xs"
          : "border-border bg-secondary text-secondary-foreground hover:border-[color-mix(in_srgb,var(--foreground)_20%,var(--border))] hover:bg-accent hover:text-accent-foreground",
        disconnected && "opacity-65",
      )}
      style={
        accent
          ? ({ "--chip-accent": accent } as React.CSSProperties)
          : undefined
      }
      onClick={() => onSelect(agent.agent_id)}
      title={title}
    >
      <AgentIcon agent={agent} size={16} className={CHIP_ICON_CLASS} />
      <span className="truncate leading-none">{agent.name}</span>
      <span
        className={STATE_DOT_CLASS}
        data-state={disconnected ? "failed" : agent.state}
      />
    </button>
  );
}

function moreItemLabel(agent: OctopAgent, disconnectedLabel: string) {
  const accent = agentAccent(agent);
  const disconnected = Boolean(agent.bridge_disconnected);
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 leading-none">
      <AgentIcon
        agent={agent}
        size={14}
        className={OPTION_ICON_CLASS}
        style={accent ? { color: accent } : undefined}
      />
      <span className="truncate leading-none">{agent.name}</span>
      {disconnected ? (
        <span className="truncate text-[11px] text-muted-foreground">
          {disconnectedLabel}
        </span>
      ) : null}
      <RemoteExpertHint agent={agent} compact />
      <span
        className={STATE_DOT_CLASS}
        data-state={disconnected ? "failed" : agent.state}
      />
    </span>
  );
}

/**
 * Agent picker for agent-scoped pages. Persists selection via AgentContext.
 */
export default function AgentSelector({
  style,
  className,
  variant = "auto",
  showLabel = true,
  showTeams = false,
  hideManaged = false,
  value,
  onChange,
}: AgentSelectorProps) {
  const { t } = useTranslation();
  const { agents, activeAgentId, setActiveAgent, loading } = useAgent(
    (state) => ({
      agents: state.agents,
      activeAgentId: state.activeAgentId,
      setActiveAgent: state.setActiveAgent,
      loading: state.loading,
    }),
  );
  const controlled = onChange !== undefined;
  const chosenId = controlled ? (value ?? null) : activeAgentId;
  const commit = (id: string) => {
    if (onChange) onChange(id);
    else setActiveAgent(id);
  };
  const soloSelectable = useMemo(
    () =>
      ownedSoloExperts(agents).filter(
        (agent) => !hideManaged || agent.kind !== "managed",
      ),
    [agents, hideManaged],
  );
  const allTeams = useMemo(() => ownedTeamAgents(agents), [agents]);
  const teamSelectable = useMemo(
    () => (showTeams ? allTeams : []),
    [allTeams, showTeams],
  );
  const selectable = useMemo(
    () => [...soloSelectable, ...teamSelectable],
    [soloSelectable, teamSelectable],
  );
  const expertsLabel = t("agentSelector.expertsGroup", "专家");
  const teamsLabel = t("agentSelector.teamsGroup", "团队");
  const expertGroups = useMemo(
    () =>
      labelSelectorGroups(soloSelectable, expertsLabel, (name) =>
        t("agentSelector.remoteKindGroup", {
          name,
          kind: expertsLabel,
          defaultValue: "{{name}}·{{kind}}",
        }),
      ),
    [expertsLabel, soloSelectable, t],
  );
  const teamGroups = useMemo(
    () =>
      labelSelectorGroups(teamSelectable, teamsLabel, (name) =>
        t("agentSelector.remoteKindGroup", {
          name,
          kind: teamsLabel,
          defaultValue: "{{name}}·{{kind}}",
        }),
      ),
    [t, teamSelectable, teamsLabel],
  );
  const showGroupLabels = showSelectorGroupLabels(
    expertGroups,
    teamSelectable.length,
  );
  const labeledGroups = [...expertGroups, ...teamGroups];
  const activeAgent = agents.find((agent) => agent.agent_id === chosenId);
  const activeIsHiddenTeam = Boolean(
    activeAgent && isTeamAgent(activeAgent) && !showTeams,
  );
  const activeIsHiddenManaged = Boolean(
    hideManaged && activeAgent?.kind === "managed",
  );
  const useBar = variant !== "select";
  const currentId =
    chosenId ?? (controlled ? undefined : selectable[0]?.agent_id);
  const barRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);

  useEffect(() => {
    if (controlled || loading) return;
    const next = nextPickerSelection(activeAgentId, agents, selectable);
    if (next === undefined) return;
    setActiveAgent(next);
  }, [activeAgentId, agents, controlled, loading, selectable, setActiveAgent]);

  useLayoutEffect(() => {
    if (!useBar) return;
    const bar = barRef.current;
    const measure = measureRef.current;
    if (!bar || !measure) return;

    const read = () => {
      const moreWidth =
        measure.querySelector<HTMLElement>("[data-more-sizer]")?.offsetWidth ??
        0;
      const { hiddenIds: next } = splitBarOverflow(
        readBarChipSizes(measure, showGroupLabels),
        currentId,
        bar.clientWidth,
        moreWidth,
      );
      setHiddenIds((prev) =>
        prev.length === next.length && prev.every((id, i) => id === next[i])
          ? prev
          : next,
      );
    };

    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [currentId, showGroupLabels, selectable, useBar]);

  if (loading) {
    return (
      <div
        className={cn(
          "flex w-full min-w-0 flex-col items-stretch gap-2",
          className,
        )}
        style={style}
      >
        <Spin size="small" />
      </div>
    );
  }

  if (
    selectable.length === 0 &&
    allTeams.length === 0 &&
    !activeIsHiddenManaged
  ) {
    return null;
  }

  const disconnectedLabel = t("agentSelector.disconnected");
  const selectOptions: DefaultOptionType[] = showGroupLabels
    ? labeledGroups.map((group) => ({
        label: group.disconnected
          ? `${group.label} · ${disconnectedLabel}`
          : group.label,
        options: group.agents.map((agent) =>
          selectOption(agent, disconnectedLabel),
        ),
      }))
    : selectable.map((agent) => selectOption(agent, disconnectedLabel));
  const hint = activeIsHiddenTeam
    ? t("agentSelector.teamNeedsExpert", {
        name: activeAgent?.name ?? "",
        defaultValue: "当前是团队「{{name}}」，此页请选择专家",
      })
    : activeIsHiddenManaged
      ? t("agentSelector.managedNeedsExpert", {
          name: activeAgent?.name ?? "",
          defaultValue: "当前是托管专家「{{name}}」，此页请选择其他专家",
        })
      : soloSelectable.length === 0 && allTeams.length > 0
        ? t("agentSelector.expertsRequired", "此页需要专家")
        : null;
  const heading = t("agentSelector.label", "专家");
  const moreLabel = t("agentSelector.more", "更多");
  const hidden = new Set(hiddenIds);
  const visibleGroups = labeledGroups
    .map((group) => ({
      ...group,
      agents: group.agents.filter((agent) => !hidden.has(agent.agent_id)),
    }))
    .filter((group) => group.agents.length > 0);
  const overflowGroups = labeledGroups
    .map((group) => ({
      ...group,
      agents: group.agents.filter((agent) => hidden.has(agent.agent_id)),
    }))
    .filter((group) => group.agents.length > 0);
  const showMore = overflowGroups.length > 0;
  const moreItems: MenuProps["items"] = showGroupLabels
    ? overflowGroups.map((group) => ({
        type: "group",
        key: `${group.key}-${group.label}`,
        label: group.disconnected
          ? `${group.label} · ${disconnectedLabel}`
          : group.label,
        children: group.agents.map((agent) => ({
          key: agent.agent_id,
          label: moreItemLabel(agent, disconnectedLabel),
        })),
      }))
    : overflowGroups.flatMap((group) =>
        group.agents.map((agent) => ({
          key: agent.agent_id,
          label: moreItemLabel(agent, disconnectedLabel),
        })),
      );

  const renderGroup = (
    group: (typeof labeledGroups)[number],
    measure: boolean,
  ) => {
    const groupKey = `${group.key}-${group.label}`;
    return (
      <div
        key={groupKey}
        className="flex shrink-0 flex-nowrap items-center gap-1.5"
      >
        {showGroupLabels ? (
          <span
            className="shrink-0 text-xs leading-none font-medium tracking-[0.02em] whitespace-nowrap text-muted-foreground"
            data-group-label={measure ? "" : undefined}
            data-group-key={measure ? groupKey : undefined}
          >
            {group.label}
            {group.disconnected ? ` · ${disconnectedLabel}` : ""}
          </span>
        ) : null}
        {group.agents.map((agent) => (
          <AgentChip
            key={agent.agent_id}
            agent={agent}
            active={agent.agent_id === currentId}
            onSelect={commit}
            measure={measure}
            groupKey={groupKey}
          />
        ))}
      </div>
    );
  };

  return (
    <div
      className={cn(
        "flex w-full min-w-0 flex-col items-stretch gap-2",
        className,
      )}
      style={style}
    >
      <div
        className={cn(
          "flex min-h-7 min-w-0 items-center gap-3",
          useBar && "h-7",
        )}
      >
        {showLabel && !showGroupLabels ? (
          <span className="shrink-0 text-xs leading-none font-medium tracking-[0.02em] text-muted-foreground">
            {heading}
          </span>
        ) : null}

        {useBar ? (
          selectable.length > 0 ? (
            <div
              className="relative flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-hidden"
              ref={barRef}
            >
              <div
                className="pointer-events-none invisible absolute top-0 left-0 flex flex-nowrap items-center gap-x-3.5 gap-y-1.5"
                ref={measureRef}
                aria-hidden
              >
                {labeledGroups.map((group) => renderGroup(group, true))}
                <button
                  type="button"
                  className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-0.5 border-0 bg-transparent px-1 text-xs leading-none text-muted-foreground hover:text-foreground/80"
                  data-more-sizer=""
                  tabIndex={-1}
                >
                  {moreLabel}
                  <ChevronDown size={12} aria-hidden />
                </button>
              </div>
              <div
                data-testid="agent-selector-chips"
                className="flex min-w-0 flex-nowrap items-center gap-x-3.5 gap-y-1.5"
              >
                {visibleGroups.map((group) => renderGroup(group, false))}
              </div>
              {showMore ? (
                <Dropdown
                  trigger={["click"]}
                  menu={{
                    className: "max-h-90 overflow-y-auto",
                    items: moreItems,
                    onClick: ({ key }) => commit(key),
                  }}
                >
                  <button
                    type="button"
                    className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-0.5 border-0 bg-transparent px-1 text-xs leading-none text-muted-foreground hover:text-foreground/80"
                  >
                    {moreLabel}
                    <ChevronDown size={12} aria-hidden />
                  </button>
                </Dropdown>
              ) : null}
            </div>
          ) : null
        ) : (
          <Select
            className="w-full min-w-40 max-w-70"
            value={
              currentId &&
              selectable.some((agent) => agent.agent_id === currentId)
                ? currentId
                : undefined
            }
            placeholder={heading}
            onChange={(id) => commit(id)}
            listHeight={360}
            popupMatchSelectWidth={320}
            optionLabelProp="label"
            options={selectOptions}
            optionRender={(opt) => {
              const agent = selectable.find((a) => a.agent_id === opt.value);
              if (!agent) return opt.label;
              const accent = agentAccent(agent);
              const disconnected = Boolean(agent.bridge_disconnected);
              return (
                <div className="flex min-w-0 items-center gap-1.5">
                  <AgentIcon
                    agent={agent}
                    size={14}
                    className={OPTION_ICON_CLASS}
                    style={accent ? { color: accent } : undefined}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-foreground">
                      {agent.name}
                    </div>
                    {disconnected ? (
                      <div className="truncate text-[11px] text-muted-foreground">
                        {disconnectedLabel}
                      </div>
                    ) : agent.description ? (
                      <div className="truncate text-[11px] text-muted-foreground">
                        {agent.description}
                      </div>
                    ) : null}
                  </div>
                  <RemoteExpertHint agent={agent} compact />
                  <span
                    className={STATE_DOT_CLASS}
                    data-state={disconnected ? "failed" : agent.state}
                  />
                </div>
              );
            }}
          />
        )}
      </div>
      {hint ? (
        <span className="text-xs leading-[1.3] text-muted-foreground">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

function selectOption(agent: OctopAgent, disconnectedLabel: string) {
  const accent = agentAccent(agent);
  const disconnected = Boolean(agent.bridge_disconnected);
  return {
    value: agent.agent_id,
    label: (
      <span className="inline-flex min-w-0 items-center gap-1.5 leading-none">
        <AgentIcon
          agent={agent}
          size={14}
          className={OPTION_ICON_CLASS}
          style={accent ? { color: accent } : undefined}
        />
        <span className="truncate leading-none">{agent.name}</span>
        <RemoteExpertHint agent={agent} compact />
      </span>
    ),
    title: disconnected ? `${agent.name} · ${disconnectedLabel}` : agent.name,
  };
}
