import { useMemo, type ReactNode } from "react";
import { Cpu } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { UserComposerContext } from "../hooks/useChat";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import type { KnowledgeBase } from "@/api/modules/knowledgeBases";
import type { SlashCommandSpec } from "@/api/modules/slash";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import ExpertAgentAvatar from "./ExpertAgentAvatar";
import { incomingShareProps } from "@/components/SharedResourceBadge";
import { KnowledgeBaseAvatar } from "@/components/knowledgeIcons";
import {
  ConnectorFace,
  type ChatConnectorOption,
} from "./ConnectorPickerPopover";
import ContextChip, { type ContextChipVariant } from "./ContextChip";
import { skillChipIcon } from "../utils/skillChipIcon";
import { modelRefLabel, type ModelPickerOption } from "@/utils/modelOptions";

export interface ComposerTagLookups {
  skills?: SkillSpec[];
  connectors?: ChatConnectorOption[];
  knowledgeBases?: KnowledgeBase[];
  agents?: ChatAgentOption[];
  subagents?: AgentSubagentSummary[];
  commands?: SlashCommandSpec[];
  models?: readonly ModelPickerOption[];
}

interface UserMessageComposerTagsProps {
  context?: UserComposerContext;
  lookups?: ComposerTagLookups;
}

export function hasUserComposerTags(context?: UserComposerContext): boolean {
  if (!context) return false;
  return Boolean(
    context.skills?.length ||
    context.connectors?.length ||
    context.knowledgeBaseIds?.length ||
    context.targetAgents?.length ||
    context.model,
  );
}

export default function UserMessageComposerTags({
  context,
  lookups,
}: UserMessageComposerTagsProps) {
  const { t } = useTranslation();
  const skillDisplayName = useSkillDisplayName();

  const tags = useMemo(() => {
    if (!context) return [];

    const items: Array<{
      key: string;
      variant: ContextChipVariant;
      icon: ReactNode;
      label: string;
    }> = [];

    for (const slug of context.skills ?? []) {
      const skill = lookups?.skills?.find(
        (s) => s.slug.toLowerCase() === slug.toLowerCase(),
      );
      items.push({
        key: `skill-${slug}`,
        variant: "skill",
        icon: skill ? skillChipIcon(skill) : "✦",
        label: skill
          ? skillDisplayName(skill)
          : skillDisplayName({ slug, name: slug }),
      });
    }

    for (const name of context.connectors ?? []) {
      const connector = lookups?.connectors?.find(
        (c) => c.mcp_server_name === name,
      );
      items.push({
        key: `connector-${name}`,
        variant: "connector",
        icon: connector ? (
          <ConnectorFace
            kind={connector.kind}
            avatarIcon={connector.avatar_icon}
            avatarUrl={connector.avatar_url}
            size={14}
          />
        ) : (
          "⛓"
        ),
        label: connector?.label || name,
      });
    }

    for (const id of context.knowledgeBaseIds ?? []) {
      const knowledgeBase = lookups?.knowledgeBases?.find(
        (base) => base.id === id,
      );
      items.push({
        key: `knowledge-${id}`,
        variant: "knowledge",
        icon: (
          <KnowledgeBaseAvatar
            iconUrl={knowledgeBase?.icon_url}
            iconName={knowledgeBase?.icon_name}
            size={knowledgeBase?.icon_url?.trim() ? 16 : 11}
          />
        ),
        label: knowledgeBase?.name || id,
      });
    }

    for (const id of context.targetAgents ?? []) {
      const agent = lookups?.agents?.find((a) => a.agent_id === id);
      items.push({
        key: `agent-${id}`,
        variant: "expert",
        icon: (
          <ExpertAgentAvatar
            iconName={agent?.icon_name}
            iconUrl={agent?.icon_url}
            color={agent?.color}
            size={16}
            iconSize={9}
            muted
            managedRunner={agent?.managed_runner}
            {...incomingShareProps(agent)}
          />
        ),
        label: agent?.name || id,
      });
    }

    if (context.model) {
      items.push({
        key: `model-${context.model}`,
        variant: "model",
        icon: <Cpu size={11} strokeWidth={2.2} aria-hidden />,
        label: modelRefLabel(context.model, lookups?.models),
      });
    }

    return items;
  }, [context, lookups, skillDisplayName]);

  if (tags.length === 0) return null;

  return (
    <div
      data-slot="user-composer-tags"
      className="col-start-2 row-start-1 mb-1.25 flex max-w-[min(75%,600px)] flex-wrap justify-end justify-self-end gap-1.25 opacity-[0.92] max-md:col-start-1"
      aria-label={t("chat.composerContextLabel")}
    >
      {tags.map((tag) => (
        <ContextChip
          key={tag.key}
          variant={tag.variant}
          icon={tag.icon}
          label={tag.label}
          compact
        />
      ))}
    </div>
  );
}
