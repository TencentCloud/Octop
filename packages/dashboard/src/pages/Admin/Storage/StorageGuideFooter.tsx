import { Typography } from "@octop/ui";
import { useTranslation } from "react-i18next";

const SECTION_CLASS = "flex flex-col gap-2 border-t border-border pt-3";
const SECTION_TITLE_CLASS = "text-[13px] font-semibold text-foreground";
const SECTION_DESC_CLASS = "m-0 text-xs leading-[1.55] text-muted-foreground";

interface GuideLink {
  href: string;
  labelKey: string;
}

const GUIDE_LINKS: Record<string, GuideLink[]> = {
  cos: [
    {
      href: "https://console.cloud.tencent.com/cos",
      labelKey: "storage.guide.cosConsole",
    },
    {
      href: "https://console.cloud.tencent.com/cam/capi",
      labelKey: "storage.guide.camKeys",
    },
    {
      href: "https://cloud.tencent.com/document/product/436",
      labelKey: "storage.guide.cosDocs",
    },
  ],
  oss: [
    {
      href: "https://oss.console.aliyun.com",
      labelKey: "storage.guide.ossConsole",
    },
    {
      href: "https://help.aliyun.com/zh/oss/",
      labelKey: "storage.guide.ossDocs",
    },
  ],
  s3: [
    {
      href: "https://s3.console.aws.amazon.com/s3/",
      labelKey: "storage.guide.s3Console",
    },
    {
      href: "https://docs.aws.amazon.com/s3/",
      labelKey: "storage.guide.s3Docs",
    },
  ],
  obs: [
    {
      href: "https://console.huaweicloud.com/obs",
      labelKey: "storage.guide.obsConsole",
    },
    {
      href: "https://support.huaweicloud.com/obs/",
      labelKey: "storage.guide.obsDocs",
    },
  ],
  tos: [
    {
      href: "https://console.volcengine.com/tos",
      labelKey: "storage.guide.tosConsole",
    },
    {
      href: "https://www.volcengine.com/docs/6349",
      labelKey: "storage.guide.tosDocs",
    },
  ],
  custom: [
    {
      href: "https://min.io/docs/minio/linux/index.html",
      labelKey: "storage.guide.minioDocs",
    },
  ],
  postgres: [
    {
      href: "https://console.cloud.tencent.com/postgres",
      labelKey: "storage.guide.pgConsole",
    },
    {
      href: "https://cloud.tencent.com/document/product/409",
      labelKey: "storage.guide.pgDocs",
    },
    {
      href: "https://www.postgresql.org/docs/",
      labelKey: "storage.guide.pgOfficial",
    },
  ],
  filesystem: [
    {
      href: "https://console.cloud.tencent.com/cvm",
      labelKey: "storage.guide.cvmConsole",
    },
  ],
  shell: [
    {
      href: "https://console.cloud.tencent.com/cvm",
      labelKey: "storage.guide.cvmConsole",
    },
  ],
  webdav: [
    {
      href: "https://console.cloud.tencent.com/cos",
      labelKey: "storage.guide.cosConsole",
    },
  ],
};

export function StorageGuideFooter({ kind }: { kind: string }) {
  const { t } = useTranslation();
  const links = GUIDE_LINKS[kind] ?? [];
  const descKey = `storage.guide.${kind}Desc`;
  const tencentKey = `storage.guide.${kind}Tencent`;
  const desc = t(descKey);
  const tencent = t(tencentKey);
  if (desc === descKey && links.length === 0) return null;

  return (
    <div className="mt-5 flex flex-col gap-4 rounded-md border border-border bg-muted p-4">
      <div className="m-0 text-sm font-semibold text-foreground">
        {t("storage.guide.drawerTitle")}
      </div>
      {desc !== descKey ? <p className={SECTION_DESC_CLASS}>{desc}</p> : null}

      {tencent !== tencentKey ? (
        <section className={SECTION_CLASS}>
          <div className={SECTION_TITLE_CLASS}>
            {t("storage.guide.tencentTitle")}
          </div>
          <p className={SECTION_DESC_CLASS}>{tencent}</p>
        </section>
      ) : null}

      {links.length > 0 ? (
        <section className={SECTION_CLASS}>
          <div className={SECTION_TITLE_CLASS}>
            {t("storage.guide.linksTitle")}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {links.map((link) => (
              <Typography.Link
                key={link.href}
                href={link.href}
                target="_blank"
                rel="noreferrer"
                className="text-xs"
              >
                {t(link.labelKey)}
              </Typography.Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
