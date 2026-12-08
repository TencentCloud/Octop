import type { MouseEvent, ReactNode } from "react";
import { Tooltip } from "@/ui";
import { cn } from "@octop/ui";
import { Plus, X } from "lucide-react";

export type ChromeTabItem = {
  key: string;
  /** Primary label (text or custom node). Truncated via CSS when long. */
  label: ReactNode;
  /** Optional leading icon / status badge. */
  leading?: ReactNode;
  /** Tooltip on hover (e.g. full URL). */
  tooltip?: ReactNode;
  closable?: boolean;
};

export type ChromeTabBarProps = {
  tabs: ChromeTabItem[];
  activeKey?: string;
  onChange: (key: string) => void;
  onClose?: (key: string, e: MouseEvent) => void;
  onNewTab?: () => void;
  newTabTitle?: string;
  /** Right-side actions (theme, AI panel, …). */
  trailing?: ReactNode;
  className?: string;
};

/**
 * Chrome-style session tab bar shared by the remote browser viewer and
 * terminal workbench so tab chips stay pixel-aligned.
 */
export function ChromeTabBar({
  tabs,
  activeKey,
  onChange,
  onClose,
  onNewTab,
  newTabTitle,
  trailing,
  className,
}: ChromeTabBarProps) {
  return (
    <div
      className={cn(
        "flex min-w-0 shrink-0 items-center gap-[var(--browser-chrome-tab-gap)] border-b border-border/60 bg-muted p-[var(--browser-chrome-tab-bar-pad)]",
        className,
      )}
    >
      <div
        className="octop-no-scrollbar flex min-w-0 flex-1 items-center gap-[var(--browser-chrome-tab-gap)] overflow-x-auto"
        role="tablist"
      >
        {tabs.map((tab) => {
          const selected = tab.key === activeKey;
          const node = (
            <div
              role="tab"
              aria-selected={selected}
              className={cn(
                "box-border flex max-w-[200px] shrink-0 cursor-pointer items-center gap-1 rounded-[var(--browser-chrome-tab-radius)] border-t-2 p-[var(--browser-chrome-tab-pad)] text-[length:var(--browser-chrome-tab-font-size)] leading-[var(--browser-chrome-tab-line-height)] whitespace-nowrap select-none",
                selected
                  ? "border-t-[var(--browser-chrome-tab-accent)] bg-background text-foreground"
                  : "border-t-transparent text-muted-foreground hover:text-foreground",
              )}
              onClick={() => onChange(tab.key)}
            >
              {tab.leading}
              <span className="min-w-0 flex-1 truncate">{tab.label}</span>
              {tab.closable && onClose ? (
                <span
                  className="flex shrink-0 items-center rounded-[3px] px-0.5 py-px leading-none opacity-50 hover:bg-border hover:opacity-100"
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose(tab.key, e);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.stopPropagation();
                      onClose(tab.key, e as unknown as MouseEvent);
                    }
                  }}
                >
                  <X size={10} />
                </span>
              ) : null}
            </div>
          );

          if (tab.tooltip != null && tab.tooltip !== "") {
            return (
              <Tooltip key={tab.key} title={tab.tooltip} mouseEnterDelay={0.8}>
                {node}
              </Tooltip>
            );
          }
          return <span key={tab.key}>{node}</span>;
        })}
        {onNewTab ? (
          <Tooltip title={newTabTitle}>
            <button
              type="button"
              className="flex shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent px-1.5 py-1 text-muted-foreground hover:bg-background hover:text-foreground"
              onClick={onNewTab}
              title={newTabTitle}
              aria-label={newTabTitle}
            >
              <Plus size={12} />
            </button>
          </Tooltip>
        ) : null}
      </div>
      {trailing ? (
        <div className="flex shrink-0 items-center gap-1 pr-0.5 pb-0.5">
          {trailing}
        </div>
      ) : null}
    </div>
  );
}
