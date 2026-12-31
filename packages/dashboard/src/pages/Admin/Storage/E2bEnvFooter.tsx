import { Typography } from "@octop/ui";
import { useTranslation } from "react-i18next";

const SECTION_CLASS = "flex flex-col gap-2 border-t border-border pt-3";
const SECTION_TITLE_CLASS = "text-[13px] font-semibold text-foreground";
const SECTION_DESC_CLASS = "m-0 text-xs leading-[1.55] text-muted-foreground";
const LINK_CLASS = "text-xs";

export function E2bEnvFooter() {
  const { t } = useTranslation();
  return (
    <div className="mt-5 flex flex-col gap-4 rounded-md border border-border bg-muted p-4">
      <div className="m-0 text-sm font-semibold text-foreground">
        {t("storage.e2bEnv.drawerTitle")}
      </div>
      <p className={SECTION_DESC_CLASS}>{t("storage.e2bEnv.intro")}</p>

      <section className={SECTION_CLASS}>
        <div className={SECTION_TITLE_CLASS}>
          {t("storage.e2bEnv.sectionCloud")}
        </div>
        <p className={SECTION_DESC_CLASS}>{t("storage.e2bEnv.cloudDesc")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Typography.Link
            href="https://console.e2b.dev"
            target="_blank"
            rel="noreferrer"
            className={LINK_CLASS}
          >
            {t("storage.e2bEnv.console")}
          </Typography.Link>
          <Typography.Link
            href="https://docs.e2b.dev/api-key"
            target="_blank"
            rel="noreferrer"
            className={LINK_CLASS}
          >
            {t("storage.e2bEnv.apiKeyDocs")}
          </Typography.Link>
          <Typography.Link
            href="https://docs.e2b.dev/quickstart"
            target="_blank"
            rel="noreferrer"
            className={LINK_CLASS}
          >
            {t("storage.e2bEnv.quickstart")}
          </Typography.Link>
        </div>
      </section>

      <section className={SECTION_CLASS}>
        <div className={SECTION_TITLE_CLASS}>
          {t("storage.e2bEnv.sectionCompat")}
        </div>
        <p className={SECTION_DESC_CLASS}>{t("storage.e2bEnv.compatDesc")}</p>
        <Typography.Link
          href="https://docs.e2b.dev"
          target="_blank"
          rel="noreferrer"
          className={LINK_CLASS}
        >
          {t("storage.e2bEnv.docs")}
        </Typography.Link>
      </section>
    </div>
  );
}
