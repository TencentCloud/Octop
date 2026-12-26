import { useEffect, useState } from "react";
import CloseIcon from "../../../../packages/dashboard/src/assets/window-controls/close.svg?react";
import MaximizeIcon from "../../../../packages/dashboard/src/assets/window-controls/maximize.svg?react";
import MinimizeIcon from "../../../../packages/dashboard/src/assets/window-controls/minimize.svg?react";
import RestoreIcon from "../../../../packages/dashboard/src/assets/window-controls/restore.svg?react";

const GLYPH = {
  minimize: MinimizeIcon,
  maximize: MaximizeIcon,
  restore: RestoreIcon,
  close: CloseIcon,
} as const;

const CAPTION_BTN_BASE =
  "m-0 flex h-full w-[46px] cursor-default items-center justify-center rounded-none border-0 bg-transparent p-0 text-(--text) [&_svg]:block [&_svg]:size-3.5";

function linuxDesktop(): boolean {
  return (
    typeof window.octopDesktop?.windowControls !== "undefined" &&
    /Linux/.test(navigator.userAgent) &&
    !/Android/.test(navigator.userAgent)
  );
}

/**
 * Square caption buttons while the dashboard menu row is not mounted yet.
 * Same 46×32 rectangles as the dashboard: no radius, close turns red.
 */
export function LinuxWindowControls() {
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const shown = linuxDesktop();

  useEffect(() => {
    if (!shown) return;
    const controls = window.octopDesktop?.windowControls;
    if (!controls) return;
    let cancelled = false;
    void controls.isMaximized().then((value: boolean) => {
      if (!cancelled) setMaximized(value);
    });
    const unsubscribe = controls.onMaximizedChange(setMaximized);
    const unsubscribeFullscreen = window.octopDesktop?.onWindowFullscreenChange?.(
      setFullscreen,
    );
    return () => {
      cancelled = true;
      unsubscribe();
      unsubscribeFullscreen?.();
    };
  }, [shown]);

  if (!shown || fullscreen) return null;
  const controls = window.octopDesktop?.windowControls;

  return (
    <div
      className="fixed top-0 right-0 z-[3] flex h-8 [direction:ltr]"
      role="group"
      aria-label="窗口控制"
    >
      <button
        type="button"
        className={`${CAPTION_BTN_BASE} hover:bg-[rgba(127,127,127,0.2)] active:bg-[rgba(127,127,127,0.32)]`}
        title="最小化"
        aria-label="最小化"
        onClick={() => controls?.minimize()}
      >
        <CaptionGlyph kind="minimize" />
      </button>
      <button
        type="button"
        className={`${CAPTION_BTN_BASE} hover:bg-[rgba(127,127,127,0.2)] active:bg-[rgba(127,127,127,0.32)]`}
        title={maximized ? "还原" : "最大化"}
        aria-label={maximized ? "还原" : "最大化"}
        onClick={() => controls?.toggleMaximize()}
      >
        <CaptionGlyph kind={maximized ? "restore" : "maximize"} />
      </button>
      <button
        type="button"
        className={`${CAPTION_BTN_BASE} hover:bg-[#e81123] hover:text-white active:bg-[#c50f1f] active:text-white`}
        title="关闭"
        aria-label="关闭"
        onClick={() => controls?.close()}
      >
        <CaptionGlyph kind="close" />
      </button>
    </div>
  );
}

function CaptionGlyph({ kind }: { kind: keyof typeof GLYPH }) {
  const Icon = GLYPH[kind];
  return <Icon aria-hidden="true" />;
}
