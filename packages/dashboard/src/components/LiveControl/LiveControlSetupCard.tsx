import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@octop/ui";
import type { LiveControlState } from "./useLiveControl";

/** What still blocks computer use, with the button that fixes it. */
export default function LiveControlSetupCard({
  state: { expert, setup },
  onOpen,
}: {
  state: LiveControlState;
  onOpen: (path: string) => void;
}) {
  const { t } = useTranslation();
  const { need, busy, error, fix, refresh } = setup;
  if (!expert) {
    return (
      <Setup text={t("liveControl.setup.expert")}>
        <Button size="small" type="primary" onClick={() => onOpen("/experts")}>
          {t("liveControl.setup.expertAction")}
        </Button>
      </Setup>
    );
  }
  if (!need) {
    return error ? (
      <Setup text={error}>
        <Button size="small" onClick={() => void refresh()}>
          {t("liveControl.setup.recheck")}
        </Button>
      </Setup>
    ) : null;
  }
  const oneClick =
    need === "runtime" || need === "macPermissions" || need === "connector";
  return (
    <Setup text={t(`liveControl.setup.${need}`)} error={error}>
      {oneClick ? (
        <Button
          size="small"
          type="primary"
          loading={busy}
          onClick={() => void fix()}
        >
          {t(`liveControl.setup.${need}Action`)}
        </Button>
      ) : null}
      {need === "desktop" ? (
        <Button
          size="small"
          type="primary"
          onClick={() => onOpen("/remote-desktop/desktop")}
        >
          {t("computerUse.openRemoteDesktop")}
        </Button>
      ) : null}
      {need !== "connector" ? (
        <Button size="small" type="text" onClick={() => void refresh()}>
          {t("liveControl.setup.recheck")}
        </Button>
      ) : null}
    </Setup>
  );
}

function Setup({
  text,
  error,
  children,
}: {
  text: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-2.5 mt-2 flex flex-col gap-2 rounded-xl bg-muted px-3 py-2.5">
      <p className="m-0 text-[13px] leading-normal">{text}</p>
      {error ? (
        <p className="m-0 text-xs wrap-break-word text-destructive">{error}</p>
      ) : null}
      <div className="flex items-center gap-1.5">{children}</div>
    </div>
  );
}
