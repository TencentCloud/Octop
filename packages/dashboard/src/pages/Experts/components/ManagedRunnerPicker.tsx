import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/ui";
import { Check } from "lucide-react";
import { cn } from "@octop/ui";

import {
  BUILTIN_RUNNER_ORDER,
  isBuiltinRunner,
  runnerIcon,
  runnerIntroKey,
  runnerLabelKey,
} from "../../Agent/ACP/constants";

function orderedRunners(runners: string[]): string[] {
  const enabled = new Set(runners);
  const builtins = BUILTIN_RUNNER_ORDER.filter((id) => enabled.has(id));
  const custom = runners
    .filter((id) => !isBuiltinRunner(id))
    .sort((left, right) => left.localeCompare(right));
  return [...builtins, ...custom];
}

/** Single-select runner cards: icon and title, same chrome as team members. */
export default function ManagedRunnerPicker({
  value,
  onChange,
  runners,
}: {
  value?: string;
  onChange?: (id: string) => void;
  runners: string[];
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const rows = useMemo(() => orderedRunners(runners), [runners]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((id) => {
      const title = (
        isBuiltinRunner(id) ? t(runnerLabelKey(id)) : id
      ).toLowerCase();
      return title.includes(needle) || id.toLowerCase().includes(needle);
    });
  }, [query, rows, t]);

  return (
    <div className="flex flex-col gap-2">
      <Input
        allowClear
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("experts.managed.runnerSearch")}
      />
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-muted/60 px-3.5 py-3 text-center text-xs leading-[1.5] text-muted-foreground">
          {rows.length === 0
            ? t("experts.managed.noRunners")
            : t("experts.managed.runnerSearchEmpty")}
        </div>
      ) : (
        <div className="grid max-h-[360px] grid-cols-2 gap-2 overflow-y-auto p-0.5 max-[640px]:grid-cols-1">
          {filtered.map((id) => {
            const active = value === id;
            const title = isBuiltinRunner(id) ? t(runnerLabelKey(id)) : id;
            const intro = t(runnerIntroKey(id), { command: id });
            return (
              <button
                key={id}
                type="button"
                className={cn(
                  "relative flex min-w-0 cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-background p-2.5 text-left transition-[border-color,background,box-shadow] duration-150 hover:border-[color-mix(in_srgb,var(--primary)_35%,var(--border))] hover:bg-[color-mix(in_srgb,var(--primary)_4%,var(--background))]",
                  active &&
                    "border-[color-mix(in_srgb,var(--primary)_50%,var(--border))] bg-[color-mix(in_srgb,var(--primary)_6%,var(--background))] shadow-none",
                )}
                onClick={() => onChange?.(id)}
                aria-pressed={active}
              >
                {active ? (
                  <span
                    className="absolute top-2 right-2 inline-flex size-[18px] items-center justify-center rounded-full bg-primary text-primary-foreground"
                    aria-hidden
                  >
                    <Check size={11} strokeWidth={3} />
                  </span>
                ) : null}
                <div
                  className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-[10px]"
                  style={{ background: "var(--muted)" }}
                >
                  <img
                    src={runnerIcon(id)}
                    alt=""
                    className={cn(
                      "size-7 object-contain",
                      id === "pi" && "dark:invert",
                    )}
                  />
                </div>
                <div className="min-w-0 flex-1 pr-4">
                  <div className="truncate text-[13px] leading-[1.3] font-semibold text-foreground">
                    {title}
                  </div>
                  <div className="mt-1 truncate text-xs leading-[1.45] text-muted-foreground">
                    {intro}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
