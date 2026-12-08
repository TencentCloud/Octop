import { useMemo, useState } from "react";
import { Input, Popover } from "@/ui";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { SUBAGENT_EMOJI_OPTIONS } from "../utils/subagentEmojis";

interface EmojiPickerProps {
  value?: string;
  onChange?: (emoji: string) => void;
  /** Shown when value is empty (subagents default 🤖, skills ✨). */
  fallback?: string;
}

/** Popover grid of catalog emojis for subagent / skill icon selection. */
export default function EmojiPicker({
  value,
  onChange,
  fallback = "🤖",
}: EmojiPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const options = useMemo(() => {
    const q = query.trim();
    if (!q) return SUBAGENT_EMOJI_OPTIONS as readonly string[];
    // Exact / substring match so pasted or partially typed emoji still filters.
    return SUBAGENT_EMOJI_OPTIONS.filter((emoji) => emoji.includes(q));
  }, [query]);

  const current = (value || "").trim() || fallback;

  const panel = (
    <div className="flex w-[min(320px,72vw)] flex-col gap-2 p-2.5">
      <Input
        allowClear
        size="small"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("common.emojiSearchPlaceholder")}
        aria-label={t("common.emojiSearchPlaceholder")}
        className="shrink-0"
      />
      <div
        className="grid max-h-[240px] grid-cols-8 gap-1 overflow-auto p-0.5"
        role="listbox"
        aria-label={t("common.emojiPickerLabel")}
      >
        {options.map((emoji) => {
          const active = emoji === current;
          return (
            <button
              key={emoji}
              type="button"
              role="option"
              aria-selected={active}
              aria-label={emoji}
              className={cn(
                "flex aspect-square min-h-[34px] w-full cursor-pointer items-center justify-center rounded-md border p-0 text-xl leading-none transition-[background-color,border-color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-[1px] focus-visible:outline-ring",
                active
                  ? "border-foreground bg-primary/10 dark:bg-primary/15"
                  : "border-transparent bg-transparent hover:bg-accent",
              )}
              onClick={() => {
                onChange?.(emoji);
                setOpen(false);
                setQuery("");
              }}
            >
              <span aria-hidden>{emoji}</span>
            </button>
          );
        })}
        {options.length === 0 ? (
          <div className="col-span-full px-2 py-4 text-center text-[13px] text-muted-foreground">
            {t("common.emojiNoResults")}
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <Popover
      trigger="click"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
      content={panel}
      placement="bottomLeft"
      arrow={false}
    >
      <button
        type="button"
        className="inline-flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md border border-input bg-background py-1 pr-3 pl-2 text-foreground transition-[border-color,box-shadow] duration-150 hover:border-ring focus-visible:border-ring focus-visible:shadow-[0_0_0_2px_color-mix(in srgb, var(--ring) 25%, transparent)] focus-visible:outline-none"
        aria-label={t("common.emojiPickerLabel")}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span
          className="inline-flex size-7 items-center justify-center rounded-lg bg-muted text-lg leading-none"
          aria-hidden
        >
          {current}
        </span>
        <span className="text-[13px] text-foreground/80">
          {t("common.emojiPick")}
        </span>
      </button>
    </Popover>
  );
}
