/**
 * Theme-aware toast API. The store lives in `@/ui` so call sites outside React
 * (utils, event handlers) can fire notifications without a hook.
 */
export { message } from "@octop/ui";
