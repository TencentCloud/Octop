import { useState, type FormEvent } from "react";
import { FolderPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@octop/ui";
import type { OctopAgent } from "../../context/AgentContext";

interface CreateProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agents: OctopAgent[];
  defaultAgentId?: string | null;
  onCreate: (input: {
    name: string;
    description: string;
    agentId: string;
    workspacePath: string;
  }) => void;
}

export default function CreateProjectDialog({
  open,
  onOpenChange,
  agents,
  defaultAgentId,
  onCreate,
}: CreateProjectDialogProps) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [workspacePath, setWorkspacePath] = useState("~/workspace/");
  const [agentId, setAgentId] = useState(
    defaultAgentId || agents[0]?.agent_id || "",
  );

  const resolvedAgentId =
    agentId || defaultAgentId || agents[0]?.agent_id || "";

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || !resolvedAgentId) return;
    onCreate({
      name: trimmed,
      description: description.trim(),
      agentId: resolvedAgentId,
      workspacePath: workspacePath.trim() || "~/workspace",
    });
    setName("");
    setDescription("");
    setWorkspacePath("~/workspace/");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderPlus className="size-4" />
            {t("projectWorkspace.createProjectTitle", "新建项目")}
          </DialogTitle>
          <DialogDescription>
            {t(
              "projectWorkspace.createProjectDesc",
              "以项目为单位组织对话任务、上下文与绑定的专家助手。",
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="pw-project-name"
              className="text-xs font-medium text-foreground"
            >
              {t("projectWorkspace.projectName", "项目名称")}
            </label>
            <Input
              id="pw-project-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t(
                "projectWorkspace.projectNamePlaceholder",
                "例如：Q4 增长分析 / 订单服务重构",
              )}
              required
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="pw-project-desc"
              className="text-xs font-medium text-foreground"
            >
              {t("projectWorkspace.projectDesc", "项目简介")}
            </label>
            <Input
              id="pw-project-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t(
                "projectWorkspace.projectDescPlaceholder",
                "简述项目目标或常用上下文（选填）",
              )}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="pw-project-workspace"
              className="text-xs font-medium text-foreground"
            >
              {t("projectWorkspace.workspacePath", "工作区目录")}
            </label>
            <Input
              id="pw-project-workspace"
              value={workspacePath}
              onChange={(e) => setWorkspacePath(e.target.value)}
              placeholder="~/workspace/my-project"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="pw-project-agent"
              className="text-xs font-medium text-foreground"
            >
              {t("projectWorkspace.boundExpert", "绑定专家")}
            </label>
            <select
              id="pw-project-agent"
              value={resolvedAgentId}
              onChange={(e) => setAgentId(e.target.value)}
              className="flex h-9 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              {agents.map((a) => (
                <option key={a.agent_id} value={a.agent_id}>
                  {a.name}
                  {a.state === "running" ? "" : " (stopped)"}
                </option>
              ))}
            </select>
          </div>

          <DialogFooter>
            <DialogClose
              render={
                <Button type="button" variant="outline" size="sm">
                  {t("common.cancel", "取消")}
                </Button>
              }
            />
            <Button
              type="submit"
              size="sm"
              disabled={!name.trim() || !resolvedAgentId}
            >
              {t("projectWorkspace.createProjectConfirm", "创建项目")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
