import { afterEach, describe, expect, it, vi } from "vitest";
import { isSsoPopup, openSsoPopup, SSO_POPUP_NAME } from "./ssoPopup";

const originalName = window.name;
const originalOpener = window.opener;
const originalOpen = window.open;

function setOpener(value: unknown) {
  Object.defineProperty(window, "opener", {
    configurable: true,
    writable: true,
    value,
  });
}

afterEach(() => {
  window.name = originalName;
  setOpener(originalOpener);
  window.open = originalOpen;
  vi.restoreAllMocks();
});

describe("isSsoPopup", () => {
  it("does not treat a normal tab opened from another page as a popup", () => {
    window.name = "";
    setOpener({ closed: false });

    expect(isSsoPopup()).toBe(false);
  });

  it("recognises a popup created by openSsoPopup", () => {
    window.name = SSO_POPUP_NAME;
    setOpener({ closed: false });

    expect(isSsoPopup()).toBe(true);
  });

  it("ignores a popup whose opener has been closed", () => {
    window.name = SSO_POPUP_NAME;
    setOpener({ closed: true });

    expect(isSsoPopup()).toBe(false);
  });
});

describe("openSsoPopup", () => {
  it("names the popup so the callback can identify it later", () => {
    const popup = {} as Window;
    window.open = vi.fn(() => popup);

    expect(openSsoPopup()).toBe(popup);
    expect(window.open).toHaveBeenCalledWith(
      "about:blank",
      SSO_POPUP_NAME,
      "popup=yes,width=520,height=720,noopener=no",
    );
  });
});
