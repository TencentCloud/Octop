import { getApiUrl } from "../config";

export interface Branding {
  revision: string;
  show_version: boolean;
  light: boolean;
  dark: boolean;
}

export type LogoSlot = "mark" | "light" | "dark";

// Available before login and before the wizard has a database. Do not attach
// credentials or trigger redirects on a failed branding probe.
export async function fetchBranding(): Promise<Branding> {
  const response = await fetch(getApiUrl("/branding"), {
    signal: AbortSignal.timeout(2500),
    credentials: "omit",
  });
  if (!response.ok) throw new Error("Branding unavailable");
  return response.json();
}

export function brandImage(view: Branding, name: LogoSlot | "apple"): string {
  const slot =
    (name === "light" || name === "dark") && !view[name] ? "mark" : name;
  return getApiUrl(`/branding/image?slot=${slot}&v=${view.revision}`);
}
