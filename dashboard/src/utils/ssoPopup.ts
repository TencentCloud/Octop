export const SSO_MESSAGE_TYPE = "octop-sso";
/** Window name used by openSsoPopup; also marks which tabs are real SSO popups. */
export const SSO_POPUP_NAME = "octop-sso";

export type SsoPopupMessage = {
  type: typeof SSO_MESSAGE_TYPE;
  ok: boolean;
  redirect?: string;
  bind?: boolean;
  error?: string;
  /** Present on successful login popups so the opener can store session-only tokens. */
  access_token?: string;
  remember?: boolean;
};

export function isSsoPopup(): boolean {
  try {
    // A normal tab opened from another page also has window.opener, but only
    // popups created by openSsoPopup() carry SSO_POPUP_NAME. Checking both
    // keeps OIDC's same-tab login from closing itself after callback.
    return (
      window.name === SSO_POPUP_NAME &&
      Boolean(window.opener && !window.opener.closed)
    );
  } catch {
    return false;
  }
}

export function notifySsoOpener(
  payload: Omit<SsoPopupMessage, "type">,
): boolean {
  if (!isSsoPopup()) return false;
  const message: SsoPopupMessage = { type: SSO_MESSAGE_TYPE, ...payload };
  window.opener.postMessage(message, window.location.origin);
  window.close();
  return true;
}

export function openSsoPopup(): Window | null {
  return window.open(
    "about:blank",
    SSO_POPUP_NAME,
    "popup=yes,width=520,height=720,noopener=no",
  );
}

export function isSsoPopupMessage(
  event: MessageEvent,
  expectedOrigin: string,
): event is MessageEvent<SsoPopupMessage> {
  return (
    event.origin === expectedOrigin &&
    typeof event.data === "object" &&
    event.data !== null &&
    event.data.type === SSO_MESSAGE_TYPE
  );
}
