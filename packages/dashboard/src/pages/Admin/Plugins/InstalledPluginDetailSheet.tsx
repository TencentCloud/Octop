import { type Dispatch, type ReactNode, type SetStateAction } from "react";
import {
  Alert,
  Switch,
  Tag,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { message } from "@/utils/message";
import { useTranslation } from "react-i18next";
import { pluginsApi, type InstalledPlugin } from "@/api/modules/plugins";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { ResourceVisibilityCollapse } from "@/components/ResourceVisibilityFields";
import { apiErrorMessage } from "@/utils/apiError";
import { PluginCapabilities } from "./PluginCapabilities";
import { PluginDetailIdentity } from "./PluginDetailIdentity";
import {
  PLUGIN_DRAWER_CONTENT_CLASS,
  PLUGIN_DRAWER_SECTION_CLASS,
  PLUGIN_DRAWER_SECTION_TITLE_CLASS,
  PLUGIN_REQUIRES_TAGS_CLASS,
} from "@/components/plugins/pluginStyles";

export const DETAIL_ROW_CLASS =
  "grid grid-cols-[72px_minmax(0,1fr)] items-baseline gap-x-3 gap-y-0.5";
export const DETAIL_LABEL_CLASS =
  "text-xs leading-[1.45] text-muted-foreground";
export const DETAIL_VALUE_CLASS =
  "min-w-0 text-[13px] leading-[1.45] wrap-break-word text-foreground";
export const DETAIL_MONO_CLASS =
  "font-[ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace] text-xs text-muted-foreground";

export function InstalledPluginDetailSheet({
  detail,
  setDetail,
  setPlugins,
  togglingId,
  handleToggleEnabled,
  statusTag,
}: {
  detail: InstalledPlugin | null;
  setDetail: Dispatch<SetStateAction<InstalledPlugin | null>>;
  setPlugins: Dispatch<SetStateAction<InstalledPlugin[]>>;
  togglingId: string | null;
  handleToggleEnabled: (
    row: InstalledPlugin,
    enabled: boolean,
  ) => void | Promise<void>;
  statusTag: (row: InstalledPlugin, t: (key: string) => string) => ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Sheet
      open={!!detail}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setDetail(null);
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {t("plugins.detailTitle")}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          {detail ? (
            <div className={PLUGIN_DRAWER_CONTENT_CLASS}>
              {detail.error ? (
                <Alert
                  type="error"
                  showIcon
                  message={detail.error}
                  className="mt-0 mb-4"
                />
              ) : null}

              <PluginDetailIdentity
                icon={detail.icon}
                name={detail.name}
                id={detail.id}
                description={detail.description}
                author={detail.author}
                version={detail.version}
                trailing={statusTag(detail, t)}
              >
                <div className="flex flex-col gap-2 border-t border-border pt-3">
                  <div className={DETAIL_ROW_CLASS}>
                    <span className={DETAIL_LABEL_CLASS}>
                      {t("plugins.colPath")}
                    </span>
                    <span className={cn(DETAIL_VALUE_CLASS, DETAIL_MONO_CLASS)}>
                      {detail.path || "—"}
                    </span>
                  </div>
                  <div className={DETAIL_ROW_CLASS}>
                    <span className={DETAIL_LABEL_CLASS}>
                      {t("plugins.colUi")}
                    </span>
                    <span className={cn(DETAIL_VALUE_CLASS, DETAIL_MONO_CLASS)}>
                      {detail.ui?.entry || "—"}
                    </span>
                  </div>
                  <div className={DETAIL_ROW_CLASS}>
                    <span className={DETAIL_LABEL_CLASS}>
                      {t("plugins.colRequires")}
                    </span>
                    <span className={DETAIL_VALUE_CLASS}>
                      {(detail.requires || []).length > 0 ? (
                        <span className={PLUGIN_REQUIRES_TAGS_CLASS}>
                          {detail.requires!.map((req) => (
                            <Tag key={req}>{req}</Tag>
                          ))}
                        </span>
                      ) : (
                        "—"
                      )}
                    </span>
                  </div>
                </div>
              </PluginDetailIdentity>

              <PluginCapabilities
                tools={detail.tools}
                skills={detail.skills}
                hooks={detail.hooks}
                uiWindows={detail.ui_windows}
                apps={detail.apps}
              />

              <section className={PLUGIN_DRAWER_SECTION_CLASS}>
                <div className="flex items-center justify-between gap-4">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className={PLUGIN_DRAWER_SECTION_TITLE_CLASS}>
                      {t("plugins.colEnabled")}
                    </span>
                    <span className="text-xs leading-normal text-muted-foreground">
                      {t("plugins.detailEnableHint")}
                    </span>
                  </div>
                  <Switch
                    checked={detail.enabled !== false}
                    loading={togglingId === detail.id}
                    disabled={!!detail.error}
                    onChange={(checked) =>
                      void handleToggleEnabled(detail, checked)
                    }
                  />
                </div>
              </section>

              <ResourceVisibilityCollapse
                allowOwner={false}
                visibility={detail.visibility === "groups" ? "groups" : "all"}
                groupIds={detail.group_ids ?? []}
                hint={t("resourceVisibility.groupAccessHint")}
                defaultOpen={detail.visibility === "groups"}
                onChange={(next) => {
                  const nextVisibility: ResourceVisibilityMode =
                    next.visibility === "groups" ? "groups" : "all";
                  if (
                    nextVisibility === "groups" &&
                    next.groupIds.length === 0
                  ) {
                    setDetail({
                      ...detail,
                      visibility: "groups",
                      group_ids: [],
                    });
                    return;
                  }
                  void pluginsApi
                    .setVisibility(detail.id, {
                      visibility: nextVisibility,
                      group_ids:
                        nextVisibility === "groups" ? next.groupIds : [],
                    })
                    .then((updated) => {
                      setDetail(updated);
                      setPlugins((prev) =>
                        prev.map((row) =>
                          row.id === updated.id ? updated : row,
                        ),
                      );
                      message.success(t("plugins.visibilitySaved"));
                    })
                    .catch((err: unknown) => {
                      message.error(
                        apiErrorMessage(err, t("plugins.visibilityFailed"), t),
                      );
                    });
                }}
              />
            </div>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
