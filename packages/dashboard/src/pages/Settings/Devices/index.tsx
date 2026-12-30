import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Monitor, Plus, Server, Trash2 } from "lucide-react";
import {
  Button,
  Input,
  Popconfirm,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Switch,
} from "@octop/ui";
import { bridgeApi, type BridgeConnection } from "@/api/modules/bridge";
import {
  OctopCard,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardTitleBlock,
  OctopCardIcon,
  OctopCardNameRow,
  OctopCardName,
  OctopCardState,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardOutlineBtn,
} from "@/components/OctopCard";
import { useDeviceInvite } from "@/components/useDeviceInvite";
import PageShell from "@/layouts/PageShell";
import { getDesktopBridge, isDesktopShell } from "@/utils/desktopBridge";
import { message } from "@/utils/message";
import { apiErrorMessage } from "@/utils/apiError";

export default function DevicesPage() {
  const { t } = useTranslation();
  const desktop = isDesktopShell();
  const [rows, setRows] = useState<BridgeConnection[]>([]);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<"pair" | BridgeConnection | null>(null);
  const [code, setCode] = useState("");
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [directory, setDirectory] = useState("");
  const [execute, setExecute] = useState(false);
  const invitation = useDeviceInvite(rows);
  const reload = useCallback(async (signal?: AbortSignal) => {
    const list = await bridgeApi.list(signal);
    if (!signal?.aborted) setRows(list.filter((c) => c.device_role));
  }, []);
  const report = useCallback(
    (err: unknown) =>
      message.error(apiErrorMessage(err, t("devices.failed"), t)),
    [t],
  );
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      await reload();
    } catch (err) {
      report(err);
    }
    setBusy(false);
  };
  useEffect(() => {
    const controller = new AbortController();
    const load = () =>
      reload(controller.signal).catch((err) => {
        if (!controller.signal.aborted) report(err);
      });
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 5000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [reload, report]);
  const close = () => {
    setPanel(null);
    setCode("");
    setDirectory("");
    setExecute(false);
    setName("");
    setUrl("");
  };
  const editAccess = (row: BridgeConnection) => {
    setPanel(row);
    setDirectory(row.device_directory ?? "");
    setExecute(!!row.device_execute);
  };
  const save = () =>
    run(async () => {
      if (panel === "pair")
        await bridgeApi.pairDevice({
          server_url: url.trim(),
          code: code.trim(),
          name: name.trim(),
          directory,
          execute,
        });
      else if (panel) {
        await bridgeApi.setDeviceAccess(panel.connection_id, {
          directory,
          execute,
        });
        if (!panel.device_directory && !panel.auto_reconnect) {
          close();
          await bridgeApi.connect(panel.connection_id);
          return;
        }
      }
      close();
    });
  return (
    <PageShell
      title={t("devices.title")}
      subtitle={t(desktop ? "devices.desktopSubtitle" : "devices.subtitle")}
      actions={
        <Button
          type="primary"
          disabled={busy || invitation.busy}
          icon={desktop ? <Server size={16} /> : <Plus size={16} />}
          onClick={() => (desktop ? setPanel("pair") : invitation.invite())}
        >
          {t(desktop ? "devices.pair" : "devices.invite")}
        </Button>
      }
    >
      {!rows.length && (
        <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-5 py-16 text-center">
          <Monitor size={32} className="text-muted-foreground" />
          <strong>{t(desktop ? "devices.noServer" : "devices.empty")}</strong>
          <p className="text-sm leading-6 text-muted-foreground">
            {t(
              desktop ? "devices.desktopInstructions" : "devices.instructions",
            )}
          </p>
        </div>
      )}
      <OctopCardGrid>
        {rows.map((row) => {
          const id = row.connection_id;
          const host = row.device_role === "computer";
          const compatible = desktop === host;
          const online = row.status === "connected";
          return (
            <OctopCard key={id}>
              <OctopCardHeader centered>
                <OctopCardIcon>
                  {host ? <Server size={22} /> : <Monitor size={22} />}
                </OctopCardIcon>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>{row.display_name}</OctopCardName>
                    <OctopCardState
                      className={
                        online ? "text-emerald-600" : "text-muted-foreground"
                      }
                    >
                      {t(online ? "devices.online" : "devices.offline")}
                    </OctopCardState>
                  </OctopCardNameRow>
                </OctopCardTitleBlock>
                {host && compatible && (
                  <OctopCardHeaderActions>
                    <Switch
                      aria-label={t("devices.enabled")}
                      checked={online || row.status === "connecting"}
                      disabled={busy}
                      onChange={(enabled) => {
                        if (enabled && !row.device_directory)
                          return editAccess(row);
                        void run(() =>
                          enabled
                            ? bridgeApi.connect(id)
                            : bridgeApi.disconnect(id),
                        );
                      }}
                    />
                  </OctopCardHeaderActions>
                )}
              </OctopCardHeader>
              <OctopCardDesc compact className="mx-5 mt-2 mb-3">
                {!compatible
                  ? t("devices.incompatible")
                  : host
                    ? row.peer_base_url
                    : t("devices.onDevice")}
              </OctopCardDesc>
              {host && compatible && (
                <div className="mx-5 mb-3 text-xs text-muted-foreground">
                  <div
                    className="truncate"
                    title={row.device_directory ?? undefined}
                  >
                    {row.device_directory || t("devices.needsAccess")}
                  </div>
                  {row.device_directory &&
                    t(
                      row.device_execute
                        ? "devices.filesShell"
                        : "devices.filesOnly",
                    )}
                </div>
              )}
              <OctopCardFooter>
                <OctopCardFooterRight>
                  {host && compatible && (
                    <OctopCardOutlineBtn
                      disabled={busy}
                      onClick={() => editAccess(row)}
                    >
                      {t("devices.access")}
                    </OctopCardOutlineBtn>
                  )}
                  <Popconfirm
                    title={t("devices.confirmRemove")}
                    onConfirm={() => run(() => bridgeApi.remove(id))}
                  >
                    <OctopCardOutlineBtn disabled={busy} danger>
                      <Trash2 size={14} />
                      {t("devices.remove")}
                    </OctopCardOutlineBtn>
                  </Popconfirm>
                </OctopCardFooterRight>
              </OctopCardFooter>
            </OctopCard>
          );
        })}
      </OctopCardGrid>
      {invitation.sheet}
      <Sheet
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open && !busy) close();
        }}
      >
        <SheetContent side="right" style={{ width: 460, maxWidth: "100vw" }}>
          <SheetHeader>
            <SheetTitle>
              {t(panel === "pair" ? "devices.pair" : "devices.access")}
            </SheetTitle>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 text-sm">
            {panel === "pair" && (
              <>
                <label>
                  {t("devices.url")}
                  <Input
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://octop.example.com"
                  />
                </label>
                <label>
                  {t("devices.code")}
                  <Input
                    autoComplete="off"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                <label>
                  {t("devices.name")}
                  <Input
                    maxLength={64}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              </>
            )}
            <div className="space-y-1">
              <label htmlFor="workspace">{t("devices.directory")}</label>
              <div className="flex gap-2">
                <Input
                  id="workspace"
                  placeholder={t("devices.defaultDirectory")}
                  value={directory}
                  onChange={(e) => setDirectory(e.target.value)}
                />
                <Button
                  onClick={async () => {
                    try {
                      const selected =
                        await getDesktopBridge()!.openDirectoryPicker();
                      if (selected) setDirectory(selected);
                    } catch {
                      message.error(t("devices.browseFailed"));
                    }
                  }}
                >
                  {t("devices.browse")}
                </Button>
              </div>
            </div>
            <p className="text-muted-foreground">{t("devices.notice")}</p>
            <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
              <strong>{t("devices.execute")}</strong>
              <Switch
                aria-label={t("devices.execute")}
                checked={execute}
                onChange={setExecute}
              />
            </div>
            <p className={execute ? "text-amber-600" : "text-muted-foreground"}>
              {t("devices.executeNotice")}
            </p>
          </div>
          <SheetFooter className="flex-row flex-wrap items-center justify-end gap-2 border-t border-border">
            <Button disabled={busy} onClick={close}>
              {t("common.cancel")}
            </Button>
            <Button
              type="primary"
              loading={busy}
              disabled={
                panel === "pair" &&
                (!name.trim() || !url.trim() || code.trim().length !== 24)
              }
              onClick={save}
            >
              {t(
                panel === "pair"
                  ? "devices.authorize"
                  : panel?.device_directory
                    ? "common.save"
                    : "devices.saveAndConnect",
              )}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}
