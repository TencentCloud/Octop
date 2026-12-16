import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Check, Import, Info } from "lucide-react";
import { cn } from "@octop/ui";
import SearchablePickerPanel, {
  pickerStyles,
} from "../../../components/ChatPicker/SearchablePickerPanel";
import { message } from "@/utils/message";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import {
  resolveSkillDisplayName,
  useSkillDisplayName,
} from "../../Agent/Skills/skillDisplayNames";

interface SkillPickerPopoverProps {
  skills: SkillSpec[];
  /** Skill ``/slug`` tokens currently in the composer. */
  activeSlugs?: readonly string[] | null;
  onSelectSkill: (slug: string) => void;
  onNavigateAway?: () => void;
  /** Bridge shadow session — manage actions live on the peer. */
  remoteManaged?: boolean;
}

function SkillAvatar({ skill }: { skill: SkillSpec }) {
  const iconUrl = skill.iconUrl?.trim();
  return (
    <span className="inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-[13px] leading-none font-semibold text-muted-foreground">
      {iconUrl ? (
        <img src={iconUrl} alt="" className="size-[18px] object-contain" />
      ) : (
        skillAvatarFallback(skill)
      )}
    </span>
  );
}

function skillAvatarFallback(skill: SkillSpec): string {
  if (skill.emoji) return skill.emoji;
  const name = resolveSkillDisplayName(skill);
  return name.charAt(0).toUpperCase();
}

/** User-installed skills first; built-in skills last. */
function skillPickerKindRank(kind: SkillSpec["kind"]): number {
  switch (kind) {
    case "workspace":
      return 0;
    case "package":
      return 1;
    case "builtin":
      return 2;
  }
}

export default function SkillPickerPopover({
  skills,
  activeSlugs = null,
  onSelectSkill,
  onNavigateAway,
  remoteManaged = false,
}: SkillPickerPopoverProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const skillDisplayName = useSkillDisplayName();
  const activeSet = useMemo(() => {
    const set = new Set<string>();
    for (const slug of activeSlugs ?? []) {
      const normalized = slug.trim().toLowerCase();
      if (normalized) set.add(normalized);
    }
    return set;
  }, [activeSlugs]);

  const enabledSkills = useMemo(
    () =>
      skills
        .filter((skill) => skill.enabled)
        .sort(
          (a, b) => skillPickerKindRank(a.kind) - skillPickerKindRank(b.kind),
        ),
    [skills],
  );

  const filterFn = useCallback(
    (skill: SkillSpec, query: string) => {
      const label = skillDisplayName(skill);
      const q = query.toLowerCase();
      return (
        label.toLowerCase().includes(q) ||
        skill.name.toLowerCase().includes(q) ||
        skill.slug.toLowerCase().includes(q) ||
        (skill.description || "").toLowerCase().includes(q)
      );
    },
    [skillDisplayName],
  );

  return (
    <SearchablePickerPanel
      items={enabledSkills}
      filterFn={filterFn}
      searchPlaceholder={t("chat.skillPickerSearch", "Search skills")}
      emptyMessage={t("chat.skillPickerEmpty")}
      width="wide"
      footerIcon={
        remoteManaged ? (
          <Info size={15} aria-hidden />
        ) : (
          <Import size={15} aria-hidden />
        )
      }
      footerLabel={
        remoteManaged
          ? t("chat.remoteExpert.manageOnPeer")
          : t("skills.importSkills")
      }
      footerMuted={remoteManaged}
      onFooterClick={() => {
        if (remoteManaged) {
          message.info(t("chat.remoteExpert.manageToast"));
          return;
        }
        onNavigateAway?.();
        navigate("/personalization/skills");
      }}
      renderItem={(skill) => {
        const label = skillDisplayName(skill);
        const active = activeSet.has(skill.slug.toLowerCase());
        return (
          <button
            key={skill.slug}
            type="button"
            className={cn(
              "flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              active &&
                "bg-[rgba(37,99,235,0.08)] hover:bg-[rgba(37,99,235,0.12)]",
            )}
            aria-pressed={active}
            onClick={() => {
              onSelectSkill(skill.slug);
              onNavigateAway?.();
            }}
          >
            <SkillAvatar skill={skill} />
            <span className={pickerStyles.itemText}>
              <span className={pickerStyles.itemName}>{label}</span>
              {skill.description ? (
                <span className={pickerStyles.itemDesc}>
                  {skill.description}
                </span>
              ) : null}
            </span>
            {active ? (
              <Check
                size={16}
                className="ml-auto shrink-0 text-primary"
                aria-hidden
              />
            ) : null}
          </button>
        );
      }}
    />
  );
}
