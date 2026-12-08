import type { ReactNode } from "react";
import { Tooltip } from "@/ui";
import { useTranslation } from "react-i18next";

import {
  isBuiltinRunner,
  runnerIcon,
  runnerLabelKey,
} from "../../Agent/ACP/constants";

export function managedRunnerId(
  agent?: {
    kind?: string | null;
    config?: Record<string, unknown> | null;
  } | null,
): string | null {
  if (agent?.kind !== "managed") return null;
  const runner = agent.config?.managed_runner;
  return typeof runner === "string" && runner.trim() ? runner.trim() : null;
}

/** Avatar with the bound ACP runner's icon at the bottom-right. */
export function ManagedAvatarMark({
  runner,
  children,
}: {
  runner?: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const id = (runner || "").trim();
  if (!id) return children;
  const label = isBuiltinRunner(id) ? t(runnerLabelKey(id)) : id;
  return (
    <span
      className="relative inline-flex shrink-0 leading-none"
      data-managed-avatar-mark=""
    >
      {children}
      <Tooltip title={label} mouseEnterDelay={0.3}>
        <span
          className="pointer-events-auto absolute right-[-8%] bottom-[-8%] z-[1] inline-flex size-[38%] max-h-4 max-w-4 min-h-[10px] min-w-[10px] items-center justify-center overflow-hidden rounded-full bg-background leading-none shadow-[0_0_0_1.5px_var(--background)] [&_img]:size-[68%] [&_img]:object-contain"
          aria-label={label}
        >
          <img
            src={runnerIcon(id)}
            alt=""
            className={id === "pi" ? "dark:invert" : undefined}
          />
        </span>
      </Tooltip>
    </span>
  );
}
