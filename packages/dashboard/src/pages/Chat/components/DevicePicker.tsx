import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  Check,
  ChevronDown,
  Cloud,
  Monitor,
  Plus,
  Settings2,
} from "lucide-react";
import { Popover } from "@octop/ui";
import { bridgeApi, type BridgeConnection } from "@/api/modules/bridge";
import { useDeviceInvite } from "@/components/useDeviceInvite";
import { selectDevice, selectedDevice } from "../deviceExecution";

export default function DevicePicker({
  agentId,
  threadId,
  disabled,
}: {
  agentId: string;
  threadId?: string | null;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<BridgeConnection[] | null>(null);
  const [open, setOpen] = useState(false);
  const invitation = useDeviceInvite(rows ?? []);
  const [active, setActive] = useState(() => selectedDevice(agentId, threadId));
  const polling = open || !!active || !!invitation.sheet;
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const links = await bridgeApi.list(signal);
      if (!signal.aborted)
        setRows(links.filter((c) => c.device_role === "hub" && c.is_owner));
    } catch {
      if (!signal.aborted) setRows(null);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const update = () => {
      if (!document.hidden) void load(controller.signal);
    };
    update();
    const timer = window.setInterval(update, polling ? 5000 : 30000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [load, polling]);
  const current = rows?.find((r) => r.connection_id === active);
  if (!rows && !active && !invitation.sheet) return null;
  const offline = !!active && current?.status !== "connected";
  const select = (id: string) => {
    if (disabled) return;
    selectDevice(agentId, threadId, id);
    setActive(id);
    setOpen(false);
  };
  const option = (id: string, label: string, unavailable = false) => (
    <button
      key={id}
      type="button"
      disabled={unavailable || disabled}
      aria-pressed={active === id}
      className="flex w-full cursor-pointer items-center gap-2 rounded-lg bg-transparent px-2 py-2 text-left hover:bg-accent disabled:cursor-default disabled:opacity-50"
      onClick={() => select(id)}
    >
      {id ? <Monitor size={15} /> : <Cloud size={15} />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {id && (
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
          <span
            aria-hidden
            className={`size-1.5 rounded-full ${unavailable ? "bg-muted-foreground" : "bg-emerald-500"}`}
          />
          {t(unavailable ? "devices.offline" : "devices.online")}
        </span>
      )}
      <span className="w-4 shrink-0">
        {active === id && <Check size={15} />}
      </span>
    </button>
  );
  return (
    <>
      <Popover
        trigger="click"
        placement="topLeft"
        open={open && !disabled}
        onOpenChange={setOpen}
        content={
          <div className="flex max-h-80 w-64 flex-col text-[13px]">
            <h3 className="m-0 px-2 py-1.5 text-xs font-medium text-muted-foreground">
              {t("devices.environment")}
            </h3>
            <div className="min-h-0 overflow-y-auto">
              {option("", t("devices.server"))}
              {rows?.map((r) =>
                option(
                  r.connection_id,
                  r.display_name,
                  r.status !== "connected",
                ),
              )}
            </div>
            <p className="m-0 px-2 py-2 text-xs text-muted-foreground">
              {t("devices.switchHint")}
            </p>
            <div className="border-t border-border pt-1">
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-lg px-2 py-2 hover:bg-accent"
                disabled={invitation.busy}
                onClick={() => {
                  setOpen(false);
                  void invitation.invite();
                }}
              >
                <Plus size={15} />
                {t("devices.invite")}
              </button>
              <Link
                to="/bridge/devices"
                className="flex items-center gap-2 rounded-lg px-2 py-2 text-foreground no-underline hover:bg-accent"
              >
                <Settings2 size={15} />
                {t("devices.manage")}
              </Link>
            </div>
          </div>
        }
      >
        <button
          type="button"
          title={t("devices.environment")}
          disabled={disabled}
          className="inline-flex h-7 max-w-56 items-center gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground hover:bg-accent"
        >
          {active ? <Monitor size={15} /> : <Cloud size={15} />}
          <span className="truncate">
            {active
              ? (current?.display_name ?? t("devices.unavailable"))
              : t("devices.server")}
          </span>
          {offline && (
            <span className="text-xs text-amber-600">
              {t("devices.offline")}
            </span>
          )}
          <ChevronDown size={14} />
        </button>
      </Popover>
      {invitation.sheet}
    </>
  );
}
