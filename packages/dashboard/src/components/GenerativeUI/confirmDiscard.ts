import type { TFunction } from "i18next";
import { Modal } from "@octop/ui";

export function confirmDiscard(
  dirty: boolean,
  t: TFunction,
  proceed: () => void,
) {
  if (!dirty) return proceed();
  Modal.confirm({
    title: t("genui.leave"),
    okText: t("genui.discard"),
    cancelText: t("genui.cancel"),
    okType: "danger",
    onOk: proceed,
  });
}
