import { useEffect, useRef, useState } from "react";
import { AudioLines } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import LiveControlPanel from "./LiveControlPanel";
import { useLiveControl } from "./useLiveControl";

/**
 * Opening Live Control on the web needs the desktop picture first, so connect
 * once without asking for another click, as soon as the desktop is ready.
 */
export function useLiveControlConnect(ready: boolean, connect: () => void) {
  const [params] = useSearchParams();
  const requested = params.get("live") === "1";
  const connected = useRef(false);

  useEffect(() => {
    if (!requested) {
      connected.current = false;
    } else if (ready && !connected.current) {
      connected.current = true;
      connect();
    }
  }, [requested, ready, connect]);
}

/** The capsule over the live remote desktop picture. */
export default function LiveControlDock() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const requested = params.get("live") === "1";
  const [open, setOpen] = useState(requested);

  useEffect(() => {
    if (!requested) return;
    setOpen(true);
    setParams(
      (current) => {
        current.delete("live");
        return current;
      },
      { replace: true },
    );
  }, [requested, setParams]);

  return (
    <div className="absolute bottom-4 left-1/2 z-4 flex w-[min(460px,calc(100%-24px))] -translate-x-1/2 justify-center">
      {open ? (
        <DockedPanel onClose={() => setOpen(false)} />
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border-0 bg-background px-4 text-[13px] font-medium text-foreground shadow-[0_4px_16px_rgba(0,0,0,0.22)] ring-1 ring-border transition-colors ring-inset hover:bg-muted focus-visible:outline-2 focus-visible:outline-(--focus-accent)"
        >
          <AudioLines size={15} />
          {t("liveControl.title")}
        </button>
      )}
    </div>
  );
}

function DockedPanel({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const state = useLiveControl(true);
  return <LiveControlPanel state={state} onClose={onClose} onOpen={navigate} />;
}
