import "../../../../packages/dashboard/src/styles/loadingLights.css";
import logoDarkUrl from "./assets/logo_horizontal_dark.png";
import logoWhiteUrl from "./assets/logo_horizontal_white.png";
import { LinuxWindowControls } from "./linux-window-controls";
import { mount } from "./mount";

const startupLogo = new URLSearchParams(window.location.search).get("logo");

const rootStyle = document.documentElement.style;
rootStyle.setProperty(
  "--octop-light-group-offset",
  `${(Math.random() * 16 - 8).toFixed(1)}%`,
);
for (let light = 1; light <= 5; light++) {
  rootStyle.setProperty(
    `--octop-light-offset-${light}`,
    `${(Math.random() * 12 - 6).toFixed(1)}%`,
  );
}

/**
 * Splash of the Early Window (§4). It owns no state: the main process loads the
 * Dashboard into this same window once ``/api/health`` is green, or replaces this
 * page with the failure Result.
 *
 * The sidecar can take ten seconds or more on a cold start, so the page has to
 * read as "working", not as "stuck on a blank screen": the horizontal lockup
 * above the shared arc and one line saying what is being waited on, plus the
 * build number at the bottom for support.
 *
 * 顶部 58px 的拖动热区由 globals.css 提供，正文区域不参与窗口拖动。
 */
function Splash() {
  const version = new URLSearchParams(window.location.search).get("version");

  return (
    <main
      className="relative flex h-full flex-col items-center justify-center px-6 pt-8 pb-14 select-none"
      role="status"
      aria-live="polite"
    >
      <div className="octop-loading-lights" aria-hidden="true">
        <span className="octop-loading-light" />
        <span className="octop-loading-light" />
        <span className="octop-loading-light" />
        <span className="octop-loading-light" />
        <span className="octop-loading-light" />
      </div>
      <LinuxWindowControls />
      <div className="shell-animate-splash-in relative flex flex-col items-center">
        <img
          className="block h-[72px] w-auto max-w-[min(260px,75vw)] object-contain dark:hidden"
          src={startupLogo || logoDarkUrl}
          alt="Octop"
          height={72}
        />
        <img
          className="hidden h-[72px] w-auto max-w-[min(260px,75vw)] object-contain dark:block"
          src={startupLogo || logoWhiteUrl}
          alt="Octop"
          height={72}
        />
        <p className="mt-6 mb-0 flex items-center gap-3 text-base leading-none font-medium tracking-[0.01em] text-(--text-secondary)">
          <span className="relative block size-[22px] flex-none" aria-hidden="true">
            <span className="absolute inset-0 box-border rounded-full border-2 border-[color-mix(in_srgb,var(--brand)_14%,transparent)]" />
            <span className="shell-spinner-ring absolute inset-0 rounded-full" />
          </span>
          正在启动服务…
        </p>
      </div>
      {version ? (
        <p className="absolute inset-x-0 bottom-[18px] m-0 text-center text-[11.5px] tracking-[0.02em] text-(--text-tertiary) tabular-nums">
          {version}
        </p>
      ) : null}
    </main>
  );
}

mount(<Splash />);
