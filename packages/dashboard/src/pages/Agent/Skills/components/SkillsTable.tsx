import { Popconfirm, Switch, Table, Tag, Tooltip } from "@/ui";
import type { ColumnsType } from "@/ui";
import { Eye, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import type { SkillSpec } from "../useSkills";
import { useSkillDisplayName } from "../skillDisplayNames";
import {
  SKILLS_TABLE_CLASS,
  TABLE_ACTION_BTN_CLASS,
  TABLE_ACTION_DANGER_CLASS,
  TABLE_ACTIONS_CLASS,
} from "../skillStyles";

interface SkillsTableProps {
  skills: SkillSpec[];
  kind: "custom" | "builtin";
  onView: (skill: SkillSpec) => void;
  onToggleEnabled: (skill: SkillSpec) => void;
  onDelete?: (skill: SkillSpec) => void;
  selectedSlugs?: ReadonlySet<string>;
  onSelectedSlugsChange?: (slugs: string[]) => void;
}

export default function SkillsTable({
  skills,
  kind,
  onView,
  onToggleEnabled,
  onDelete,
  selectedSlugs,
  onSelectedSlugsChange,
}: SkillsTableProps) {
  const { t } = useTranslation();
  const skillDisplayName = useSkillDisplayName();

  const columns: ColumnsType<SkillSpec> = [
    {
      title: t("skills.nameLabel"),
      dataIndex: "name",
      width: "18%",
      ellipsis: true,
      render: (_name: string, row) => skillDisplayName(row),
    },
    {
      title: t("skills.skillDescription"),
      dataIndex: "description",
      ellipsis: true,
      render: (desc: string) => desc || "—",
    },
    {
      title: t("skills.source"),
      dataIndex: "kind",
      width: "10%",
      align: "center",
      render: (k: SkillSpec["kind"]) => (
        <Tag
          className="m-0 px-1.5 text-xs leading-[18px]"
          color={k === "builtin" ? "blue" : "default"}
        >
          {k === "builtin"
            ? t("skills.kindBuiltin")
            : t("skills.kindWorkspace")}
        </Tag>
      ),
    },
    {
      title: t("skills.table.enabled", "启用"),
      dataIndex: "enabled",
      width: "8%",
      align: "center",
      render: (enabled: boolean, row) => (
        <Switch
          size="small"
          checked={enabled}
          onClick={(_, e) => e.stopPropagation()}
          onChange={() => onToggleEnabled(row)}
        />
      ),
    },
    {
      title: t("skills.table.actions", "操作"),
      key: "actions",
      width: kind === "custom" ? 88 : 56,
      align: "center",
      render: (_v, row) => (
        <div className={TABLE_ACTIONS_CLASS}>
          <Tooltip title={t("common.view")} mouseEnterDelay={0.5}>
            <button
              type="button"
              className={TABLE_ACTION_BTN_CLASS}
              aria-label={t("common.view")}
              onClick={(e) => {
                e.stopPropagation();
                onView(row);
              }}
            >
              <Eye size={13} />
            </button>
          </Tooltip>
          {kind === "custom" && onDelete ? (
            <Popconfirm
              title={t("skills.deleteConfirmContent", { slug: row.slug })}
              okText={t("common.delete")}
              cancelText={t("common.cancel")}
              okButtonProps={{ danger: true }}
              onConfirm={() => onDelete(row)}
            >
              <button
                type="button"
                className={cn(
                  TABLE_ACTION_BTN_CLASS,
                  TABLE_ACTION_DANGER_CLASS,
                )}
                aria-label={t("common.delete")}
                onClick={(e) => e.stopPropagation()}
              >
                <Trash2 size={13} />
              </button>
            </Popconfirm>
          ) : null}
        </div>
      ),
    },
  ];

  const rowKey = (row: SkillSpec) => `${row.kind}-${row.slug}`;

  return (
    <Table<SkillSpec>
      className={SKILLS_TABLE_CLASS}
      rowKey={rowKey}
      columns={columns}
      dataSource={skills}
      pagination={false}
      size="middle"
      scroll={{ x: 720 }}
      rowSelection={
        selectedSlugs && onSelectedSlugsChange
          ? {
              selectedRowKeys: skills
                .filter((row) => selectedSlugs.has(row.slug))
                .map(rowKey),
              onChange: (keys) => {
                const chosen = new Set(keys.map(String));
                onSelectedSlugsChange(
                  skills
                    .filter((row) => chosen.has(rowKey(row)))
                    .map((row) => row.slug),
                );
              },
            }
          : undefined
      }
      onRow={(row) => ({
        onClick: (event) => {
          const target = event.target as HTMLElement;
          if (target.closest('[data-slot="checkbox"]')) return;
          onView(row);
        },
        style: { cursor: "pointer" },
      })}
    />
  );
}
