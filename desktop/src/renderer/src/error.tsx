import { useEffect, useMemo, useState } from "react";
import markUrl from "./assets/octop-mark.svg";
import { decodeShellError } from "../../shared/shell-error";
import { Button } from "./components/ui/button";
import { LinuxWindowControls } from "./linux-window-controls";
import { mount } from "./mount";

const startupLogo = new URLSearchParams(window.location.search).get("logo");

const PAYLOAD_PARAM = "payload";
const COPY_FEEDBACK_MS = 2200;

type CopyState = "idle" | "copied" | "failed";

/**
 * The failure Result shown inside the Early Window when boot cannot continue
 * (runtime version guard, checksum mismatch, sidecar never becoming healthy).
 * It never renders a stack trace as the headline: `message` is the sentence the
 * user gets, `detail` is the technical tail, hidden behind a disclosure.
 *
 * The page leads with the product mark rather than a generic ✕: the user did not
 * hit a website error, the app they just launched could not come up, and the
 * first thing worth offering is another attempt.
 */
function FailureMark() {
  return (
    <div className="relative mx-auto mb-5 inline-block h-[52px]" aria-hidden="true">
      <img className="block h-[52px] w-auto" src={startupLogo || markUrl} alt="" width={352} height={255} />
      <span className="box-content absolute -right-[5px] -bottom-[5px] flex size-[19px] items-center justify-center rounded-full border-2 border-(--page) bg-(--brand) text-white [&_svg]:block">
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <rect x="5.15" y="1" width="1.7" height="6.2" rx="0.85" fill="currentColor" />
          <circle cx="6" cy="9.95" r="1.05" fill="currentColor" />
        </svg>
      </span>
    </div>
  );
}

/** Clipboard writes can be refused (no user gesture yet, sandboxed page). */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fall through to the legacy path below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

function ErrorPage() {
  const payload = useMemo(
    () => decodeShellError(new URLSearchParams(window.location.search).get(PAYLOAD_PARAM)),
    [],
  );
  const [copyState, setCopyState] = useState<CopyState>("idle");
  /** Absent when the page is opened outside the shell (no preload bridge). */
  const canRetry = typeof window.octopShell?.restart === "function";

  useEffect(() => {
    if (copyState === "idle") return;
    const timer = window.setTimeout(() => setCopyState("idle"), COPY_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  // Linux draws its own caption buttons. Esc still closes this page.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") window.close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const title = payload.title ?? "Octop 无法启动";
  const { message, detail, version } = payload;

  const copyLabel =
    copyState === "copied" ? "已复制" : copyState === "failed" ? "复制失败" : "复制错误信息";

  const handleCopy = () => {
    const text = [title, message, detail, version ? `Octop Desktop v${version}` : ""]
      .filter(Boolean)
      .join("\n\n");
    void writeClipboard(text).then((ok) => setCopyState(ok ? "copied" : "failed"));
  };

  const handleRetry = () => window.octopShell?.restart();

  return (
    <main className="shell-error-bg flex h-full flex-col overflow-y-auto px-6 pt-10 pb-14">
      <LinuxWindowControls />
      <div className="shell-animate-result-in m-auto w-full max-w-[520px] text-center" role="alert">
        <FailureMark />
        <h1 className="m-0 text-[23px] leading-[1.4] font-semibold tracking-[-0.01em] text-(--text) text-balance">
          {title}
        </h1>
        <p className="mt-3 mb-0 wrap-anywhere text-sm leading-[1.7] text-(--text-secondary) text-pretty">
          {message}
        </p>

        <div className="mt-[26px] flex flex-wrap justify-center gap-2.5">
          {canRetry ? (
            <Button variant="default" onClick={handleRetry} autoFocus>
              重试启动
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => window.close()} autoFocus={!canRetry}>
            退出应用
          </Button>
        </div>

        <div className="mt-[26px] flex flex-col items-center gap-2.5">
          {detail ? (
            <details className="group w-full max-w-[460px]">
              <summary className="shell-summary inline-flex cursor-pointer list-none items-center gap-[5px] rounded-[6px] px-2 py-1 text-xs font-medium text-(--text-tertiary) select-none hover:bg-(--surface-sunken) hover:text-(--text-secondary) focus-visible:outline-2 focus-visible:outline-(--brand) focus-visible:outline-offset-1">
                <svg
                  viewBox="0 0 12 12"
                  width={12}
                  height={12}
                  className="flex-none transition-transform duration-120 ease-out group-open:rotate-90"
                  aria-hidden="true"
                >
                  <path
                    d="M4.5 2.5 8 6l-3.5 3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.6}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                技术详情
              </summary>
              <pre className="mt-2.5 mb-0 max-h-[180px] overflow-auto rounded-[10px] border border-(--border) bg-(--surface-sunken) px-3.5 py-3 text-left font-mono text-xs leading-[1.65] whitespace-pre-wrap wrap-anywhere text-(--text-secondary)">
                {detail}
              </pre>
            </details>
          ) : null}
          <Button variant="ghost" onClick={handleCopy} aria-live="polite">
            {copyLabel}
          </Button>
        </div>
      </div>

      {version ? (
        <p className="mx-auto my-0 pt-6 text-[11.5px] tracking-[0.02em] text-(--text-tertiary) select-none tabular-nums">
          Octop 桌面端 v{version}
        </p>
      ) : null}
    </main>
  );
}

mount(<ErrorPage />);
