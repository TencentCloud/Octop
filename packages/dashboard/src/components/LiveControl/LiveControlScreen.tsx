import { useEffect, useState } from "react";
import { ChevronDown, Cloud } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn, useCommittedRef } from "@octop/ui";
import { computerUseApi } from "@/api/modules/computerUse";

const FOLDED_KEY = "octop:live-control-screen-folded";
/** Pause between two pictures. A slow link stretches it, never stacks requests. */
const BUSY_MS = 500;
const IDLE_MS = 3000;
const RETRY_MS = 5000;
/** No answer for this long: say so instead of passing an old picture as live. */
const STALE_MS = 8000;

/** What the cloud expert is operating: the user cannot see that desktop. */
export default function LiveControlScreen({
  agentId,
  cloudName,
  active,
  busy,
}: {
  agentId: string;
  cloudName: string;
  active: boolean;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const [folded, setFolded] = useState(
    () => localStorage.getItem(FOLDED_KEY) === "1",
  );
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);

  // `busy` only changes how soon the next picture is asked for; it must not
  // abort the request already in flight every time a task starts or ends.
  const busyRef = useCommittedRef(busy);

  useEffect(() => {
    if (!active || folded) return;
    const controller = new AbortController();
    let timer = 0;
    let stale = 0;
    const load = async () => {
      stale = window.setTimeout(() => setFailed(true), STALE_MS);
      let retry = false;
      try {
        const blob = await computerUseApi.screen(agentId, controller.signal);
        window.clearTimeout(stale);
        if (controller.signal.aborted) return;
        setSrc(URL.createObjectURL(blob));
        setFailed(false);
      } catch {
        window.clearTimeout(stale);
        if (controller.signal.aborted) return;
        setFailed(true);
        retry = true;
      }
      const wait = retry ? RETRY_MS : busyRef.current ? BUSY_MS : IDLE_MS;
      timer = window.setTimeout(() => void load(), wait);
    };
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.clearTimeout(stale);
    };
  }, [active, agentId, busyRef, folded]);

  useEffect(() => () => URL.revokeObjectURL(src), [src]);

  const name = cloudName || t("liveControl.cloud.fallbackName");
  const toggle = () =>
    setFolded((value) => {
      localStorage.setItem(FOLDED_KEY, value ? "0" : "1");
      return !value;
    });

  return (
    <div className="px-2.5 pt-2">
      <button
        type="button"
        aria-expanded={!folded}
        title={t(
          folded
            ? "liveControl.cloud.showScreen"
            : "liveControl.cloud.hideScreen",
        )}
        onClick={toggle}
        className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent px-1.5 py-1 text-left text-xs text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-(--focus-accent)"
      >
        <Cloud size={13} className="shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          {t(
            failed && !folded
              ? "liveControl.cloud.screenFailed"
              : "liveControl.cloud.screen",
            { name },
          )}
        </span>
        <ChevronDown
          size={13}
          className={cn(
            "shrink-0 transition-transform",
            !folded && "rotate-180",
          )}
        />
      </button>
      {src && !folded ? (
        <img
          src={src}
          alt={t("liveControl.cloud.screen", { name })}
          draggable={false}
          className={cn(
            "mt-1 block max-h-72 w-full rounded-lg bg-muted object-contain ring-1 ring-border transition-opacity",
            failed && "opacity-50",
          )}
        />
      ) : null}
    </div>
  );
}
