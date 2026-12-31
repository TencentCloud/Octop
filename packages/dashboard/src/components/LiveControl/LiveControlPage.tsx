import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@octop/ui";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { getDesktopBridge } from "@/utils/desktopBridge";
import { DESKTOP_DRAG_REGION_CLASS } from "@/utils/desktopChrome";
import { LIVE_CONTROL_PATH } from "@/utils/liveControl";
import { canAccessPath } from "@/utils/permissions";
import LiveControlPanel from "./LiveControlPanel";
import ShortcutField from "./ShortcutField";
import { useLiveControl } from "./useLiveControl";

/** Content of the desktop app's floating window. The window is transparent. */
export default function LiveControlPage() {
  const navigate = useNavigate();
  const shell = getDesktopBridge()?.liveControl;
  const user = useCurrentUser();
  const rootRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    document.documentElement.dataset.octopLiveControl = "";
    return () => {
      delete document.documentElement.dataset.octopLiveControl;
    };
  }, []);

  useEffect(() => {
    const node = rootRef.current;
    if (!node || !shell) return;
    const fit = () => shell.resize(Math.ceil(node.offsetHeight));
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, [shell]);

  const close = useCallback(() => {
    if (shell) shell.hide();
    else navigate("/");
  }, [navigate, shell]);

  return (
    <div ref={rootRef} className="mx-auto w-full max-w-120 p-4">
      {canAccessPath(user, LIVE_CONTROL_PATH) ? (
        <Capsule onClose={close} />
      ) : (
        <NoPermission onClose={close} />
      )}
    </div>
  );
}

function Capsule({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const shell = getDesktopBridge()?.liveControl;
  const [shown, setShown] = useState(true);
  const [focusKey, setFocusKey] = useState(0);
  const state = useLiveControl(shown, true);

  useEffect(
    () =>
      shell?.onShown(() => {
        setShown(true);
        setFocusKey((key) => key + 1);
      }),
    [shell],
  );

  useEffect(() => shell?.onHidden(() => setShown(false)), [shell]);

  return (
    <LiveControlPanel
      state={state}
      shown={shown}
      focusKey={focusKey}
      onClose={onClose}
      onOpen={(path) => {
        if (shell) shell.openInApp(path);
        else navigate(path);
      }}
      onSent={shell?.releaseFocus}
      shortcut={shell ? <ShortcutField /> : undefined}
    />
  );
}

/** The tray and the shortcut open the window for every signed-in user. */
function NoPermission({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  return (
    <section
      role="alert"
      aria-label={t("liveControl.title")}
      className={`${DESKTOP_DRAG_REGION_CLASS} flex items-center gap-3 rounded-[20px] bg-background px-4 py-3 text-foreground shadow-[0_12px_32px_rgba(0,0,0,0.18),0_2px_6px_rgba(0,0,0,0.08)] ring-1 ring-border ring-inset`}
    >
      <p className="m-0 mr-auto text-[13px] leading-normal">
        {t("liveControl.noPermission")}
      </p>
      <Button size="small" onClick={onClose}>
        {t("common.close")}
      </Button>
    </section>
  );
}
