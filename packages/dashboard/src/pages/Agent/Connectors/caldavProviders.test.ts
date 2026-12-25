import { describe, expect, it } from "vitest";

import en from "../../../locales/en.json";
import zh from "../../../locales/zh.json";
import { CALDAV_PROVIDERS, caldavProviderIdForUrl } from "./caldavProviders";

describe("CalDAV provider presets", () => {
  it("recognizes a saved address", () => {
    for (const item of CALDAV_PROVIDERS.filter((provider) => provider.url)) {
      expect(caldavProviderIdForUrl(item.url)).toBe(item.id);
    }
    expect(caldavProviderIdForUrl("caldav.icloud.com/")).toBe("icloud");
    expect(
      caldavProviderIdForUrl("https://cloud.example.com/remote.php/dav"),
    ).toBe("nextcloud");
    expect(caldavProviderIdForUrl("https://dav.example.com")).toBe("custom");
  });

  it("has a name and a hint for every preset in both languages", () => {
    const ids = CALDAV_PROVIDERS.map((item) => item.id).sort();
    for (const locale of [en, zh]) {
      expect(Object.keys(locale.connectors.caldavProviders).sort()).toEqual(
        ids,
      );
      expect(Object.keys(locale.connectors.caldavProviderHints).sort()).toEqual(
        ids,
      );
      const named = ids.filter((id) => id !== "custom");
      expect(Object.keys(locale.connectors.caldavProviderNames).sort()).toEqual(
        named,
      );
      expect(
        Object.keys(locale.connectors.caldavProviderDescriptions).sort(),
      ).toEqual(named);
      const guides = locale.connectors.caldavProviderGuides;
      expect(Object.keys(guides).sort()).toEqual(named);
      for (const url of Object.values(guides)) {
        expect(url).toMatch(/^https:\/\//);
      }
    }
  });
});
