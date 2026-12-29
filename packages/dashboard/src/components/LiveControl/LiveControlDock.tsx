import { useEffect, useRef } from "react";
import { AudioLines } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import LiveControlPanel from "./LiveControlPanel";
import { useDockDrag } from "./useDockDrag";
import { useLiveControl } from "./useLiveControl";

const PARAM = "live";

/**
 * Opening Live Control on the web needs the desktop picture first, so connect
 * once without asking for another click, as soon as the desktop is ready. The
 * URL keeps ``live=1`` while the capsule is open, so a reload in the middle of
 * a task comes back to it.
 */
export function useLiveControlConnect(
  ready: boolean,
  streaming: boolean,
  connect: () => void,
) {
  const [params] = useSearchParams();
  const { key } = useLocation();
  const requested = params.get(PARAM) === "1";
  // The visit already connected. The user may have disconnected since; only
  // opening Live Control again connects again.
  const connected = useRef("");

  useEffect(() => {
    if (!requested) return;
    if (streaming) {
      connected.current = key;
    } else if (ready && connected.current !== key) {
      connected.current = key;
      connect();
    }
  }, [requested, ready, streaming, connect, key]);
}

/** The capsule over the live remote desktop picture. */
export default function LiveControlDock() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const open = params.get(PARAM) === "1";
  const setOpen = (next: boolean) =>
    setParams(
      (current) => {
        if (next) current.set(PARAM, "1");
        else current.delete(PARAM);
        return current;
      },
      { replace: true },
    );

  const { style, onPointerDown } = useDockDrag();

  return (
    <div
      style={open ? style : undefined}
      onPointerDown={onPointerDown}
      className="absolute bottom-4 left-1/2 z-4 flex w-[min(460px,calc(100%-24px))] -translate-x-1/2 justify-center [&_header]:cursor-grab [&_header]:touch-none"
    >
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
