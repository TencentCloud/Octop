/**
 * Shared Tailwind layout primitives for desktop pinned-header / inner-scroll
 * tabbed panels (AdvancedSettings, Security, Admin/Users, etc.).
 *
 * Desktop: outer shell fills PageShell.Tabbed(pinBody) without scrolling;
 * inner body owns vertical scroll with stable scrollbar gutter.
 * Mobile (<=767px): collapses back to normal document flow.
 */
export const PANEL_SHELL_CLASS =
  "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden max-md:block max-md:flex-none max-md:overflow-visible";

export const PANEL_BODY_CLASS =
  "min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto pr-3 pb-4 [scrollbar-gutter:stable] max-md:flex-none max-md:overflow-visible max-md:pr-0 max-md:pb-0 max-md:[scrollbar-gutter:auto]";
