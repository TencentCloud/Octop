import { useEffect, useSyncExternalStore, useState } from "react";
import { Tooltip } from "@/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { useTranslation } from "react-i18next";
import { Download, MonitorDown, Share } from "lucide-react";
import {
  subscribePwaPrompt,
  getPwaInstallSnapshot,
  triggerInstall,
  waitForInstallPrompt,
} from "../../pwa-prompt";
import { isDesktopShell } from "../../utils/desktopBridge";

const GUIDE_LIST_CLASS =
  "m-0 mb-5 flex list-none flex-col gap-3.5 p-0 [&_li]:flex [&_li]:items-start [&_li]:gap-3 [&_li]:text-sm [&_li]:leading-[1.55] [&_li]:text-foreground/80";

const GUIDE_STEP_CLASS =
  "mt-px flex size-[26px] shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground";

const GUIDE_INLINE_ICON_CLASS =
  "mx-0.5 my-0 inline-block align-middle text-primary";

const DISMISSED_KEY = "pwa:install-dismissed";
const IOS_SHOWN_KEY = "pwa:ios-guide-shown";

/** Any iOS browser — all support "Add to Home Screen" via the share sheet. */
function isIosDevice(): boolean {
  const ua = navigator.userAgent;
  const ipadOs =
    navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return /iphone|ipad|ipod/i.test(ua) || ipadOs;
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in window.navigator &&
      (window.navigator as { standalone?: boolean }).standalone === true)
  );
}

// ─── iOS guide sheet ──────────────────────────────────────────────────────────

export function IosGuide({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="bottom"
        className="mx-auto max-w-[480px] gap-4 rounded-t-2xl px-6 pt-6 pb-8"
      >
        <SheetHeader className="p-0 text-left">
          <SheetTitle>{t("pwa.addToHomeScreen", "添加到主屏幕")}</SheetTitle>
          <SheetDescription>
            {t("pwa.installAsAppDesc", "将 Octop 安装为 App，随时一键打开。")}
          </SheetDescription>
        </SheetHeader>
        <ol className={GUIDE_LIST_CLASS}>
          <li>
            <span className={GUIDE_STEP_CLASS}>1</span>
            <span>
              {t("pwa.iosStep1Prefix", "点击底部工具栏的")}{" "}
              <Share size={14} className={GUIDE_INLINE_ICON_CLASS} />{" "}
              {t("pwa.iosStep1Suffix", "分享按钮")}
            </span>
          </li>
          <li>
            <span className={GUIDE_STEP_CLASS}>2</span>
            <span>{t("pwa.iosStep2", "向下滚动，点击「添加到主屏幕」")}</span>
          </li>
          <li>
            <span className={GUIDE_STEP_CLASS}>3</span>
            <span>{t("pwa.iosStep3", "点击右上角「添加」完成安装")}</span>
          </li>
        </ol>
        <div className="text-center text-2xl text-primary animate-[octop-bounce_1s_infinite]">
          ↓
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ─── Desktop / Android guide (when beforeinstallprompt is not yet available) ──

export function DesktopInstallGuide({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const isEdge = /edg/i.test(navigator.userAgent);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {t("pwa.installDesktopApp", "安装为桌面应用")}
          </DialogTitle>
          <DialogDescription>
            {t(
              "pwa.desktopGuideDesc",
              "浏览器尚未准备好一键安装。请按以下方式操作，或刷新页面后再点 Header 中的安装按钮。",
            )}
          </DialogDescription>
        </DialogHeader>
        <ol className={GUIDE_LIST_CLASS}>
          <li>
            <span className={GUIDE_STEP_CLASS}>1</span>
            <span>
              {t("pwa.desktopStep1Prefix", "查看地址栏右侧的")}{" "}
              <MonitorDown size={14} className={GUIDE_INLINE_ICON_CLASS} />{" "}
              {t("pwa.desktopStep1Suffix", "安装图标并点击")}
            </span>
          </li>
          <li>
            <span className={GUIDE_STEP_CLASS}>2</span>
            <span>
              {t("pwa.desktopStep2", {
                action: isEdge
                  ? t("pwa.menuActionApply", "应用")
                  : t("pwa.menuActionInstall", "安装"),
              })}
            </span>
          </li>
          <li>
            <span className={GUIDE_STEP_CLASS}>3</span>
            <span>
              {t("pwa.desktopStep3", "确认安装后，可从桌面或程序坞一键打开")}
            </span>
          </li>
        </ol>
        <p className="m-0 text-xs leading-[1.6] text-muted-foreground">
          {t(
            "pwa.desktopHint",
            "通过局域网 IP 访问时需使用 HTTPS，否则浏览器不会提供安装选项。",
          )}
        </p>
      </DialogContent>
    </Dialog>
  );
}

interface PwaInstallPromptProps {
  compact?: boolean;
  /**
   * `chatFloat` matches the chat page right-side circular float buttons
   * (browser / expert / files).
   */
  appearance?: "default" | "chatFloat";
}

/**
 * Android/Desktop: reads the deferred prompt captured at module load time
 * (pwa-prompt.ts) via useSyncExternalStore, so it correctly reflects the event
 * even when it fires before React mounts.
 *
 * iOS: shows an install button that opens the step-by-step guide sheet.
 */
export default function PwaInstallPrompt({
  compact,
  appearance = "default",
}: PwaInstallPromptProps) {
  const { t } = useTranslation();
  const installState = useSyncExternalStore(
    subscribePwaPrompt,
    getPwaInstallSnapshot,
  );
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [showDesktopGuide, setShowDesktopGuide] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [ios] = useState(() => isIosDevice());
  const [dismissed, setDismissed] = useState(
    () => !!localStorage.getItem(DISMISSED_KEY),
  );

  if (isStandalone() || isDesktopShell() || installState.installed) return null;

  // Chat right float: always expose the install entry until the app is
  // installed (ignore Header dismiss + beforeinstallprompt lag). Dev has no
  // SW, so the old swReady gate hid the button entirely on localhost Vite.
  // Header compact still requires readiness (or iOS) and honors dismiss.
  const chatFloat = appearance === "chatFloat";
  const browserInstallReady =
    ios || installState.prompt || installState.swReady;
  if (!chatFloat && (dismissed || !browserInstallReady)) return null;

  const handleDismiss = () => {
    localStorage.setItem(DISMISSED_KEY, "1");
    setDismissed(true);
    setShowIosGuide(false);
    setShowDesktopGuide(false);
  };

  const handleAndroidInstall = async () => {
    if (ios) {
      setShowIosGuide(true);
      return;
    }
    if (installing) return;
    setInstalling(true);
    try {
      if (!installState.prompt) {
        await waitForInstallPrompt(4000);
      }
      const outcome = await triggerInstall();
      if (outcome === "accepted") return;
      if (outcome === "dismissed") {
        localStorage.setItem(DISMISSED_KEY, "1");
        setDismissed(true);
        return;
      }
      setShowDesktopGuide(true);
    } finally {
      setInstalling(false);
    }
  };

  const tooltipTitle = ios
    ? t("pwa.addToHomeScreen", "添加到主屏幕")
    : t("pwa.installDesktopApp", "安装为桌面应用");

  const btnClass = chatFloat
    ? "inline-flex size-10 cursor-pointer items-center justify-center rounded-full border border-border bg-background p-0 text-foreground/80 opacity-72 shadow-[0_2px_8px_rgba(0,0,0,0.1)] transition-all duration-150 hover:scale-[1.06] hover:border-[color-mix(in_srgb,var(--primary)_45%,var(--border))] hover:bg-[color-mix(in_srgb,var(--primary)_12%,var(--accent))] hover:text-primary hover:opacity-100 hover:shadow-[0_4px_14px_rgba(0,0,0,0.16)] active:scale-[0.98] disabled:cursor-wait disabled:opacity-55"
    : cn(
        "box-border inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center gap-[5px] rounded-full border border-border bg-transparent px-3 text-[13px] font-medium whitespace-nowrap text-foreground/80 no-underline transition-all duration-150 hover:border-primary hover:bg-muted hover:text-primary disabled:cursor-wait disabled:opacity-55",
        compact && "w-[34px] border-transparent bg-muted p-0",
      );

  const button = (
    <button
      type="button"
      className={btnClass}
      onClick={() => void handleAndroidInstall()}
      disabled={installing}
      aria-label={t("pwa.installApp", "安装应用")}
    >
      <Download
        size={chatFloat ? 20 : compact ? 15 : 16}
        strokeWidth={chatFloat ? 2.1 : 1.8}
        className="block shrink-0"
      />
      {!compact && !chatFloat && (
        <span className="max-[480px]:hidden">{t("pwa.install", "安装")}</span>
      )}
    </button>
  );

  return (
    <>
      <Tooltip title={tooltipTitle} placement={chatFloat ? "left" : "top"}>
        {chatFloat ? (
          <span className="relative inline-flex items-center leading-none">
            {button}
          </span>
        ) : (
          button
        )}
      </Tooltip>

      {ios && showIosGuide && <IosGuide onClose={handleDismiss} />}
      {!ios && showDesktopGuide && (
        <DesktopInstallGuide onClose={() => setShowDesktopGuide(false)} />
      )}
    </>
  );
}

// ─── Auto-prompt for iOS (mounted in MainLayout) ──────────────────────────────

/**
 * On iOS, automatically shows the guide sheet after a short delay on
 * the first visit. Covers Chat mobile where the global Header is hidden.
 */
export function PwaAutoPrompt() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!isIosDevice() || isStandalone() || isDesktopShell()) return;
    if (
      localStorage.getItem(DISMISSED_KEY) ||
      localStorage.getItem(IOS_SHOWN_KEY)
    )
      return;
    const t = setTimeout(() => setShow(true), 4000);
    return () => clearTimeout(t);
  }, []);

  const handleClose = () => {
    localStorage.setItem(IOS_SHOWN_KEY, "1");
    setShow(false);
  };

  if (!show) return null;
  return <IosGuide onClose={handleClose} />;
}
