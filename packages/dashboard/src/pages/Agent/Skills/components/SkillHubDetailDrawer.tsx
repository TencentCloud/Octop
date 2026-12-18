// dashboard/src/pages/Agent/Skills/components/SkillHubDetailDrawer.tsx
import type { ReactNode } from "react";
import { Button, Tag, Empty } from "@/ui";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import {
  CircleCheck,
  Download,
  LayoutGrid,
  RefreshCw,
  Star,
  Zap,
} from "lucide-react";
import { useTranslation } from "react-i18next";

export interface SkillHubSkill {
  slug: string;
  name: string;
  description: string;
  version: string;
  // Optional rich fields returned by the rankings API (absent from search).
  description_zh?: string;
  downloads?: number;
  installs?: number;
  stars?: number;
  verified?: boolean;
  iconUrl?: string | null;
  category?: string;
  labels?: Record<string, unknown> | null;
}

interface SkillHubDetailDrawerProps {
  open: boolean;
  skill: SkillHubSkill | null;
  onClose: () => void;
  onInstall: (skill: SkillHubSkill) => void;
  installing: boolean;
  isInstalled: boolean;
}

function requiresApiKey(skill: SkillHubSkill): boolean {
  const v = skill.labels?.["requires_api_key"];
  return v === true || v === "true";
}

function fmt(n?: number): string {
  if (typeof n !== "number") return "—";
  if (n >= 10000) return `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}w`;
  return n.toLocaleString();
}

function Stat({
  icon,
  value,
  label,
}: {
  icon: ReactNode;
  value: string;
  label: string;
}) {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 4,
      }}
    >
      <div
        style={{
          fontSize: 18,
          fontWeight: 600,
          color: "var(--foreground)",
          lineHeight: 1.2,
        }}
      >
        {value}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          fontSize: 12,
          color: "var(--muted-foreground)",
        }}
      >
        {icon}
        {label}
      </div>
    </div>
  );
}

function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        fontSize: 12,
        fontWeight: 500,
        letterSpacing: 0.3,
        color: "var(--muted-foreground)",
        marginBottom: 10,
      }}
    >
      {children}
    </div>
  );
}

export function SkillHubDetailDrawer({
  open,
  skill,
  onClose,
  onInstall,
  installing,
  isInstalled,
}: SkillHubDetailDrawerProps) {
  const { t } = useTranslation();

  if (!skill) return null;

  const desc = skill.description_zh || skill.description;
  const hasStats =
    typeof skill.downloads === "number" ||
    typeof skill.installs === "number" ||
    typeof skill.stars === "number";

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                minWidth: 0,
              }}
            >
              {skill.iconUrl ? (
                <img
                  src={skill.iconUrl}
                  alt=""
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 9,
                    objectFit: "cover",
                    flexShrink: 0,
                  }}
                />
              ) : (
                <span
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 9,
                    flexShrink: 0,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background:
                      "color-mix(in srgb, var(--primary) 12%, transparent)",
                    color: "var(--primary)",
                    fontSize: 18,
                  }}
                >
                  <Zap size={18} fill="currentColor" />
                </span>
              )}
              <span
                style={{
                  fontSize: 16,
                  fontWeight: 600,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {skill.name}
              </span>
              {skill.verified && (
                <CircleCheck
                  size={15}
                  style={{ color: "var(--primary)", flexShrink: 0 }}
                />
              )}
            </div>
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
          <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
            {/* Tags row: version + status + api-key + category */}
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                alignItems: "center",
              }}
            >
              <Tag bordered={false} style={{ background: "var(--muted)" }}>
                {t("skills.skillVersion")} {skill.version || "—"}
              </Tag>
              {isInstalled && <Tag color="green">{t("skills.installed")}</Tag>}
              {requiresApiKey(skill) && (
                <Tag color="orange">{t("skills.requiresApiKey")}</Tag>
              )}
              {skill.category && <Tag bordered={false}>{skill.category}</Tag>}
            </div>

            {/* Stats card */}
            {hasStats && (
              <div
                style={{
                  display: "flex",
                  alignItems: "stretch",
                  padding: "16px 8px",
                  background: "var(--muted)",
                  borderRadius: 12,
                }}
              >
                <Stat
                  icon={<Download size={14} />}
                  value={fmt(skill.downloads)}
                  label={t("skills.downloads")}
                />
                <div style={{ width: 1, background: "var(--border)" }} />
                <Stat
                  icon={<LayoutGrid size={14} fill="currentColor" />}
                  value={fmt(skill.installs)}
                  label={t("skills.installs")}
                />
                <div style={{ width: 1, background: "var(--border)" }} />
                <Stat
                  icon={<Star size={14} fill="currentColor" />}
                  value={fmt(skill.stars)}
                  label={t("skills.stars")}
                />
              </div>
            )}

            {/* Description */}
            <div>
              <FieldLabel>{t("skills.skillDescription")}</FieldLabel>
              {desc ? (
                <div
                  style={{
                    fontSize: 14,
                    lineHeight: 1.7,
                    color: "var(--foreground)",
                  }}
                >
                  {desc}
                </div>
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t("skills.noDescription")}
                />
              )}
            </div>

            {/* Slug */}
            <div>
              <FieldLabel>ID / Slug</FieldLabel>
              <div
                style={{
                  fontSize: 13,
                  fontFamily: "var(--font-mono, monospace)",
                  padding: "10px 14px",
                  background: "var(--muted)",
                  borderRadius: 8,
                  wordBreak: "break-all",
                  color: "var(--muted-foreground)",
                }}
              >
                {skill.slug}
              </div>
            </div>
          </div>
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button
            type={isInstalled ? "default" : "primary"}
            size="large"
            icon={
              isInstalled ? <RefreshCw size={14} /> : <Download size={14} />
            }
            loading={installing}
            disabled={installing}
            onClick={() => onInstall(skill)}
            style={{ width: "100%" }}
          >
            {installing
              ? t("skills.installing")
              : isInstalled
                ? t("skills.reinstall")
                : t("skills.install")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
