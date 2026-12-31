import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { bridgeApi, type BridgeConnection } from "@/api/modules/bridge";
import { apiErrorMessage } from "@/utils/apiError";
import { message } from "@/utils/message";

export function useDeviceInvite(rows: BridgeConnection[]) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [invitation, setInvitation] = useState<{
    connectionId: string;
    code: string;
    expires: number;
  } | null>(null);
  const invitationRef = useRef(invitation);
  const seqRef = useRef(0);

  const report = (err: unknown) =>
    message.error(apiErrorMessage(err, t("devices.failed"), t));

  const cancelInvite = (connectionId: string, quiet = false) => {
    void bridgeApi
      .cancelInvite(connectionId)
      .catch(quiet ? () => undefined : report);
  };

  const invite = async () => {
    const seq = ++seqRef.current;
    setBusy(true);
    try {
      const { connection_id, code, expires_in } =
        await bridgeApi.inviteDevice();
      if (seq !== seqRef.current) {
        cancelInvite(connection_id, true);
        return;
      }
      const next = {
        connectionId: connection_id,
        code,
        expires: Date.now() + expires_in * 1000,
      };
      invitationRef.current = next;
      setInvitation(next);
    } catch (err) {
      if (seq === seqRef.current) report(err);
    }
    if (seq === seqRef.current) setBusy(false);
  };

  useEffect(() => {
    return () => {
      seqRef.current += 1;
      const current = invitationRef.current;
      invitationRef.current = null;
      if (current)
        void bridgeApi
          .cancelInvite(current.connectionId)
          .catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!invitation) return;
    const paired = rows.find(
      (row) =>
        row.connection_id === invitation.connectionId &&
        row.device_role === "hub" &&
        row.status === "connected",
    );
    if (paired) {
      invitationRef.current = null;
      setInvitation(null);
      message.success(t("devices.connected", { name: paired.display_name }));
      return;
    }
    if (!invitation.code) return;
    const timer = setTimeout(
      () => {
        const current = invitationRef.current;
        if (!current || current.connectionId !== invitation.connectionId)
          return;
        const expired = { ...current, code: "" };
        invitationRef.current = expired;
        setInvitation(expired);
      },
      Math.max(0, invitation.expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [invitation, rows, t]);

  const close = () => {
    if (busy) return;
    const current = invitationRef.current;
    seqRef.current += 1;
    invitationRef.current = null;
    setInvitation(null);
    if (current) cancelInvite(current.connectionId);
  };
  const sheet = invitation && (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent side="right" style={{ width: 460, maxWidth: "100vw" }}>
        <SheetHeader>
          <SheetTitle>{t("devices.invite")}</SheetTitle>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 text-sm">
          <p>{t("devices.instructions")}</p>
          <p className="text-muted-foreground">{t("devices.codeHint")}</p>
          {invitation.code ? (
            <>
              <div className="rounded-xl bg-muted p-4 text-center font-mono break-all select-all">
                {invitation.code}
              </div>
              <Button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(invitation.code);
                    message.success(t("devices.copied"));
                  } catch (err) {
                    report(err);
                  }
                }}
              >
                {t("devices.copy")}
              </Button>
            </>
          ) : (
            <>
              <p>{t("devices.expired")}</p>
              <Button loading={busy} onClick={invite}>
                {t("devices.regenerate")}
              </Button>
            </>
          )}
        </div>
        <SheetFooter className="border-t border-border">
          <Button disabled={busy} onClick={close}>
            {t("devices.done")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
  return { invite, busy, sheet };
}
