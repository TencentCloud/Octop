import { useCallback, useState } from "react";
import type { FormInstance } from "@octop/ui";
import { message } from "@/utils/message";
import type { CubeEnvResult } from "./CubeEnvFooter";
import { cubeFormToJsonText, cubeJsonToForm } from "./cubeBackendForm";

export function useCubeBackendView({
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
  const [cubeView, setCubeView] = useState<"form" | "json">("form");
  const [cubeJsonText, setCubeJsonText] = useState("");

  const resetCubeView = useCallback(() => {
    setCubeView("form");
    setCubeJsonText("");
  }, []);

  const applyCubeJsonToForm = useCallback(() => {
    const next = cubeJsonToForm(cubeJsonText);
    form.setFieldsValue({
      endpoint: next.endpoint,
      bucket: next.bucket,
      sandbox_scope: next.sandbox_scope,
      ssl_cert_file: next.ssl_cert_file,
      config_json: next.config_json,
      ...(next.secret_key?.trim() ? { secret_key: next.secret_key } : {}),
    });
  }, [cubeJsonText, form]);

  const switchCubeView = useCallback(
    (next: "form" | "json") => {
      if (next === cubeView) return;
      if (next === "json") {
        setCubeJsonText(cubeFormToJsonText(form.getFieldsValue()));
        setCubeView("json");
        return;
      }
      try {
        applyCubeJsonToForm();
        setCubeView("form");
      } catch (err) {
        message.error(err instanceof Error ? err.message : invalidJsonMessage);
      }
    },
    [applyCubeJsonToForm, cubeView, form, invalidJsonMessage],
  );

  const applyCubeDefaults = useCallback(
    (env: CubeEnvResult) => {
      if (isEdit || activeKind !== "cubesandbox") return;
      if (!form.getFieldValue("endpoint") && env.default_api_url) {
        form.setFieldValue("endpoint", env.default_api_url);
      }
      if (!form.getFieldValue("secret_key") && env.default_api_key) {
        form.setFieldValue("secret_key", env.default_api_key);
      }
    },
    [activeKind, form, isEdit],
  );

  return {
    cubeView,
    cubeJsonText,
    setCubeJsonText,
    resetCubeView,
    applyCubeJsonToForm,
    switchCubeView,
    applyCubeDefaults,
  };
}
