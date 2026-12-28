import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@octop/ui";
import { AlertTriangle, Folder, Lock } from "lucide-react";
import type { OctopAgent } from "../../context/AgentContext";
import {
  resolveExpertPortability,
  workspacesApi,
  type WorkspaceCreateBody,
  type WorkspacePatchBody,
  type WorkspacePolicyResponse,
  type WorkspaceRecord,
} from "../../api/modules/workspaces";
import RootDirSelect from "../../pages/Experts/components/RootDirSelect";
import { fetchFilesystemDefaults } from "@/utils/agentBackendForm";
import { parseApiError } from "../../utils/apiError";
import { pathBasename } from "./pathSuffix";

interface WorkspaceEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingWorkspace?: WorkspaceRecord | null;
  agents: OctopAgent[];
  onCreate: (body: WorkspaceCreateBody) => Promise<WorkspaceRecord>;
  onUpdate: (
    workspaceId: string,
    body: WorkspacePatchBody,
  ) => Promise<WorkspaceRecord>;
}

export default function WorkspaceEditorDialog({
  open,
  onOpenChange,
  editingWorkspace = null,
  agents,
  onCreate,
  onUpdate,
}: WorkspaceEditorDialogProps) {
  const { t } = useTranslation();
  const isEdit = Boolean(editingWorkspace);

  const [path, setPath] = useState("");
  const [storageKind, setStorageKind] = useState<string>("host_dir");
  const [storageBackendName, setStorageBackendName] = useState<string>("");
  const [policyResp, setPolicyResp] = useState<WorkspacePolicyResponse | null>(
    null,
  );
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [defaultAgentId, setDefaultAgentId] = useState("");
  const [pinned, setPinned] = useState(false);
  const [treeRoots, setTreeRoots] = useState<string[] | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (editingWorkspace) {
      setPath(editingWorkspace.path);
      setStorageKind(editingWorkspace.storage_kind ?? "host_dir");
      setStorageBackendName(editingWorkspace.storage_backend_name ?? "");
      setTitle(editingWorkspace.title);
      setDescription(editingWorkspace.description ?? "");
      setDefaultAgentId(editingWorkspace.default_agent_id ?? "");
      setPinned(Boolean(editingWorkspace.pinned));
    } else {
      setPath("");
      setStorageKind("host_dir");
      setStorageBackendName("");
      setTitle("");
      setDescription("");
      setDefaultAgentId("");
      setPinned(false);
    }
  }, [editingWorkspace, open]);

  useEffect(() => {
    if (!open || isEdit) return;
    let cancelled = false;
    void workspacesApi
      .getPolicy()
      .then((res) => {
        if (cancelled) return;
        setPolicyResp(res);
        setStorageKind(res.policy.default_storage_kind || "host_dir");
        const firstForDefault = res.storage_backends.find(
          (b) => b.category === res.policy.default_storage_kind,
        );
        if (firstForDefault) {
          setStorageBackendName(firstForDefault.name);
        }
      })
      .catch(() => {
        /* fallback to default single-node host_dir */
      });
    void fetchFilesystemDefaults()
      .then((defaults) => {
        if (cancelled) return;
        const roots = defaults.browse_roots?.filter((r) => Boolean(r?.trim()));
        if (roots && roots.length > 0) {
          setTreeRoots(roots);
        } else if (defaults.tree_root) {
          setTreeRoots([defaults.tree_root]);
        } else if (defaults.default_root_dir) {
          setTreeRoots([defaults.default_root_dir]);
        }
      })
      .catch(() => {
        /* fallback to RootDirSelect default tree */
      });
    return () => {
      cancelled = true;
    };
  }, [isEdit, open]);

  const agentOptions = useMemo(() => {
    return agents
      .filter((a) => !a.kind || a.kind === "expert" || a.kind === "managed")
      .map((agent) => {
        const portability = resolveExpertPortability(agent);
        return {
          agent,
          compatible: portability.supports_project_overlay,
          reason: portability.reason_code,
          portability,
        };
      });
  }, [agents]);

  const hasIncompatibleAgents = useMemo(
    () => agentOptions.some((o) => !o.compatible),
    [agentOptions],
  );

  const selectedOption = useMemo(
    () => agentOptions.find((o) => o.agent.agent_id === defaultAgentId) ?? null,
    [agentOptions, defaultAgentId],
  );

  const formatSubmitError = (err: unknown): string => {
    const parsed = parseApiError(err);
    switch (parsed?.code) {
      case "WORKSPACE_DIR_MISSING":
        return t(
          "project.errors.dirMissing",
          "所选宿主目录不存在或无法访问，请检查路径。",
        );
      case "WORKSPACE_BACKEND_INCOMPATIBLE":
        return t(
          "project.errors.backendIncompatible",
          "所选默认专家使用独立沙箱或远端环境，无法直接绑定本地项目目录。",
        );
      case "WORKSPACE_OUTSIDE_AGENT_ROOT":
        return t(
          "project.errors.outsideAgentRoot",
          "该目录超出所选专家允许访问的根目录范围。",
        );
      case "FORBIDDEN":
        return (
          parsed.message ||
          t("project.errors.forbidden", "当前账号权限不允许访问该宿主目录。")
        );
      default:
        return (
          parsed?.message || (err instanceof Error ? err.message : String(err))
        );
    }
  };

  const allowedKinds = useMemo(
    () =>
      policyResp?.policy.allowed_storage_kinds ?? [
        "host_dir",
        "managed_local",
        "sandbox",
        "remote_storage",
      ],
    [policyResp],
  );
  const backendChoices = useMemo(
    () =>
      (policyResp?.storage_backends ?? []).filter(
        (b) => b.category === storageKind,
      ),
    [policyResp, storageKind],
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanPath = path.trim();
    if (!isEdit && storageKind === "host_dir" && !cleanPath) {
      setErrorMsg(
        t("project.editor.pathRequired", "请选择或输入本地项目文件夹路径。"),
      );
      return;
    }
    if (
      !isEdit &&
      (storageKind === "sandbox" || storageKind === "remote_storage") &&
      !storageBackendName
    ) {
      setErrorMsg(
        t("project.editor.backendRequired", "请选择对应的存储或沙箱后端。"),
      );
      return;
    }
    if (selectedOption && !selectedOption.compatible) {
      setErrorMsg(
        t(
          "project.errors.backendIncompatible",
          "所选默认专家无法直接叠加到项目对话，请改选普通专家或保持不指定。",
        ),
      );
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      if (editingWorkspace) {
        await onUpdate(editingWorkspace.workspace_id, {
          title: title.trim() || pathBasename(editingWorkspace.path),
          description: description.trim(),
          default_agent_id: defaultAgentId || null,
          pinned,
        });
      } else {
        await onCreate({
          path: storageKind === "host_dir" ? cleanPath : undefined,
          storage_kind: storageKind,
          storage_backend_name:
            storageKind === "sandbox" || storageKind === "remote_storage"
              ? storageBackendName
              : undefined,
          title: title.trim() || undefined,
          description: description.trim(),
          default_agent_id: defaultAgentId || null,
          pinned,
        });
      }
      onOpenChange(false);
    } catch (err) {
      setErrorMsg(formatSubmitError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>
            {isEdit
              ? t("project.editor.editTitle", "编辑工作区")
              : t("project.editor.createTitle", "添加本地项目工作区")}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? t(
                  "project.editor.editDesc",
                  "调整工作区名称、描述及可选默认专家；移除或修改不会删除磁盘文件夹。",
                )
              : t(
                  "project.editor.createDesc",
                  "选择本机上的现有项目文件夹。所有对该工作区发起的新对话将直接在该目录执行。",
                )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {!isEdit && policyResp?.policy.deployment_mode === "cluster" && (
            <Alert>
              <AlertDescription className="text-xs">
                {t(
                  "project.editor.clusterHint",
                  "集群模式：项目文件与聊天附件保存在共享沙箱或远程存储中，跨节点持久化。",
                )}
              </AlertDescription>
            </Alert>
          )}
          {!isEdit && allowedKinds.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="workspace-storage-kind">
                {t("project.editor.storageKindLabel", "工作区存放方式")}
              </Label>
              <select
                id="workspace-storage-kind"
                value={storageKind}
                onChange={(e) => {
                  const next = e.target.value;
                  setStorageKind(next);
                  const first = (policyResp?.storage_backends ?? []).find(
                    (b) => b.category === next,
                  );
                  setStorageBackendName(first?.name ?? "");
                }}
                className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              >
                {allowedKinds.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(`project.editor.storageKinds.${kind}`, kind)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!isEdit &&
            (storageKind === "sandbox" || storageKind === "remote_storage") && (
              <div className="space-y-1.5">
                <Label htmlFor="workspace-backend-name">
                  {t("project.editor.backendLabel", "存储 / 沙箱后端")}
                </Label>
                <select
                  id="workspace-backend-name"
                  value={storageBackendName}
                  onChange={(e) => setStorageBackendName(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <option value="">
                    {t("project.editor.selectBackend", "请选择后端…")}
                  </option>
                  {backendChoices.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name} ({b.kind})
                    </option>
                  ))}
                </select>
              </div>
            )}

          {(isEdit || storageKind === "host_dir") && (
            <div className="space-y-2">
              <Label htmlFor="workspace-path-input">
                {t("project.editor.folderLabel", "项目目录路径")}
              </Label>
              {!isEdit && (
                <RootDirSelect
                  value={path || undefined}
                  onChange={(nextPath) => {
                    setPath(nextPath);
                    if (!title.trim() && nextPath) {
                      setTitle(pathBasename(nextPath));
                    }
                  }}
                  treeRoots={treeRoots}
                  manage
                  placeholder={t(
                    "project.editor.browsePlaceholder",
                    "浏览并选择本机文件夹…",
                  )}
                />
              )}
              <div className="relative flex items-center">
                <Folder
                  className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  id="workspace-path-input"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  disabled={isEdit}
                  placeholder="/Users/you/repo/my-project"
                  className="pl-8 font-mono text-xs"
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="workspace-title-input">
              {t("project.editor.titleLabel", "显示名称（可选）")}
            </Label>
            <Input
              id="workspace-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                path.trim()
                  ? pathBasename(path.trim())
                  : t("project.editor.titlePlaceholder", "默认使用文件夹名称")
              }
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="workspace-desc-input">
              {t("project.editor.descriptionLabel", "备注（可选）")}
            </Label>
            <Input
              id="workspace-desc-input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t(
                "project.editor.descriptionPlaceholder",
                "例如：核心后端 API 仓库",
              )}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="workspace-agent-select">
              {t("project.editor.defaultExpertLabel", "默认专家（可选）")}
            </Label>
            <select
              id="workspace-agent-select"
              value={defaultAgentId}
              onChange={(e) => setDefaultAgentId(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">
                {t(
                  "project.editor.noDefaultExpert",
                  "不指定默认专家（新建对话时动态选择）",
                )}
              </option>
              {agentOptions.map(({ agent, compatible, reason }) => {
                const suffix = !compatible
                  ? t(
                      "project.editor.overlayDisabledTag",
                      reason === "env_bound"
                        ? "（专属环境，仅支持 @ 提及）"
                        : "（外部运行时，仅支持 @ 提及）",
                    )
                  : agent.state !== "running"
                    ? `（${t("experts.stopped", "未运行")}）`
                    : "";
                return (
                  <option
                    key={agent.agent_id}
                    value={agent.agent_id}
                    disabled={!compatible}
                  >
                    {agent.name}
                    {suffix}
                  </option>
                );
              })}
            </select>

            {hasIncompatibleAgents && (
              <div className="flex items-start gap-2 rounded-md border border-border/70 bg-muted/40 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
                <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <div className="space-y-1">
                  <p>
                    {t(
                      "project.editor.overlayNotice",
                      "普通专家（含 Docker/COS/S3/bwrap 配置）均可作为项目对话的可选叠加专家；仅外部运行时或专属环境专家只能通过 @ 提及调用。",
                    )}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {agentOptions
                      .filter((o) => !o.compatible)
                      .slice(0, 6)
                      .map(({ agent, portability }) => (
                        <Badge
                          key={agent.agent_id}
                          variant="secondary"
                          className="h-4 px-1.5 text-[10px] font-normal"
                        >
                          {agent.name} · {portability.portability}
                        </Badge>
                      ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
            <Checkbox
              checked={pinned}
              onCheckedChange={(checked) => setPinned(Boolean(checked))}
            />
            <span>{t("project.editor.pinWorkspace", "置顶此工作区")}</span>
          </label>

          {errorMsg && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              {t("common.cancel", "取消")}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving
                ? t("common.saving", "保存中…")
                : isEdit
                  ? t("common.save", "保存")
                  : t("project.editor.submitCreate", "添加工作区")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
