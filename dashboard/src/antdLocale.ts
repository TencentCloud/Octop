import type { Locale } from "antd/es/locale";
import dayjs from "dayjs";

let zhLocale: Locale | undefined;
let enLocale: Locale | undefined;

/** Locale already loaded for this language, if boot or a previous switch fetched it. */
export function cachedAntdLocale(isZh: boolean): Locale | undefined {
  return isZh ? zhLocale : enLocale;
}

/**
 * Load one Ant Design locale (and the matching dayjs pack).
 * The unused language stays out of the entry chunk.
 */
export async function loadAntdLocale(isZh: boolean): Promise<Locale> {
  const cached = cachedAntdLocale(isZh);
  if (cached) return cached;
  if (isZh) {
    const [mod] = await Promise.all([
      import("antd/locale/zh_CN"),
      import("dayjs/locale/zh-cn"),
    ]);
    zhLocale = mod.default;
    return zhLocale;
  }
  const mod = await import("antd/locale/en_US");
  enLocale = mod.default;
  return enLocale;
}

/** Call only after ``loadAntdLocale`` for the same language. */
export function applyDayjsLocale(isZh: boolean): void {
  dayjs.locale(isZh ? "zh-cn" : "en");
}
