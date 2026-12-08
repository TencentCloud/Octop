import { Tooltip } from "@/ui";
import {
  Archive,
  Box,
  CircleDashed,
  Database,
  Folder,
  HardDrive,
  Layers,
  Monitor,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import type { BackendFlagIcon } from "./backendFlagModel";
import { backendFlagIcon, resolveBackendFlag } from "./backendFlagModel";
import { useNamedStorageBackends } from "./useNamedStorageBackends";

const BACKEND_FLAG_KIND_CLASS: Partial<Record<BackendFlagIcon, string>> = {
  shell:
    "text-[#3d5a80] bg-[rgba(61,90,128,0.12)] dark:text-[#9db4d0] dark:bg-[rgba(61,90,128,0.28)]",
  filesystem:
    "text-[#389e0d] bg-[rgba(82,196,26,0.12)] dark:text-[#95de64] dark:bg-[rgba(82,196,26,0.18)]",
  database:
    "text-[#0958d9] bg-[rgba(22,119,255,0.1)] dark:text-[#69b1ff] dark:bg-[rgba(22,119,255,0.2)]",
  storage:
    "text-[#d46b08] bg-[rgba(250,140,22,0.12)] dark:text-[#ffc069] dark:bg-[rgba(250,140,22,0.18)]",
  sandbox:
    "text-[#08979c] bg-[rgba(19,194,194,0.12)] dark:text-[#5cdbd3] dark:bg-[rgba(19,194,194,0.18)]",
  composite:
    "text-[#1d39c4] bg-[rgba(47,84,235,0.1)] dark:text-[#85a5ff] dark:bg-[rgba(47,84,235,0.22)]",
};

interface BackendFlagProps {
  config: Record<string, unknown> | null | undefined;
  /**
   * Missing specs use the local-shell default. Peer experts do too: an
   * omitted backend is the same default on the other Octop.
   */
  assumeDefault?: boolean;
}

const FAMILY_ICON: Record<BackendFlagIcon, LucideIcon> = {
  shell: Monitor,
  filesystem: Folder,
  database: Database,
  storage: Archive,
  sandbox: Box,
  composite: Layers,
  state: CircleDashed,
  generic: HardDrive,
};

/**
 * One tinted line icon per backend family. The full name stays in the tooltip.
 */
export default function BackendFlag({
  config,
  assumeDefault = true,
}: BackendFlagProps) {
  const { t } = useTranslation();
  const backends = useNamedStorageBackends();
  const model = resolveBackendFlag(config?.backend, backends, {
    assumeDefault,
  });
  if (!model) return null;

  const label = model.labelText ?? (model.labelKey ? t(model.labelKey) : "");
  const kind = backendFlagIcon(model);
  const Icon = FAMILY_ICON[kind];

  return (
    <Tooltip title={label || undefined} mouseEnterDelay={0.3}>
      <span
        className={cn(
          "inline-flex size-[22px] shrink-0 items-center justify-center rounded-[6px] bg-muted leading-none text-muted-foreground",
          BACKEND_FLAG_KIND_CLASS[kind],
        )}
        role="img"
        aria-label={label}
      >
        <Icon size={13} strokeWidth={1.75} />
      </span>
    </Tooltip>
  );
}
