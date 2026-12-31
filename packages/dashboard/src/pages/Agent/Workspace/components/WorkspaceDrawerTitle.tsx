import { Button, Space, Tooltip, Upload, cn } from "@octop/ui";
import {
  Archive,
  Download,
  RefreshCw,
  Upload as UploadIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { WorkspaceDrawerModel } from "./useWorkspaceDrawer";

export function WorkspaceDrawerTitle({
  model,
}: {
  model: WorkspaceDrawerModel;
}) {
  const { t } = useTranslation();
  const {
    embedded,
    isMobile,
    isProjectMode,
    refreshRoot,
    archiveExporting,
    exportArchive,
    setPendingArchive,
    setArchiveImportOpen,
    upload,
  } = model;
  const uploadLabel = isProjectMode
    ? t("workspace.uploadToCurrentDir", "上传到当前目录")
    : t("common.upload");
  const drawerTitle = (
    <div
      className={cn(
        "flex w-full min-w-0 items-center justify-between gap-2 max-md:gap-1 max-md:pr-0",
        embedded ? "w-max min-w-full" : "pr-5",
      )}
    >
      {!embedded && (
        <span className="min-w-0 flex-1 truncate font-semibold">
          {t("pageShell.workspace.title")}
        </span>
      )}
      <Space
        size={isMobile || embedded ? 4 : 6}
        className="shrink-0 [&_button]:inline-flex [&_button]:h-6.5 [&_button]:items-center [&_button]:justify-center [&_button]:px-2 [&_button]:text-xs max-md:[&_button]:min-w-6.5 max-md:[&_button]:px-1.5 @max-[520px]/workspace-embed:[&_button]:w-6.5 @max-[520px]/workspace-embed:[&_button]:gap-0 @max-[520px]/workspace-embed:[&_button]:px-0 @max-[520px]/workspace-embed:[&_button]:text-[0px]"
      >
        <Tooltip
          title={
            isMobile
              ? t("common.refresh")
              : t(
                  "workspace.refreshHint",
                  "只刷新根目录；子目录在展开时按需加载",
                )
          }
        >
          <Button
            size="small"
            icon={<RefreshCw size={12} />}
            onClick={() => void refreshRoot()}
            aria-label={t("common.refresh")}
          >
            {isMobile ? null : t("common.refresh")}
          </Button>
        </Tooltip>
        {!isProjectMode && (
          <>
            <Tooltip title={t("workspace.exportArchive")}>
              <Button
                size="small"
                icon={<Download size={12} />}
                loading={archiveExporting}
                onClick={() => void exportArchive()}
                aria-label={t("workspace.exportArchive")}
              >
                {isMobile ? null : t("workspace.exportArchive")}
              </Button>
            </Tooltip>
            <Upload
              accept=".zip,application/zip"
              showUploadList={false}
              beforeUpload={(file) => {
                setPendingArchive(file);
                setArchiveImportOpen(true);
                return false;
              }}
            >
              <Tooltip title={t("workspace.importArchive")}>
                <Button
                  size="small"
                  icon={<Archive size={12} />}
                  aria-label={t("workspace.importArchive")}
                >
                  {isMobile ? null : t("workspace.importArchive")}
                </Button>
              </Tooltip>
            </Upload>
          </>
        )}
        <Upload showUploadList={false} beforeUpload={upload} multiple={false}>
          <Tooltip title={uploadLabel}>
            <Button
              size="small"
              icon={<UploadIcon size={12} />}
              aria-label={uploadLabel}
            >
              {isMobile ? null : uploadLabel}
            </Button>
          </Tooltip>
        </Upload>
      </Space>
    </div>
  );
  return drawerTitle;
}
