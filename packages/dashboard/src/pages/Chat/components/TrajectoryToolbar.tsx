import { Clock, Search, SquareMinus, SquarePlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";

const TOGGLE_CLASS =
  "inline-flex h-[22px] cursor-pointer items-center gap-1 rounded-[3px] border-0 bg-transparent px-[7px] font-[inherit] text-xs leading-none text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring focus-visible:outline-offset-1 aria-[pressed=true]:text-foreground";

export interface TrajectoryToolbarProps {
  durationOn: boolean;
  onDurationOnChange: (next: boolean) => void;
  allTurnsCollapsed: boolean;
  onToggleAllTurns: () => void;
  allCallsCollapsed: boolean;
  onToggleAllCalls: () => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
}

export default function TrajectoryToolbar({
  durationOn,
  onDurationOnChange,
  allTurnsCollapsed,
  onToggleAllTurns,
  allCallsCollapsed,
  onToggleAllCalls,
  searchQuery,
  onSearchQueryChange,
}: TrajectoryToolbarProps) {
  const { t } = useTranslation();
  const searchLabel = t("chat.trajectoryToolbarSearch", "Search trajectory");
  const durationLabel = t("chat.trajectoryToolbarDuration", "Duration");
  const turnsLabel = t("chat.trajectoryToolbarTurns", "Turns");
  const callsLabel = t("chat.trajectoryToolbarCalls", "Calls");

  return (
    <div className="flex w-full min-w-0 flex-none flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-0.5">
        <button
          type="button"
          className={TOGGLE_CLASS}
          aria-pressed={durationOn}
          aria-label={durationLabel}
          onClick={() => onDurationOnChange(!durationOn)}
        >
          <Clock
            size={12}
            strokeWidth={1.75}
            aria-hidden
            className="flex-none"
          />
          <span
            className="relative inline-block h-2.5 w-5 flex-none rounded-[5px] bg-[var(--border)] transition-colors duration-[120ms] ease-in-out data-[on=true]:bg-primary"
            data-on={durationOn ? "true" : "false"}
            aria-hidden
          >
            <span
              className={cn(
                "absolute top-0.5 left-0.5 size-1.5 rounded-full bg-background transition-transform duration-[120ms] ease-in-out",
                durationOn && "translate-x-[10px]",
              )}
            />
          </span>
          <span>{durationLabel}</span>
        </button>
        <button
          type="button"
          className={TOGGLE_CLASS}
          aria-pressed={allTurnsCollapsed}
          aria-label={turnsLabel}
          onClick={onToggleAllTurns}
        >
          {allTurnsCollapsed ? (
            <SquarePlus
              size={12}
              strokeWidth={1.75}
              aria-hidden
              className="flex-none"
            />
          ) : (
            <SquareMinus
              size={12}
              strokeWidth={1.75}
              aria-hidden
              className="flex-none"
            />
          )}
          <span>{turnsLabel}</span>
        </button>
        <button
          type="button"
          className={TOGGLE_CLASS}
          aria-pressed={allCallsCollapsed}
          aria-label={callsLabel}
          onClick={onToggleAllCalls}
        >
          {allCallsCollapsed ? (
            <SquarePlus
              size={12}
              strokeWidth={1.75}
              aria-hidden
              className="flex-none"
            />
          ) : (
            <SquareMinus
              size={12}
              strokeWidth={1.75}
              aria-hidden
              className="flex-none"
            />
          )}
          <span>{callsLabel}</span>
        </button>
      </div>
      <label className="ml-auto inline-flex h-[26px] w-auto max-w-[220px] min-w-0 flex-[1_1_9rem] cursor-text items-center gap-1.5 rounded-[4px] border border-border bg-muted px-2 hover:border-border focus-within:border-border focus-within:bg-background focus-within:shadow-none focus-within:outline-none @max-[521px]/trajectory:ml-0 @max-[521px]/trajectory:max-w-none @max-[521px]/trajectory:basis-full">
        <Search
          size={12}
          strokeWidth={2}
          aria-hidden
          className="flex-none text-muted-foreground"
        />
        <input
          type="search"
          className="m-0 h-full min-w-0 flex-auto appearance-none border-0 bg-transparent p-0 font-[inherit] text-xs leading-none text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden [&::-webkit-search-results-button]:hidden [&::-webkit-search-results-decoration]:hidden"
          value={searchQuery}
          placeholder={searchLabel}
          aria-label={searchLabel}
          onChange={(event) => onSearchQueryChange(event.target.value)}
        />
      </label>
    </div>
  );
}
