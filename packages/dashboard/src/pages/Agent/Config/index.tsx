import { useEffect, useState } from "react";
import { Form, Button, Card } from "@octop/ui";
import { message } from "@/utils/message";

import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import { AgentAdvancedConfigFields } from "@/components/AgentAdvancedConfigFields";
import { useAgent } from "@/context/AgentContext";
import {
  buildAgentRuntimeRequest,
  readAgentRuntimeFormValues,
} from "@/utils/agentRuntimeConfig";

const CENTER_STATE_CLASS =
  "flex h-100 flex-col items-center justify-center gap-4";

function AgentConfigPage() {
  const { t } = useTranslation();
  const { activeAgent, activeAgentId, refresh } = useAgent((state) => ({
    activeAgent: state.activeAgent,
    activeAgentId: state.activeAgentId,
    refresh: state.refresh,
  }));
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeAgentId) {
      setLoading(false);
      setError(t("agentConfig.noActiveAgent"));
      return;
    }
    setLoading(true);
    setError(null);
    form.setFieldsValue(readAgentRuntimeFormValues(activeAgent ?? {}));
    setLoading(false);
  }, [activeAgent, activeAgentId, form, t]);

  const handleSave = async () => {
    if (!activeAgentId) return;
    try {
      const values = await form.validateFields();
      setSaving(true);
      await request(`/agents/${activeAgentId}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...buildAgentRuntimeRequest(values, { clearMissing: true }),
        }),
      });
      await refresh({ silent: true, force: true });
      message.success(t("agentConfig.saveSuccess"));
    } catch (err) {
      if (err instanceof Error && "errorFields" in err) {
        return;
      }
      const errMsg =
        err instanceof Error ? err.message : t("agentConfig.saveFailed");
      message.error(errMsg);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    form.setFieldsValue(readAgentRuntimeFormValues(activeAgent ?? {}));
  };

  return (
    <div className="h-full overflow-y-auto p-6 max-md:px-3 max-md:py-4">
      {loading && (
        <div className={CENTER_STATE_CLASS}>
          <span className="text-sm text-muted-foreground">
            {t("common.loading")}
          </span>
        </div>
      )}

      {error && !loading && (
        <div className={CENTER_STATE_CLASS}>
          <span className="text-sm text-destructive">{error}</span>
        </div>
      )}

      <div style={{ display: loading || error ? "none" : "block" }}>
        <div className="mb-6 flex items-start justify-between max-md:mb-4 max-md:flex-col max-md:gap-3">
          <p className="m-0 text-sm leading-normal text-muted-foreground">
            {t("agentConfig.description")}
          </p>
        </div>

        <Card className="max-w-200 rounded-lg p-6 transition-all duration-200 hover:border-primary hover:shadow-sm max-md:p-4">
          <Form form={form} layout="vertical" className="[&_label]:font-medium">
            <AgentAdvancedConfigFields requireLimits />

            <Form.Item className="mt-8 mb-0 max-md:mt-6">
              <div className="flex justify-end gap-3 max-md:flex-col max-md:gap-2 max-md:[&>button]:w-full">
                <Button onClick={handleReset} disabled={saving}>
                  {t("common.reset")}
                </Button>
                <Button type="primary" onClick={handleSave} loading={saving}>
                  {t("common.save")}
                </Button>
              </div>
            </Form.Item>
          </Form>
        </Card>
      </div>
    </div>
  );
}

export default AgentConfigPage;
