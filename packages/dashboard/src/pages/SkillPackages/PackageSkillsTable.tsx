import { Popconfirm, Tooltip } from "@/ui";
import type { ColumnsType } from "@/ui";
import { Eye, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import type { SkillPackageSkill } from "../../api/types/skillPackage";
import { ResizableTable } from "@/components/ResizableTable";
import {
  SKILLS_TABLE_CLASS,
  TABLE_ACTION_BTN_CLASS,
  TABLE_ACTION_DANGER_CLASS,
  TABLE_ACTIONS_CLASS,
} from "../Agent/Skills/skillStyles";

interface PackageSkillsTableProps {
  skills: SkillPackageSkill[];
  canMutate: boolean;
  onView: (skill: SkillPackageSkill) => void;
  onDelete?: (skill: SkillPackageSkill) => void;
}

export default function PackageSkillsTable({
  skills,
  canMutate,
  onView,
  onDelete,
}: PackageSkillsTableProps) {
  const { t } = useTranslation();

  const columns: ColumnsType<SkillPackageSkill> = [
    {
      title: t("skills.nameLabel"),
      dataIndex: "name",
      width: "20%",
      ellipsis: true,
    },
    {
      title: t("skillPackages.skillSlug"),
      dataIndex: "slug",
      width: "16%",
      ellipsis: true,
    },
    {
      title: t("skills.skillDescription"),
      dataIndex: "description",
      ellipsis: true,
      render: (desc: string) => desc || "—",
    },
    {
      title: t("skillPackages.tableActions"),
      key: "actions",
      width: canMutate ? 88 : 56,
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
              <Eye size={14} />
            </button>
          </Tooltip>
          {canMutate && onDelete ? (
            <Popconfirm
              title={t("skillPackages.deleteSkillConfirm")}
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
                <Trash2 size={14} />
              </button>
            </Popconfirm>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <ResizableTable
      storageKey="skill-packages-skills"
      className={SKILLS_TABLE_CLASS}
      rowKey="slug"
      size="middle"
      pagination={false}
      scroll={{ x: 720 }}
      dataSource={skills}
      columns={columns}
      onRow={(row) => ({
        onClick: () => onView(row),
        style: { cursor: "pointer" },
      })}
    />
  );
}
