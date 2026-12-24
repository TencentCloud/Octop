export interface CaldavProvider {
  id: string;
  /** Empty when the server is self-hosted or unknown; the user types it. */
  url: string;
}

export const CALDAV_PROVIDERS: CaldavProvider[] = [
  {
    id: "icloud",
    url: "https://caldav.icloud.com",
  },
  { id: "feishu", url: "https://caldav.feishu.cn" },
  { id: "dingtalk", url: "https://calendar.dingtalk.com" },
  // The WeCom server root answers 403 to discovery; the well-known path asks for a login.
  { id: "wecom", url: "https://caldav.wecom.work/.well-known/caldav" },
  { id: "qq", url: "https://dav.qq.com" },
  {
    id: "fastmail",
    url: "https://caldav.fastmail.com",
  },
  {
    id: "yahoo",
    url: "https://caldav.calendar.yahoo.com",
  },
  { id: "nextcloud", url: "" },
  { id: "custom", url: "" },
];

export function caldavProviderById(id: string): CaldavProvider {
  return (
    CALDAV_PROVIDERS.find((item) => item.id === id) ??
    CALDAV_PROVIDERS[CALDAV_PROVIDERS.length - 1]
  );
}

export function caldavProviderIdForUrl(url: string): string {
  const bare = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/+$/, "");
  const text = bare(url);
  const match = CALDAV_PROVIDERS.find(
    (item) => item.url && bare(item.url) === text,
  );
  if (match) return match.id;
  return text.includes("/remote.php/dav") ? "nextcloud" : "custom";
}
