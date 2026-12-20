import type { ReactNode } from "react";
import { Tag } from "@octop/ui";
import { useTranslation } from "react-i18next";

import { CopyableResourceId } from "@/components/CopyableResourceId";
import { PluginIconView } from "@/components/plugins/PluginIconView";
import {
  PLUGIN_DRAWER_SECTION_CLASS,
  PLUGIN_DRAWER_SECTION_TITLE_CLASS,
} from "@/components/plugins/pluginStyles";

/** Basic-info block, same shape as the expert profile drawer. */
export function PluginDetailIdentity({
  icon,
  name,
  id,
  description,
  version,
  author,
  trailing,
  crossOrigin,
  error,
  children,
}: {
  icon?: string | null;
  name?: string | null;
  id: string;
  description?: string | null;
  version?: string | null;
  author?: string | null;
  trailing?: ReactNode;
  crossOrigin?: "anonymous" | "use-credentials";
  error?: string | null;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const displayAuthor = author?.trim() || t("plugins.officialAuthor");

  return (
    <section className={PLUGIN_DRAWER_SECTION_CLASS}>
      <h4 className={PLUGIN_DRAWER_SECTION_TITLE_CLASS}>
        {t("plugins.detailInfo")}
      </h4>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2">
        <PluginIconView
          icon={icon}
          size={28}
          className="shrink-0"
          crossOrigin={crossOrigin}
        />
        <div className="min-w-0 text-[15px] leading-[1.4] font-semibold wrap-break-word text-foreground">
          {name || id}
        </div>
        {version?.trim() ? (
          <span className="text-xs leading-[1.4] text-muted-foreground">
            v{version.trim()}
          </span>
        ) : null}
        <CopyableResourceId
          label={t("plugins.colPluginId")}
          value={id}
          copyTitle={t("skills.copyId")}
        />
      </div>
      {error ? (
        <p className="m-0 text-[13px] leading-[1.6] wrap-break-word text-destructive">
          {error}
        </p>
      ) : null}
      {description || !error ? (
        <p className="m-0 text-[13px] leading-[1.6] wrap-break-word text-muted-foreground">
          {description || t("plugins.noDescription")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Tag bordered={false}>
          {t("plugins.colAuthor")}: {displayAuthor}
        </Tag>
        {trailing}
      </div>
      {children}
    </section>
  );
}
