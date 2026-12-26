import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import { getDesktopBridge } from "@/utils/desktopBridge";
import LiveControlPanel from "./LiveControlPanel";
import ShortcutField from "./ShortcutField";
import { useLiveControl } from "./useLiveControl";

/** Content of the desktop app's floating window. The window is transparent. */
export default function LiveControlPage() {
  const navigate = useNavigate();
  const shell = getDesktopBridge()?.liveControl;
  const [shown, setShown] = useState(true);
  const [focusKey, setFocusKey] = useState(0);
  const state = useLiveControl(shown);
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

  useEffect(
    () =>
      shell?.onShown(() => {
        setShown(true);
        setFocusKey((key) => key + 1);
      }),
    [shell],
  );

  useEffect(() => shell?.onHidden(() => setShown(false)), [shell]);

  const close = useCallback(() => {
    if (shell) shell.hide();
    else navigate("/");
  }, [navigate, shell]);

  return (
    <div ref={rootRef} className="mx-auto w-full max-w-120 p-4">
      <LiveControlPanel
        state={state}
        focusKey={focusKey}
        onClose={close}
        onOpen={(path) => {
          if (shell) shell.openInApp(path);
          else navigate(path);
        }}
        onSent={shell?.releaseFocus}
        shortcut={shell ? <ShortcutField /> : undefined}
      />
    </div>
  );
}
