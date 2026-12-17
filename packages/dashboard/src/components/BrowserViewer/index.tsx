import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button, Input, Tooltip } from "@/ui";
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  RotateCcw,
  Star,
  AlertTriangle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";

import type {
  BrowserStreamState,
  BrowserTab as StreamTab,
} from "../../hooks/useBrowserStream";
import { useBrowserCanvasInteraction } from "../../hooks/useBrowserCanvasInteraction";
import { useBrowserKeyboard } from "../../hooks/useBrowserKeyboard";
import { paintBase64JpegToCanvas } from "../../utils/browserCanvas";
import { normalizeUrl } from "../../utils/normalizeUrl";
import { ChromeTabBar } from "../ChromeTabBar";
import StreamConnectingIndicator from "../StreamConnectingIndicator";

/** Imperative handle so the parent can paint incoming frames onto the canvas. */
export interface BrowserViewerHandle {
  paintFrame: (base64Data: string) => void;
}

interface BrowserViewerProps {
  // --- stream state & actions (from useBrowserStream) ---
  status: BrowserStreamState;
  tabs: StreamTab[];
  switchTab: (tabId: number | string) => void;
  closeTab: (tabId: number | string) => void;
  newTab: () => void;
  sendEvent: (event: Record<string, unknown>) => boolean;

  // --- address bar (controlled by parent) ---
  navUrl: string;
  onNavUrlChange: (value: string) => void;
  onNavigate: (url: string) => void;

  /** Whether the canvas forwards pointer and keyboard input. */
  interactive: boolean;

  /** Bookmark toggle for the current URL (address-bar star button). */
  bookmarked?: boolean;
  onToggleBookmark?: (url: string, title: string) => void;

  /** Extra actions rendered after the Go button (e.g. AI / skill buttons). */
  addressBarExtra?: ReactNode;

  /** Optional overlay rendered on top of the canvas (e.g. edge controls). */
  overlay?: ReactNode;

  /** Called whenever a frame is painted (parent tracks readiness). */
  onFrameReadyChange?: (ready: boolean) => void;

  /** Reconnect handler shown in the error / connecting placeholder. */
  onReconnect?: () => void;

  /** Page-specific hint shown under the connecting placeholder. */
  connectingHint?: ReactNode;
}

function activeTabTitle(tabs: StreamTab[]): string {
  const active = tabs.find((t) => t.active);
  return active?.title ?? "";
}

/**
 * Shared browser view: canvas screencast preview, address bar (with bookmark
 * button) and tab management. Used by both the standalone /remote-browser page
 * and the chat BrowserWorkspace popup so their previews stay identical.
 *
 * Personalized features (install flow, AI panel, handoff, panel mode) live in
 * the callers.
 */
export const BrowserViewer = forwardRef<
  BrowserViewerHandle,
  BrowserViewerProps
>(function BrowserViewer(
  {
    status,
    tabs,
    switchTab,
    closeTab,
    newTab,
    sendEvent,
    navUrl,
    onNavUrlChange,
    onNavigate,
    interactive,
    bookmarked = false,
    onToggleBookmark,
    addressBarExtra,
    overlay,
    onFrameReadyChange,
    onReconnect,
    connectingHint,
  },
  ref,
) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [frameReady, setFrameReady] = useState(false);
  const { focusInput, ...keyboard } = useBrowserKeyboard(
    interactive,
    sendEvent,
  );

  const paintFrame = useCallback((base64Data: string) => {
    paintBase64JpegToCanvas(canvasRef.current, base64Data);
    setFrameReady(true);
  }, []);

  useImperativeHandle(ref, () => ({ paintFrame }), [paintFrame]);

  // Notify the parent whenever a frame is painted (parent tracks readiness).
  useEffect(() => {
    onFrameReadyChange?.(frameReady);
  }, [frameReady, onFrameReadyChange]);

  const forwardCanvasEvent = useCallback(
    (event: Record<string, unknown>) => {
      if (
        event.type === "click" ||
        event.type === "dblclick" ||
        event.type === "mousedown"
      ) {
        focusInput();
      }
      sendEvent(event);
    },
    [sendEvent, focusInput],
  );

  const {
    handleWheel,
    onPointerDown: handlePanPointerDown,
    onPointerMove: handlePointerMove,
    onPointerLeave: handlePointerLeave,
    onDoubleClick: handlePanDoubleClick,
    onContextMenu: handleContextMenu,
    isDragging,
    pointerStyle,
  } = useBrowserCanvasInteraction({
    enabled: interactive,
    canvasRef,
    onEvent: forwardCanvasEvent,
  });

  const isStreaming = status === "streaming" || status === "browser_started";
  const isConnecting = status === "connecting" || status === "browser_started";
  const isError = status === "error";

  const navUrlNormalized = normalizeUrl(navUrl);

  const handleGo = useCallback(() => {
    const target = normalizeUrl(navUrl);
    if (!target) return;
    onNavigate(target);
  }, [navUrl, onNavigate]);

  const handleNavInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleGo();
      }
    },
    [handleGo],
  );

  const activeKey =
    tabs.find((tab) => tab.active)?.id != null
      ? String(tabs.find((tab) => tab.active)!.id)
      : tabs[0]
        ? String(tabs[0].id)
        : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border/60 bg-background">
      <ChromeTabBar
        tabs={tabs.map((tab) => ({
          key: String(tab.id),
          label: tab.title || tab.url || tab.id,
          leading: <Globe size={11} style={{ flexShrink: 0 }} />,
          tooltip: tab.url,
          closable: tabs.length > 1,
        }))}
        activeKey={activeKey}
        onChange={(key) => {
          const match = tabs.find((tab) => String(tab.id) === key);
          if (match) switchTab(match.id);
        }}
        onClose={(key) => {
          const match = tabs.find((tab) => String(tab.id) === key);
          if (match) closeTab(match.id);
        }}
        onNewTab={() => newTab()}
        newTabTitle={t("browserViewer.newTab")}
      />

      {/* Address bar */}
      <div className="flex items-center gap-1 border-b border-border/60 bg-muted/60 px-2 py-1.5">
        <Tooltip title={t("browserViewer.goBack")}>
          <Button
            size="small"
            icon={<ArrowLeft size={14} />}
            onClick={() => sendEvent({ type: "goback" })}
          />
        </Tooltip>
        <Tooltip title={t("browserViewer.goForward")}>
          <Button
            size="small"
            icon={<ArrowRight size={14} />}
            onClick={() => sendEvent({ type: "goforward" })}
          />
        </Tooltip>
        <Tooltip title={t("browserViewer.reload")}>
          <Button
            size="small"
            icon={<RotateCcw size={14} />}
            onClick={() => sendEvent({ type: "reload" })}
          />
        </Tooltip>
        <Input
          size="small"
          className="min-w-0 flex-1"
          value={navUrl}
          placeholder={t("browserViewer.urlPlaceholder")}
          onChange={(e) => onNavUrlChange(e.target.value)}
          onKeyDown={handleNavInputKeyDown}
          prefix={<Globe size={13} />}
          suffix={
            onToggleBookmark && (
              <Tooltip
                title={
                  bookmarked
                    ? t("browserViewer.bookmarkRemove")
                    : t("browserViewer.bookmarkAdd")
                }
              >
                <button
                  type="button"
                  className={cn(
                    "flex cursor-pointer items-center border-0 bg-transparent p-0 transition-opacity disabled:cursor-not-allowed disabled:opacity-30",
                    bookmarked
                      ? "text-warning opacity-100"
                      : "text-muted-foreground opacity-70 hover:enabled:text-foreground hover:enabled:opacity-100",
                  )}
                  disabled={!navUrlNormalized}
                  aria-label={
                    bookmarked
                      ? t("browserViewer.bookmarkRemove")
                      : t("browserViewer.bookmarkAdd")
                  }
                  onClick={() => onToggleBookmark(navUrl, activeTabTitle(tabs))}
                >
                  <Star size={14} fill={bookmarked ? "currentColor" : "none"} />
                </button>
              </Tooltip>
            )
          }
        />
        <Button
          size="small"
          type="primary"
          onClick={handleGo}
          disabled={!navUrlNormalized}
        >
          {t("browserViewer.go")}
        </Button>
        {addressBarExtra}
      </div>

      {/* Viewport (canvas screencast) */}
      <div
        className={cn(
          "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#1f1f1f]",
          interactive && "cursor-grab",
        )}
      >
        {isError ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-white/65">
            <AlertTriangle
              size={24}
              style={{ marginBottom: 8, color: "#faad14" }}
            />
            <div style={{ marginBottom: 12 }}>
              {t("browserViewer.connectFailed")}
            </div>
            {onReconnect && (
              <Button type="primary" size="small" onClick={onReconnect}>
                {t("browserViewer.reconnect")}
              </Button>
            )}
          </div>
        ) : isConnecting && !frameReady ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-white/65">
            <StreamConnectingIndicator
              label={
                isStreaming
                  ? t("browserViewer.streaming")
                  : t("browserViewer.connecting")
              }
              hint={connectingHint}
            />
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            tabIndex={0}
            className={cn(
              "block h-auto max-h-full w-auto max-w-full bg-[#1f1f1f] object-contain",
              interactive && "cursor-grab",
              !frameReady && "invisible",
            )}
            style={{
              cursor: isDragging ? "grabbing" : "default",
              ...pointerStyle,
            }}
            onPointerDown={handlePanPointerDown}
            onPointerMove={handlePointerMove}
            onPointerLeave={handlePointerLeave}
            onDoubleClick={handlePanDoubleClick}
            onContextMenu={handleContextMenu}
            onWheel={handleWheel}
            onFocus={focusInput}
          />
        )}
        <textarea
          ref={keyboard.inputRef}
          className="pointer-events-none absolute top-2 left-2 size-px border-0 p-0 opacity-0"
          aria-label={t("browserViewer.keyboardInput")}
          tabIndex={-1}
          readOnly={!interactive}
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          onInput={keyboard.onInput}
          onKeyDown={keyboard.onKeyDown}
          onCompositionStart={keyboard.onCompositionStart}
          onCompositionEnd={keyboard.onCompositionEnd}
        />
        {overlay}
        {interactive && isStreaming && (
          <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-xl bg-black/55 px-2.5 py-1 text-xs whitespace-nowrap text-white">
            {t("browserViewer.interactiveHint")}
          </div>
        )}
      </div>
    </div>
  );
});

export default BrowserViewer;
