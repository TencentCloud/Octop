import { useState, type ReactNode } from "react";
import { Alert, Button, Collapse, Drawer } from "@octop/ui";
import { Copy, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ApiResponseError } from "@/api/responseError";
import { copyText } from "@/utils/copyText";
import { message } from "@/utils/message";
import { showConfirmModal } from "@/utils/confirmModal";

export function Panel({
  title,
  children,
  close,
  footer,
  icon: Icon,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  footer?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <Drawer
      open
      onClose={close}
      width={560}
      title={
        <span className="flex min-w-0 items-center gap-2.5">
          {Icon && (
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--fn-color-brand-bg) text-(--fn-text-brand)">
              <Icon size={18} />
            </span>
          )}
          <span className="truncate leading-6" title={title}>
            {title}
          </span>
        </span>
      }
      footer={footer}
      classNames={{
        body: "space-y-5 px-5 py-5 text-foreground max-sm:px-4",
        header: "max-sm:pl-4",
        footer:
          "flex-wrap max-sm:px-4 max-sm:pb-[max(1rem,env(safe-area-inset-bottom))]",
      }}
    >
      {children}
    </Drawer>
  );
}

export function Section({
  title,
  icon: Icon,
  children,
  expanded = false,
}: {
  title: ReactNode;
  icon: LucideIcon;
  children: ReactNode;
  expanded?: boolean;
}) {
  return (
    <Collapse
      expandIconPosition="end"
      defaultActiveKey={expanded ? ["section"] : []}
      items={[
        {
          key: "section",
          label: (
            <span className="flex min-w-0 items-center gap-2">
              <Icon className="shrink-0 text-muted-foreground" size={16} />
              {title}
            </span>
          ),
          children: (
            <div className="space-y-3 pt-1 text-foreground">{children}</div>
          ),
        },
      ]}
    />
  );
}

export function CopyValue({ title, value }: { title: string; value: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <strong>{title}</strong>
        <Button
          type="text"
          size="small"
          icon={<Copy size={14} />}
          onClick={async () => {
            if (await copyText(value)) message.success(t("a2a.copied"));
            else message.error(t("a2a.copyManually"));
          }}
        >
          {t("a2a.copy")}
        </Button>
      </div>
      <div className="select-all break-all rounded-lg border border-border bg-muted/60 p-3 font-mono text-xs leading-relaxed">
        {value}
      </div>
    </div>
  );
}

export function useAction() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(fn: () => Promise<void>, fallback = "a2a.failed") {
    if (busy) return;
    setBusy(true);
    setError("");
    await Promise.resolve()
      .then(fn)
      .catch((e: unknown) => {
        setError(
          t(
            e instanceof ApiResponseError &&
              e.apiError?.code === "AGENT_NAME_TAKEN"
              ? "a2a.duplicate"
              : e instanceof Error && e.message.includes("a2a_key_required")
                ? "a2a.needKey"
                : fallback,
          ),
        );
      })
      .finally(() => setBusy(false));
  }
  function confirm(
    title: string,
    content: string,
    action: () => Promise<void>,
  ) {
    showConfirmModal({
      title,
      content,
      okText: title,
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      onOk: () => run(action),
    });
  }
  return {
    run,
    busy,
    confirm,
    notice: error ? <Alert type="error" showIcon description={error} /> : null,
  };
}
