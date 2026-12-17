import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import type {
  GroupAccessItem,
  GroupAccessSummary,
} from "../../../api/modules/userGroups";
import { ProfileAvatar } from "./ProfileAvatar";
import {
  GROUP_MEMBER_AVATAR_CLASS,
  GROUP_MEMBER_MORE_CLASS,
  GROUP_MEMBER_STACK_CLASS,
  USER_CELL_MUTED_CLASS,
} from "./userStyles";

export const GROUP_ACCESS_INLINE_CLASS =
  "m-0 min-w-0 line-clamp-2 text-xs leading-4.5 wrap-break-word text-muted-foreground";
export const GROUP_ACCESS_EMPTY_HINT_CLASS =
  "mt-1.5 mb-0 text-xs leading-normal text-muted-foreground";

export interface Account {
  id: number;
  username: string;
  display_name: string | null;
  avatar_url?: string | null;
  avatar_icon?: string | null;
  disabled?: boolean;
}

export interface GroupFormValues {
  name: string;
  user_group_id?: string;
  description?: string;
  enabled?: boolean;
  user_ids?: number[];
}

export const GROUP_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,62}[a-zA-Z0-9]$/;

/** Only resources granted to this group (not “everyone” / private). */
export function groupGrantedItems(items: GroupAccessItem[]): GroupAccessItem[] {
  return items.filter((item) => item.audience === "groups" || item.missing);
}

export function summarizeLabels(items: GroupAccessItem[]): string | null {
  const granted = groupGrantedItems(items);
  if (granted.length === 0) return null;
  return granted.map((item) => item.label).join(" · ");
}

export function accessTags(
  access: GroupAccessSummary | undefined,
): GroupAccessItem[] {
  if (!access) return [];
  return [
    ...groupGrantedItems(access.connectors ?? []),
    ...groupGrantedItems(access.storage ?? []),
    ...groupGrantedItems(access.models),
    ...groupGrantedItems(access.plugins ?? []),
    ...groupGrantedItems(access.skill_packages),
    ...groupGrantedItems(access.knowledge_bases),
    ...groupGrantedItems(access.bridges ?? []),
    ...groupGrantedItems(access.experts ?? []),
  ];
}

export function AccessItemTags({ items }: { items: GroupAccessItem[] }) {
  const { t } = useTranslation();
  const granted = groupGrantedItems(items);
  if (granted.length === 0) {
    return (
      <span className={USER_CELL_MUTED_CLASS}>
        {t("adminUsers.groupAccessNoneYet")}
      </span>
    );
  }
  return (
    <span className="flex min-w-0 flex-wrap gap-1.5">
      {granted.map((tag) => (
        <span
          key={`${tag.key}:${tag.label}`}
          className={cn(
            "inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted px-2 py-px text-xs leading-5 text-muted-foreground",
            tag.missing && "text-muted-foreground line-through",
          )}
          title={tag.missing ? t("adminUsers.groupAccessMissing") : tag.label}
        >
          {tag.label}
        </span>
      ))}
    </span>
  );
}

export function AccessSummary({ access }: { access?: GroupAccessSummary }) {
  const { t } = useTranslation();
  const rows = [
    {
      key: "connectors",
      label: t("adminUsers.groupAccessConnectors"),
      value: summarizeLabels(access?.connectors ?? []),
    },
    {
      key: "storage",
      label: t("adminUsers.groupAccessStorage"),
      value: summarizeLabels(access?.storage ?? []),
    },
    {
      key: "models",
      label: t("adminUsers.groupAccessModels"),
      value: summarizeLabels(access?.models ?? []),
    },
    {
      key: "plugins",
      label: t("adminUsers.groupAccessPlugins"),
      value: summarizeLabels(access?.plugins ?? []),
    },
    {
      key: "packages",
      label: t("adminUsers.groupAccessSkillPackages"),
      value: summarizeLabels(access?.skill_packages ?? []),
    },
    {
      key: "bases",
      label: t("adminUsers.groupAccessKnowledge"),
      value: summarizeLabels(access?.knowledge_bases ?? []),
    },
    {
      key: "bridges",
      label: t("adminUsers.groupAccessBridges"),
      value: summarizeLabels(access?.bridges ?? []),
    },
    {
      key: "experts",
      label: t("adminUsers.groupAccessExperts"),
      value: summarizeLabels(access?.experts ?? []),
    },
  ].filter((row) => row.value);

  if (rows.length === 0) {
    return (
      <p className={GROUP_ACCESS_INLINE_CLASS}>
        {t("adminUsers.groupAccessEmpty")}
      </p>
    );
  }

  const compact = rows.map((row) => `${row.label} ${row.value}`).join(" · ");

  return (
    <p className={GROUP_ACCESS_INLINE_CLASS} title={compact}>
      {rows.map((row) => (
        <span
          key={row.key}
          className="[&+&]:before:opacity-45 [&+&]:before:content-['\u00a0\u00b7\u00a0']"
        >
          {row.label} {row.value}
        </span>
      ))}
    </p>
  );
}

export function AccessDetail({ access }: { access?: GroupAccessSummary }) {
  const { t } = useTranslation();
  const sections: {
    key: string;
    title: string;
    items: GroupAccessItem[];
  }[] = [
    {
      key: "connectors",
      title: t("adminUsers.groupAccessConnectors"),
      items: groupGrantedItems(access?.connectors ?? []),
    },
    {
      key: "storage",
      title: t("adminUsers.groupAccessStorage"),
      items: groupGrantedItems(access?.storage ?? []),
    },
    {
      key: "models",
      title: t("adminUsers.groupAccessModels"),
      items: groupGrantedItems(access?.models ?? []),
    },
    {
      key: "plugins",
      title: t("adminUsers.groupAccessPlugins"),
      items: groupGrantedItems(access?.plugins ?? []),
    },
    {
      key: "packages",
      title: t("adminUsers.groupAccessSkillPackages"),
      items: groupGrantedItems(access?.skill_packages ?? []),
    },
    {
      key: "bases",
      title: t("adminUsers.groupAccessKnowledge"),
      items: groupGrantedItems(access?.knowledge_bases ?? []),
    },
    {
      key: "bridges",
      title: t("adminUsers.groupAccessBridges"),
      items: groupGrantedItems(access?.bridges ?? []),
    },
    {
      key: "experts",
      title: t("adminUsers.groupAccessExperts"),
      items: groupGrantedItems(access?.experts ?? []),
    },
  ].filter((section) => section.items.length > 0);

  return (
    <section className="mt-2 border-t border-border pt-4">
      <div className="font-semibold">{t("adminUsers.groupAccessTitle")}</div>
      <p className={GROUP_ACCESS_EMPTY_HINT_CLASS}>
        {t("adminUsers.groupAccessHint")}
      </p>
      {sections.length === 0 ? (
        <p className={GROUP_ACCESS_EMPTY_HINT_CLASS}>
          {t("adminUsers.groupAccessEmpty")}
        </p>
      ) : (
        sections.map((section) => (
          <div key={section.key} className="mt-3">
            <div className="mb-1.5 text-xs text-muted-foreground">
              {section.title}
            </div>
            <AccessItemTags items={section.items} />
          </div>
        ))
      )}
    </section>
  );
}

export function accountLabel(user: Account): string {
  const name = user.display_name?.trim();
  return name ? `${name} (${user.username})` : user.username;
}

export function MemberFaces({
  ids,
  usersById,
}: {
  ids: number[];
  usersById: Map<number, Account>;
}) {
  const { t } = useTranslation();
  const shown = ids.slice(0, 4);
  const extra = ids.length - shown.length;
  if (shown.length === 0) {
    return <span className={USER_CELL_MUTED_CLASS}>—</span>;
  }
  return (
    <span className={GROUP_MEMBER_STACK_CLASS}>
      {shown.map((id) => {
        const user = usersById.get(id);
        return (
          <ProfileAvatar
            key={id}
            url={user?.avatar_url}
            icon={user?.avatar_icon}
            kind="user"
            className={GROUP_MEMBER_AVATAR_CLASS}
          />
        );
      })}
      {extra > 0 ? (
        <span className={GROUP_MEMBER_MORE_CLASS}>
          {t("adminUsers.groupMemberMore", { count: extra })}
        </span>
      ) : null}
    </span>
  );
}
