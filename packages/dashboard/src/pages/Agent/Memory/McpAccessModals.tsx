import type { Dispatch, SetStateAction } from "react";
import {
  Alert,
  Button,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Tabs,
  Typography,
} from "@/ui";
import type { FormInstance } from "@/ui";
import { useTranslation } from "react-i18next";

import type { MemoryMcpToken, MemoryMcpTokenCreated } from "../../../api/modules/memoryMcp";
import { copyText } from "../../../utils/copyText";
import CodexModelSetup from "./CodexModelSetup";

export interface CreateFormValues {
  name: string;
  expert_id?: string;
  access?: "read" | "write";
}

export interface SwitchExpertFormValues {
  expert_id?: string;
}

export function McpAccessModals({
  createOpen,
  creating,
  handleCreate,
  setCreateOpen,
  form,
  createSpaceId,
  expertOptions,
  switchTarget,
  switching,
  handleSwitchExpert,
  setSwitchTarget,
  switchForm,
  codexTarget,
  setCodexTarget,
  buildCodexPrompt,
  copySetupCommand,
  created,
  setCreated,
  buildInstallScript,
  handleCopy,
  buildInstallPowerShell,
  buildAiPrompt,
  buildClientConfig,
  commandTarget,
  rotating,
  handleRegenerateCommand,
  closeCommandModal,
  rotatedPlaintext,
}: {
  createOpen: boolean;
  creating: boolean;
  handleCreate: () => Promise<void>;
  setCreateOpen: Dispatch<SetStateAction<boolean>>;
  form: FormInstance<CreateFormValues>;
  createSpaceId: string | null;
  expertOptions: { value: string; label: string }[];
  switchTarget: MemoryMcpToken | null;
  switching: boolean;
  handleSwitchExpert: () => Promise<void>;
  setSwitchTarget: Dispatch<SetStateAction<MemoryMcpToken | null>>;
  switchForm: FormInstance<SwitchExpertFormValues>;
  codexTarget: { token: MemoryMcpToken; view: "model" | "setup" } | null;
  setCodexTarget: Dispatch<
    SetStateAction<{ token: MemoryMcpToken; view: "model" | "setup" } | null>
  >;
  buildCodexPrompt: (token: MemoryMcpToken) => string;
  copySetupCommand: (command: string) => Promise<void>;
  created: MemoryMcpTokenCreated | null;
  setCreated: Dispatch<SetStateAction<MemoryMcpTokenCreated | null>>;
  buildInstallScript: (mcpUrl?: string) => string;
  handleCopy: () => Promise<void>;
  buildInstallPowerShell: (mcpUrl?: string) => string;
  buildAiPrompt: (mcpUrl?: string) => string;
  buildClientConfig: (mcpUrl?: string) => string;
  commandTarget: MemoryMcpToken | null;
  rotating: boolean;
  handleRegenerateCommand: () => Promise<void>;
  closeCommandModal: () => void;
  rotatedPlaintext: string | null;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Modal
        open={createOpen}
        title={t("memory.mcp.createTitle", "创建 MCP Token")}
        okText={t("memory.mcp.submit", "创建")}
        cancelText={t("common.cancel", "取消")}
        confirmLoading={creating}
        onOk={() => void handleCreate()}
        onCancel={() => {
          if (creating) return;
          setCreateOpen(false);
          form.resetFields();
        }}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item
            name="name"
            label={t("memory.mcp.nameLabel", "名称")}
            rules={[
              {
                required: true,
                whitespace: true,
                message: t("memory.mcp.nameRequired", "请填写名称"),
              },
              {
                max: 64,
                message: t("memory.mcp.nameTooLong", "名称最多 64 个字符"),
              },
            ]}
          >
            <Input
              maxLength={64}
              autoComplete="off"
              placeholder={t(
                "memory.mcp.namePlaceholder",
                "例如 codex@macbook",
              )}
            />
          </Form.Item>
          {createSpaceId ? (
            <Form.Item label={t("memory.sharing.spaceLabel", "管理空间")}>
              <Typography.Text code>{createSpaceId}</Typography.Text>
            </Form.Item>
          ) : (
            <Form.Item
              name="expert_id"
              label={t("memory.mcp.expertsLabel", "上报专家")}
              rules={[
                {
                  required: true,
                  message: t("memory.mcp.expertRequired", "请选择上报专家"),
                },
              ]}
              extra={t(
                "memory.mcp.expertsHint",
                "Token 绑定哪个专家，通过它上报的记忆就落到哪个专家。",
              )}
            >
              <Select
                showSearch
                optionFilterProp="label"
                options={expertOptions}
                placeholder={t(
                  "memory.mcp.expertsPlaceholder",
                  "请选择上报专家",
                )}
              />
            </Form.Item>
          )}
          <Form.Item
            name="access"
            label={t("memory.sharing.scopes", "权限")}
            rules={[{ required: true }]}
          >
            <Select
              options={[
                { value: "read", label: t("memory.readOnly", "只读") },
                {
                  value: "write",
                  label: t("memory.sharing.readWrite", "读写"),
                },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={switchTarget !== null}
        title={t("memory.mcp.switchExpertTitle", "切换上报专家")}
        okText={t("common.save", "保存")}
        cancelText={t("common.cancel", "取消")}
        confirmLoading={switching}
        onOk={() => void handleSwitchExpert()}
        onCancel={() => {
          if (switching) return;
          setSwitchTarget(null);
          switchForm.resetFields();
        }}
        destroyOnHidden
      >
        {switchTarget ? (
          <Space direction="vertical" size={12} style={{ width: "100%" }}>
            <Typography.Text type="secondary">
              {switchTarget.name}
            </Typography.Text>
            <Form form={switchForm} layout="vertical" requiredMark={false}>
              <Form.Item
                name="expert_id"
                label={t("memory.mcp.expertsLabel", "上报专家")}
                rules={[
                  {
                    required: true,
                    message: t("memory.mcp.expertRequired", "请选择上报专家"),
                  },
                ]}
                extra={t(
                  "memory.mcp.switchExpertHint",
                  "切换后，用该 Token 上报的记忆将落到新的专家；已写入的记忆不会迁移。",
                )}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={expertOptions}
                  placeholder={t(
                    "memory.mcp.switchExpertPlaceholder",
                    "请选择专家",
                  )}
                />
              </Form.Item>
            </Form>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={codexTarget !== null}
        title={
          codexTarget?.view === "setup"
            ? t("memory.mcp.configureCodex", "配置本机 Codex")
            : t("memory.mcp.codexModelSetup", "Codex 提取模型")
        }
        width={420}
        footer={null}
        onCancel={() => setCodexTarget(null)}
        destroyOnHidden
      >
        {codexTarget && (
          <CodexModelSetup
            key={codexTarget.token.token_id}
            token={codexTarget.token}
            view={codexTarget.view}
            onConfigure={() =>
              setCodexTarget({ token: codexTarget.token, view: "setup" })
            }
            prompt={buildCodexPrompt}
            copy={copySetupCommand}
          />
        )}
      </Modal>
      <Modal
        open={created !== null}
        title={t("memory.mcp.plaintextTitle", "Token 已创建")}
        width={780}
        style={{ maxWidth: "calc(100vw - 24px)" }}
        maskClosable={false}
        onCancel={() => setCreated(null)}
        footer={
          <Space>
            <Button
              onClick={() =>
                void copySetupCommand(
                  buildInstallScript(created?.token.mcp_url),
                )
              }
              disabled={created === null}
            >
              {t("memory.mcp.copyCommand", "复制命令")}
            </Button>
            <Button type="primary" onClick={() => setCreated(null)}>
              {t("memory.mcp.close", "我已保存，关闭")}
            </Button>
          </Space>
        }
      >
        {created ? (
          <Space direction="vertical" size={12} style={{ width: "100%" }}>
            <Alert
              type="warning"
              showIcon
              message={t(
                "memory.mcp.plaintextWarning",
                "请立即复制并妥善保存。此 Token 只显示这一次，关闭后无法再次查看。",
              )}
            />
            <Typography.Text strong>{created.token.name}</Typography.Text>
            <Typography.Text type="secondary">
              {t("memory.mcp.tokenLabel", "Token")}
            </Typography.Text>
            <Space.Compact style={{ width: "100%" }}>
              <Input readOnly value={created.plaintext} />
              <Button onClick={() => void handleCopy()}>
                {t("memory.mcp.copyToken", "复制 Token")}
              </Button>
            </Space.Compact>
            <Typography.Text type="secondary">
              {t(
                "memory.mcp.commandReady",
                "请保存 Token。安装时在终端隐藏输入，手动配置时在本机替换 <TOKEN>。",
              )}
            </Typography.Text>
            <Tabs
              size="small"
              items={[
                {
                  key: "unix",
                  label: "macOS / Linux",
                  children: (
                    <Space.Compact style={{ width: "100%" }}>
                      <Input.TextArea
                        readOnly
                        autoSize={{ minRows: 2, maxRows: 4 }}
                        value={buildInstallScript(created.token.mcp_url)}
                        style={{ fontFamily: "monospace", fontSize: 12 }}
                      />
                      <Button
                        onClick={() =>
                          void copySetupCommand(
                            buildInstallScript(created.token.mcp_url),
                          )
                        }
                      >
                        {t("memory.mcp.copyCommand", "复制命令")}
                      </Button>
                    </Space.Compact>
                  ),
                },
                {
                  key: "windows",
                  label: "Windows",
                  children: (
                    <Space.Compact style={{ width: "100%" }}>
                      <Input.TextArea
                        readOnly
                        autoSize={{ minRows: 2, maxRows: 4 }}
                        value={buildInstallPowerShell(created.token.mcp_url)}
                        style={{ fontFamily: "monospace", fontSize: 12 }}
                      />
                      <Button
                        onClick={() =>
                          void copySetupCommand(
                            buildInstallPowerShell(created.token.mcp_url),
                          )
                        }
                      >
                        {t("memory.mcp.copyCommand", "复制命令")}
                      </Button>
                    </Space.Compact>
                  ),
                },
                {
                  key: "ai",
                  label: t("memory.mcp.aiInstall", "交给 AI"),
                  children: (
                    <Space.Compact style={{ width: "100%" }}>
                      <Input.TextArea
                        readOnly
                        autoSize={{ minRows: 4, maxRows: 8 }}
                        value={buildAiPrompt(created.token.mcp_url)}
                        style={{ fontFamily: "monospace", fontSize: 12 }}
                      />
                      <Button
                        onClick={() =>
                          void copySetupCommand(
                            buildAiPrompt(created.token.mcp_url),
                          )
                        }
                      >
                        {t("memory.mcp.copyCommand", "复制命令")}
                      </Button>
                    </Space.Compact>
                  ),
                },
                {
                  key: "codex",
                  label: t("memory.mcp.codexPromptLabel", "Codex 接入提示词"),
                  children: (
                    <CodexModelSetup
                      key={created.token.token_id}
                      view="onboarding"
                      token={created.token}
                      prompt={buildCodexPrompt}
                      copy={copySetupCommand}
                    />
                  ),
                },
                {
                  key: "json",
                  label: t("memory.mcp.manualConfig", "手动配置"),
                  children: (
                    <Space.Compact style={{ width: "100%" }}>
                      <Input.TextArea
                        readOnly
                        autoSize={{ minRows: 6, maxRows: 12 }}
                        value={buildClientConfig(created.token.mcp_url)}
                        style={{ fontFamily: "monospace", fontSize: 12 }}
                      />
                      <Button
                        onClick={() =>
                          void copySetupCommand(
                            buildClientConfig(created.token.mcp_url),
                          )
                        }
                      >
                        {t("memory.mcp.copyCommand", "复制命令")}
                      </Button>
                    </Space.Compact>
                  ),
                },
              ]}
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={commandTarget !== null}
        title={t("memory.mcp.commandTitle", "轮换 Token")}
        width={780}
        style={{ maxWidth: "calc(100vw - 24px)" }}
        okText={t("memory.mcp.commandRegenerate", "确认轮换")}
        cancelText={t("common.cancel", "取消")}
        confirmLoading={rotating}
        onOk={() => void handleRegenerateCommand()}
        onCancel={closeCommandModal}
        okButtonProps={{ danger: true }}
        footer={
          rotatedPlaintext ? (
            <Button type="primary" onClick={closeCommandModal}>
              {t("common.close", "关闭")}
            </Button>
          ) : undefined
        }
        destroyOnHidden
      >
        {commandTarget ? (
          <Space direction="vertical" size={12} style={{ width: "100%" }}>
            <Typography.Text type="secondary">
              {commandTarget.name} · {commandTarget.token_hint}
            </Typography.Text>
            {rotatedPlaintext ? (
              <>
                <Alert
                  type="warning"
                  showIcon
                  message={t(
                    "memory.mcp.commandRotated",
                    "旧 Token 已失效，请保存新 Token 并更新已配置的客户端。",
                  )}
                />
                <Typography.Text type="secondary">
                  {t("memory.mcp.tokenLabel", "Token")}
                </Typography.Text>
                <Space.Compact style={{ width: "100%" }}>
                  <Input readOnly value={rotatedPlaintext ?? ""} />
                  <Button
                    onClick={() => {
                      if (rotatedPlaintext) void copyText(rotatedPlaintext);
                    }}
                  >
                    {t("memory.mcp.copyToken", "复制 Token")}
                  </Button>
                </Space.Compact>
              </>
            ) : (
              <Alert
                type="warning"
                showIcon
                message={t(
                  "memory.mcp.commandMissingWarning",
                  "轮换会立即作废旧 Token。请在轮换后更新使用此凭据的客户端。",
                )}
              />
            )}
          </Space>
        ) : null}
      </Modal>
    </>
  );
}
