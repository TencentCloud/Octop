/**
 * Sandbox for iframe plugin apps.
 *
 * No `allow-same-origin`: the frame keeps an opaque origin, so plugin code
 * cannot read the dashboard's storage or call `/api` with its session. It
 * reaches the backend only through the host's postMessage proxy.
 *
 * `allow-popups-to-escape-sandbox`: a window the plugin opens is an ordinary
 * browser tab. Without it the popup inherits the opaque origin, and third-party
 * sign-in pages (Google, Tailscale) fail to load their scripts.
 */
export const PLUGIN_IFRAME_SANDBOX =
  "allow-scripts allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox";
