import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, Form, Radio, Select, Tag } from "@/ui";
import { cn } from "@octop/ui";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  userGroupsApi,
  type ResourceVisibilityMode,
  type UserGroup,
} from "../../api/modules/userGroups";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import { userCan } from "../../utils/permissions";
import { ResourceAvatar, ROLE_AVATAR_PRESETS } from "../AvatarPicker";
import {
  isVisibilityControlVisible,
  needsGroupCatalog,
  showGroupVisibilityOption,
  type AudienceSnapshot,
} from "./visibilityChrome";

export type { ResourceVisibilityMode };

export type ResourceVisibilityValue = {
  visibility: ResourceVisibilityMode;
  groupIds: string[];
};

type FieldsProps = {
  /** User-owned resources can stay private (`owner`). Admin resources omit it. */
  allowOwner: boolean;
  visibility: ResourceVisibilityMode;
  groupIds: string[];
  onChange: (next: ResourceVisibilityValue) => void;
  disabled?: boolean;
  className?: string;
};

type AudienceState = AudienceSnapshot & {
  groups: UserGroup[];
  loadedAt: number;
};

/** Collapse the gate and the fields mounting back-to-back into one request. */
const FRESH_MS = 500;

let audienceState: AudienceState = {
  status: "loading",
  userCount: null,
  groupCount: null,
  groupsLoaded: false,
  groupCountFromList: 0,
  groups: [],
  loadedAt: 0,
};
let audienceInflight: Promise<void> | null = null;
const audienceListeners = new Set<() => void>();

function publishAudience(next: AudienceState) {
  audienceState = next;
  audienceListeners.forEach((listener) => listener());
}

function loadAudience(): Promise<void> {
  if (
    audienceState.status === "ready" &&
    Date.now() - audienceState.loadedAt < FRESH_MS
  ) {
    return Promise.resolve();
  }
  if (audienceInflight) return audienceInflight;
  audienceInflight = (async () => {
    const counts = await userGroupsApi.audience().then(
      (row) => ({ ok: true as const, row }),
      () => ({ ok: false as const, row: null }),
    );
    const userCount = counts.ok ? counts.row.user_count : null;
    const groupCount = counts.ok ? counts.row.group_count : null;
    let groups: UserGroup[] = [];
    let groupsLoaded = false;
    if (needsGroupCatalog({ userCount, groupCount })) {
      try {
        groups = await userGroupsApi.list();
        groupsLoaded = true;
      } catch {
        groups = [];
      }
    } else {
      groupsLoaded = true;
    }
    publishAudience({
      status: "ready",
      userCount,
      groupCount,
      groupsLoaded,
      groupCountFromList: groups.length,
      groups,
      loadedAt: Date.now(),
    });
  })().finally(() => {
    audienceInflight = null;
  });
  return audienceInflight;
}

function useResourceAudience(): AudienceState {
  const [snap, setSnap] = useState(audienceState);

  useEffect(() => {
    const sync = () => setSnap(audienceState);
    audienceListeners.add(sync);
    void loadAudience().then(sync);
    return () => {
      audienceListeners.delete(sync);
    };
  }, []);

  return snap;
}

/**
 * Whether the visibility Form.Item will render at all for this audience
 * (e.g. a single-account instance hides it). Drawers use this to omit the
 * whole sharing section instead of rendering an empty group.
 */
export function useResourceVisibilityAvailable(opts: {
  allowOwner: boolean;
  visibility: ResourceVisibilityMode;
}): boolean {
  const audience = useResourceAudience();
  return isVisibilityControlVisible(audience, opts);
}

function GroupLabel({
  group,
  disabledLabel,
  compact = false,
}: {
  group: UserGroup;
  disabledLabel: string;
  compact?: boolean;
}) {
  const name =
    group.enabled === false ? `${group.name} (${disabledLabel})` : group.name;
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-2">
      <ResourceAvatar
        url={group.avatar_url}
        icon={group.avatar_icon}
        presets={ROLE_AVATAR_PRESETS}
        className={
          compact
            ? "size-4 shrink-0 [&_img]:size-4 [&_svg]:size-4"
            : "size-5 shrink-0 [&_img]:size-5 [&_svg]:size-5"
        }
      />
      <span className="truncate">{name}</span>
    </span>
  );
}

/** Radio + optional multi-select for who may use a resource. */
export function ResourceVisibilityFields({
  allowOwner,
  visibility,
  groupIds,
  onChange,
  disabled = false,
  className,
}: FieldsProps) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const audience = useResourceAudience();
  const groups = audience.groups;
  const byId = useMemo(
    () => new Map(groups.map((group) => [group.user_group_id, group])),
    [groups],
  );
  const disabledLabel = t("adminUsers.statusDisabled");
  const showGroups = showGroupVisibilityOption(audience, visibility);
  const canManageGroups = userCan(user, "user_groups");

  if (!isVisibilityControlVisible(audience, { allowOwner, visibility })) {
    return null;
  }

  const radioOptions = [
    ...(allowOwner
      ? [{ value: "owner" as const, label: t("resourceVisibility.owner") }]
      : []),
    { value: "all" as const, label: t("resourceVisibility.all") },
    ...(showGroups
      ? [{ value: "groups" as const, label: t("resourceVisibility.groups") }]
      : []),
  ];

  const options = groups.map((group) => ({
    value: group.user_group_id,
    label: <GroupLabel group={group} disabledLabel={disabledLabel} />,
  }));

  return (
    <div
      className={cn(
        "flex w-full min-w-0 flex-col items-stretch gap-2 self-start [overflow-anchor:none]",
        className,
      )}
    >
      <Radio.Group
        className="flex w-full flex-wrap gap-x-4 gap-y-1"
        disabled={disabled}
        value={visibility}
        options={radioOptions}
        onChange={(event) =>
          onChange({
            visibility: event.target.value as ResourceVisibilityMode,
            groupIds: event.target.value === "groups" ? groupIds : [],
          })
        }
      />
      {visibility === "groups" ? (
        <Select
          className="w-full max-w-full"
          mode="multiple"
          disabled={disabled}
          value={groupIds}
          placeholder={t("resourceVisibility.groupPlaceholder")}
          options={options}
          optionLabelProp="label"
          optionFilterProp="value"
          filterOption={(input, option) => {
            const group = byId.get(String(option?.value ?? ""));
            if (!group) return false;
            const q = input.trim().toLowerCase();
            return (
              group.name.toLowerCase().includes(q) ||
              group.user_group_id.toLowerCase().includes(q)
            );
          }}
          tagRender={(props) => {
            const group = byId.get(String(props.value));
            return (
              <Tag
                className="me-1 inline-flex items-center rounded-md border-border/60 bg-muted ps-1 pe-1.5 leading-5.5"
                closable={props.closable}
                onClose={props.onClose}
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
              >
                {group ? (
                  <GroupLabel
                    group={group}
                    disabledLabel={disabledLabel}
                    compact
                  />
                ) : (
                  props.label
                )}
              </Tag>
            );
          }}
          onChange={(ids) => onChange({ visibility, groupIds: ids })}
        />
      ) : null}
      {visibility === "groups" && canManageGroups ? (
        <Link
          className="self-start text-xs leading-normal text-primary"
          to="/admin/users?tab=groups"
        >
          {t("resourceVisibility.manageGroups")}
        </Link>
      ) : null}
    </div>
  );
}

type FormItemProps = {
  allowOwner: boolean;
  visibility: ResourceVisibilityMode;
  groupIds: string[];
  onChange: (next: ResourceVisibilityValue) => void;
  disabled?: boolean;
  /** Override default ``resourceVisibility.label``. */
  label?: string;
  /** Hint under the control (e.g. skill package / connector copy). */
  extra?: string;
  /** Hint as a "?" tooltip on the label instead of a visible line. */
  tooltip?: string;
  className?: string;
};

/** Drawer-friendly Form.Item wrapping ``ResourceVisibilityFields``. */
export function ResourceVisibilityFormItem({
  allowOwner,
  visibility,
  groupIds,
  onChange,
  disabled,
  label,
  extra,
  tooltip,
  className,
}: FormItemProps) {
  const { t } = useTranslation();
  const audience = useResourceAudience();
  if (!isVisibilityControlVisible(audience, { allowOwner, visibility })) {
    return null;
  }
  return (
    <Form.Item
      label={label ?? t("resourceVisibility.label")}
      extra={extra}
      tooltip={tooltip}
      className={cn(
        "[&_.octop-form-item-control-input]:items-start [&_.octop-form-item-control-input-content]:w-full",
        className,
      )}
      required={false}
    >
      <ResourceVisibilityFields
        allowOwner={allowOwner}
        visibility={visibility}
        groupIds={groupIds}
        onChange={onChange}
        disabled={disabled}
      />
    </Form.Item>
  );
}

type CollapseProps = {
  allowOwner?: boolean;
  visibility: ResourceVisibilityMode;
  groupIds: string[];
  onChange: (next: ResourceVisibilityValue) => void;
  disabled?: boolean;
  /** Toggle label when collapsed (default: group access title). */
  title?: string;
  /** Toggle label when open. */
  hideTitle?: string;
  hint?: string;
  defaultOpen?: boolean;
  className?: string;
};

/**
 * Admin-style collapsible block (same interaction as model 「兼容性」).
 * Use inside provider/model forms for 「分组使用」.
 */
export function ResourceVisibilityCollapse({
  allowOwner = false,
  visibility,
  groupIds,
  onChange,
  disabled,
  title,
  hideTitle,
  hint,
  defaultOpen = false,
  className,
}: CollapseProps) {
  const { t } = useTranslation();
  const audience = useResourceAudience();
  const [open, setOpen] = useState(defaultOpen || visibility === "groups");
  const restricted = visibility === "groups";

  if (!isVisibilityControlVisible(audience, { allowOwner, visibility })) {
    return null;
  }
  return (
    <div className={cn("mt-1", className)}>
      <div className="mb-2 flex items-center gap-1.5">
        <Button
          type="link"
          size="small"
          style={{ padding: 0 }}
          icon={open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          onClick={() => setOpen((current) => !current)}
        >
          {open
            ? (hideTitle ?? t("resourceVisibility.hideGroupAccess"))
            : (title ?? t("resourceVisibility.groupAccess"))}
          {!open && restricted ? ` · ${t("resourceVisibility.groups")}` : null}
        </Button>
      </div>
      {open ? (
        <div className="rounded-lg border border-border/60 bg-muted px-3 py-2.5">
          {hint ? (
            <p className="mt-0 mb-2 text-xs leading-normal text-muted-foreground">
              {hint}
            </p>
          ) : null}
          <ResourceVisibilityFields
            allowOwner={allowOwner}
            visibility={visibility}
            groupIds={groupIds}
            onChange={onChange}
            disabled={disabled}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Hides the surrounding label when the picker itself has nothing to choose. */
export function ResourceVisibilityGate({
  allowOwner,
  visibility,
  children,
}: {
  allowOwner: boolean;
  visibility: ResourceVisibilityMode;
  children: ReactNode;
}) {
  const audience = useResourceAudience();
  if (!isVisibilityControlVisible(audience, { allowOwner, visibility })) {
    return null;
  }
  return children;
}

export default ResourceVisibilityFields;
