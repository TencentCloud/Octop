import { useEffect, useState } from "react";
import { Button, cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import {
  getDesktopBridge,
  type LiveControlShortcut,
} from "@/utils/desktopBridge";
import { isMacPlatform } from "@/utils/railShortcuts";
import { acceleratorFromKey, acceleratorLabel } from "./liveControlModel";

/** Record the system-wide shortcut that shows and hides the capsule. */
export default function ShortcutField() {
  const { t } = useTranslation();
  const [value, setValue] = useState<LiveControlShortcut | null>(null);
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    void getDesktopBridge()?.liveControl?.shortcut().then(setValue);
  }, []);

  const save = async (accelerator: string) => {
    setRecording(false);
    const next =
      await getDesktopBridge()?.liveControl?.setShortcut(accelerator);
    if (next) setValue(next);
  };

  if (!value) return null;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-[13px]">
        <span className="mr-auto">{t("liveControl.shortcut.label")}</span>
        <button
          type="button"
          aria-label={t("liveControl.shortcut.record")}
          onClick={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={(event) => {
            if (!recording) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Escape") {
              setRecording(false);
              return;
            }
            const accelerator = acceleratorFromKey(event.nativeEvent);
            if (accelerator) void save(accelerator);
          }}
          className={cn(
            "h-7 min-w-28 cursor-pointer rounded-lg border border-border bg-muted px-2.5 text-xs font-medium text-foreground",
            recording && "border-(--focus-accent) text-muted-foreground",
          )}
        >
          {recording
            ? t("liveControl.shortcut.press")
            : acceleratorLabel(value.accelerator, isMacPlatform()) ||
              t("liveControl.shortcut.off")}
        </button>
        {value.accelerator ? (
          <Button size="small" type="text" onClick={() => void save("")}>
            {t("liveControl.shortcut.turnOff")}
          </Button>
        ) : null}
      </div>
      {value.accelerator && !value.registered ? (
        <p role="alert" className="m-0 text-xs text-(--fn-color-warning-text)">
          {t("liveControl.shortcut.taken")}
        </p>
      ) : null}
    </div>
  );
}
