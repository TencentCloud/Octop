import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Select } from "antd";
import { incomingShareProps } from "../../../components/SharedResourceBadge";
import { isOwnedExpert } from "../../../utils/sharedExpert";
import { isBridgeAgentId } from "../../../utils/remoteExpert";
import ExpertAgentAvatar from "../../Chat/components/ExpertAgentAvatar";
import { managedRunnerId } from "./ManagedAvatarMark";

export interface TeamMemberOption {
  agent_id: string;
  name: string;
  description?: string | null;
  color?: string | null;
  icon_name?: string | null;
  icon_url?: string | null;
  kind?: string;
  config?: Record<string, unknown> | null;
  is_shared?: boolean;
  is_owner?: boolean;
  user_id?: number | null;
  owner_username?: string | null;
  bridge?: boolean | null;
}

interface TeamMemberPickerProps {
  id?: string;
  value?: string[];
  onChange?: (ids: string[]) => void;
  experts: TeamMemberOption[];
}

export function isPickableExpert(item: TeamMemberOption): boolean {
  if (item.kind === "team") return false;
  if (item.bridge || isBridgeAgentId(item.agent_id)) return false;
  return isOwnedExpert(item) || Boolean(item.is_shared);
}

/** Keep only currently pickable ids — save applies this full set, not incremental adds. */
export function selectedRosterIds(
  selected: string[] | undefined,
  experts: TeamMemberOption[],
): string[] {
  const allowed = new Set(
    experts.filter(isPickableExpert).map((item) => item.agent_id),
  );
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of selected ?? []) {
    if (!allowed.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function memberOptions(experts: TeamMemberOption[]) {
  return experts
    .filter(isPickableExpert)
    .map((item) => ({ value: item.agent_id, label: item.name }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

function MemberOptionLabel({ expert }: { expert: TeamMemberOption }) {
  const share = incomingShareProps(expert);
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        minWidth: 0,
        maxWidth: "100%",
      }}
    >
      <ExpertAgentAvatar
        iconUrl={expert.icon_url}
        iconName={expert.icon_name}
        color={expert.color}
        size={18}
        managedRunner={managedRunnerId(expert)}
        shared={share.shared}
        owned={share.owned}
        ownerName={share.ownerName}
      />
      <span
        style={{
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {expert.name}
      </span>
    </span>
  );
}

export default function TeamMemberPicker({
  id,
  value,
  onChange,
  experts,
}: TeamMemberPickerProps) {
  const { t } = useTranslation();
  const selected = useMemo(
    () => selectedRosterIds(value, experts),
    [value, experts],
  );
  const options = useMemo(() => memberOptions(experts), [experts]);
  const byId = useMemo(() => {
    const map = new Map<string, TeamMemberOption>();
    for (const item of experts) map.set(item.agent_id, item);
    return map;
  }, [experts]);
  const renderMember = (option: {
    value?: string | number;
    label?: ReactNode;
  }) => {
    const expert = byId.get(String(option.value));
    return expert ? <MemberOptionLabel expert={expert} /> : option.label;
  };

  return (
    <Select
      id={id}
      mode="multiple"
      allowClear
      showSearch
      virtual={false}
      optionFilterProp="label"
      value={selected}
      options={options}
      optionRender={renderMember}
      labelRender={renderMember}
      placeholder={t("experts.teams.membersSearch")}
      notFoundContent={t("experts.teams.membersEmpty")}
      onChange={(next) => onChange?.(selectedRosterIds(next, experts))}
    />
  );
}

export function mergeTeamPickerExperts(
  experts: TeamMemberOption[],
  extras: TeamMemberOption[] = [],
): TeamMemberOption[] {
  const byId = new Map<string, TeamMemberOption>();
  for (const item of extras) byId.set(item.agent_id, item);
  for (const item of experts) byId.set(item.agent_id, item);
  return [...byId.values()];
}
