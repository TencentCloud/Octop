import { useSyncExternalStore } from "react";
import {
  brandImage,
  fetchBranding,
  type Branding,
} from "../api/modules/branding";
import { getApiUrl } from "../api/config";
import { publicUrl } from "../utils/publicUrl";

export const defaultBranding: Branding = {
  revision: "",
  show_version: true,
  light: false,
  dark: false,
};

let current = defaultBranding;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useBranding() {
  return useSyncExternalStore(subscribe, () => current);
}

export function brandMark(view = current) {
  return view.revision ? brandImage(view, "mark") : undefined;
}

export function wordmark(view: Branding, dark: boolean) {
  return view.revision
    ? brandImage(view, dark ? "dark" : "light")
    : publicUrl(
        dark ? "logo_horizontal_white.png" : "logo_horizontal_dark.png",
      );
}

export function applyBranding(view: Branding) {
  current = view;
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const apple = document.querySelector<HTMLLinkElement>(
    'link[rel="apple-touch-icon"]',
  );
  const manifest = document.querySelector<HTMLLinkElement>(
    'link[rel="manifest"]',
  );
  if (icon) {
    icon.type = view.revision ? "image/png" : "image/svg+xml";
    icon.href = brandMark() ?? publicUrl("favico.svg");
  }
  if (apple)
    apple.href = view.revision
      ? brandImage(view, "apple")
      : publicUrl("apple-touch-icon.png");
  if (manifest)
    manifest.href = view.revision
      ? getApiUrl(`/branding/manifest.webmanifest?v=${view.revision}`)
      : publicUrl("manifest.json");
  try {
    localStorage.setItem(
      "octop:branding:" + publicUrl(""),
      JSON.stringify(view),
    );
  } catch {
    /* Private browsing. */
  }
  listeners.forEach((listener) => listener());
}

export async function initBranding() {
  try {
    applyBranding(await fetchBranding());
  } catch {
    try {
      const raw = localStorage.getItem("octop:branding:" + publicUrl(""));
      const cached = raw && JSON.parse(raw);
      if (cached && /^(?:[a-f0-9]{20})?$/.test(cached.revision))
        applyBranding(cached);
    } catch {
      /* The built-in artwork is always available. */
    }
  }
}
