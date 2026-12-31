import { useCallback, useState } from "react";
import type { FormInstance } from "@octop/ui";
import { message } from "@/utils/message";
import type { OpenSandboxEnvResult } from "./OpenSandboxEnvFooter";
import { sandboxFormToJsonText, sandboxJsonToForm } from "./sandboxBackendForm";

const SANDBOX_JSON_KINDS = new Set(["docker", "opensandbox", "e2b_compat"]);

export function useSandboxBackendView({
  form,
  isEdit,
  activeKind,
  invalidJsonMessage,
}: {
  form: FormInstance;
  isEdit: boolean;
  activeKind: string;
  invalidJsonMessage: string;
}) {
  const [sandboxView, setSandboxView] = useState<"form" | "json">("form");
  const [sandboxJsonText, setSandboxJsonText] = useState("");
  const jsonKind = SANDBOX_JSON_KINDS.has(activeKind);

  const resetSandboxView = useCallback(() => {
    setSandboxView("form");
    setSandboxJsonText("");
  }, []);

  const applySandboxJsonToForm = useCallback(() => {
    const next = sandboxJsonToForm(activeKind, sandboxJsonText);
    form.setFieldsValue({
      ...(next.endpoint !== undefined ? { endpoint: next.endpoint } : {}),
      ...(next.tls_cert_path !== undefined
        ? { tls_cert_path: next.tls_cert_path }
        : {}),
      ...(next.bucket !== undefined ? { bucket: next.bucket } : {}),
      ...(next.region !== undefined ? { region: next.region } : {}),
      ...(next.sandbox_lifecycle
        ? { sandbox_lifecycle: next.sandbox_lifecycle }
        : {}),
      ...(next.sandbox_scope ? { sandbox_scope: next.sandbox_scope } : {}),
      ...(next.sandbox_prefix !== undefined
        ? { sandbox_prefix: next.sandbox_prefix }
        : {}),
      ...(next.sandbox_id !== undefined ? { sandbox_id: next.sandbox_id } : {}),
      ...(next.username !== undefined ? { username: next.username } : {}),
      config_json: next.config_json,
      ...(next.secret_key?.trim() ? { secret_key: next.secret_key } : {}),
    });
  }, [activeKind, form, sandboxJsonText]);

  const switchSandboxView = useCallback(
    (next: "form" | "json") => {
      if (!jsonKind || next === sandboxView) return;
      if (next === "json") {
        setSandboxJsonText(
          sandboxFormToJsonText(activeKind, form.getFieldsValue()),
        );
        setSandboxView("json");
        return;
      }
      try {
        applySandboxJsonToForm();
        setSandboxView("form");
      } catch (err) {
        message.error(err instanceof Error ? err.message : invalidJsonMessage);
      }
    },
    [
      activeKind,
      applySandboxJsonToForm,
      form,
      invalidJsonMessage,
      jsonKind,
      sandboxView,
    ],
  );

  const applyOpenSandboxDefaults = useCallback(
    (env: OpenSandboxEnvResult) => {
      if (isEdit || activeKind !== "opensandbox") return;
      if (!form.getFieldValue("endpoint") && env.default_domain) {
        form.setFieldValue("endpoint", env.default_domain);
      }
      if (!form.getFieldValue("region") && env.default_protocol) {
        form.setFieldValue("region", env.default_protocol);
      }
    },
    [activeKind, form, isEdit],
  );

  return {
    jsonKind,
    sandboxView,
    sandboxJsonText,
    setSandboxJsonText,
    resetSandboxView,
    applySandboxJsonToForm,
    switchSandboxView,
    applyOpenSandboxDefaults,
  };
}
