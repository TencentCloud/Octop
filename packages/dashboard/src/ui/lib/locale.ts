import i18n from "i18next";

export function isZhLocale(): boolean {
  const lng =
    i18n.resolvedLanguage ||
    i18n.language ||
    (typeof document !== "undefined" ? document.documentElement.lang : "");
  return lng.toLowerCase().startsWith("zh");
}

export function uiText(zh: string, en: string): string {
  return isZhLocale() ? zh : en;
}
