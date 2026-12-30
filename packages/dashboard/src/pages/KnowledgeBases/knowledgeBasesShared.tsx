import { userCan } from "@/utils/permissions";
import { lazy, Suspense, useMemo, useState, type CSSProperties } from "react";
import { Alert, Empty, Spin, Typography, type TreeDataNode } from "@octop/ui";
import { Check, Folder, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OctopUser } from "@/api/modules/auth";
import {
  type KnowledgeBase,
  type KnowledgeDocument,
} from "@/api/modules/knowledgeBases";
import AgentSelector from "@/components/AgentSelector";
import { useAgent } from "@/context/AgentContext";
import { ownedExperts } from "@/utils/sharedExpert";
import type { AtomItem } from "@/api/modules/memoryDashboard";
import { fileTreeIconSpec } from "@/utils/fileTreeIcon";

export const MD_FIND_FLASH_CLASSES = [
  "outline-solid",
  "outline-2",
  "outline-ring",
  "outline-offset-2",
  "rounded-[2px]",
  "transition-[outline-color]",
  "duration-200",
] as const;

export const DOC_TREE_NODE_CLASS =
  "inline-flex max-w-full min-w-0 items-center gap-1.5";
export const DOC_TREE_FOLDER_ICON_CLASS = "shrink-0 text-[#d97706]";
export const DOC_TREE_NAME_CLASS =
  "overflow-hidden text-ellipsis whitespace-nowrap";
export const EMPTY_LAYOUT_CLASS = "flex h-full min-h-0 flex-col overflow-auto";
export const CENTERED_CLASS = "flex min-h-45 items-center justify-center";
export const PATH_BREADCRUMB_LABEL_CLASS =
  "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap";
export const TABLE_FILENAME_CLASS =
  "inline-flex max-w-full min-w-0 items-center gap-2";
export const TABLE_ACTIONS_CLASS = "inline-flex items-center gap-1.5";
export const PREVIEW_MODAL_EXPAND_BTN_CLASS =
  "inline-flex size-6.5 flex-none cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent p-0 text-muted-foreground transition-[background-color,color] duration-150 ease-in-out hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1";
export const MD_PREVIEW_META_CLASS =
  "text-xs text-muted-foreground tabular-nums";
export const MD_OUTLINE_ITEM_CLASS =
  "block w-full cursor-pointer overflow-hidden rounded-sm border-0 bg-transparent py-1 pr-1.5 pl-2.5 text-left text-xs leading-normal text-ellipsis whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2";
export const MD_OUTLINE_ITEM_ACTIVE_CLASS =
  "bg-muted font-semibold text-foreground";
export const MD_PREVIEW_EMPTY_CLASS =
  "block pt-2 text-[13px] text-muted-foreground";
export const DRAWER_FOOTER_CLASS = "flex justify-end gap-2";
export const FORM_OPTIONS_CLASS =
  "flex flex-col gap-0 overflow-hidden rounded-[10px] border border-border bg-card";
export const FORM_OPTION_ROW_CLASS =
  "flex items-center justify-between gap-3 px-3.5 py-2.5 [&+&]:border-t [&+&]:border-border";
export const FORM_OPTION_COPY_CLASS = "flex min-w-0 flex-1 flex-col gap-0.5";
export const SWITCH_LABEL_CLASS =
  "inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground";
export const FORM_OPTION_HINT_CLASS =
  "text-xs leading-normal text-muted-foreground";
export const SETTINGS_FIELD_LABEL_CLASS = "text-[13px] text-muted-foreground";
export const FEATURE_BACKEND_CLASS = "mb-3 flex flex-wrap gap-x-4 gap-y-2";
export const FEATURE_FIELDS_CLASS = "flex flex-col gap-3";
export const ONNX_MODEL_LIST_CLASS = "flex flex-col gap-2";
export const ONNX_MODEL_ITEM_CLASS =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-md border border-border bg-background px-3 py-2.5 text-left text-inherit transition-[border-color,background-color,box-shadow] duration-150 ease-in-out hover:border-[color-mix(in_srgb,var(--primary)_40%,var(--border))]";
export const ONNX_MODEL_ITEM_ACTIVE_CLASS =
  "border-primary bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_25%,transparent)]";
export const ONNX_MODEL_INFO_CLASS = "flex min-w-0 flex-1 flex-col gap-1";
export const ONNX_MODEL_NAME_CLASS =
  "overflow-hidden text-[13px] font-semibold text-ellipsis whitespace-nowrap text-foreground";
export const ONNX_MODEL_META_CLASS =
  "text-xs leading-[1.4] text-muted-foreground";
export const SETTINGS_HINT_CLASS =
  "mt-1 block text-xs leading-normal text-muted-foreground";
export const OCR_SETTINGS_CLASS =
  "mt-4 flex flex-col gap-3 border-t border-border pt-4";

export type BaseFormValues = {
  name: string;
  description?: string;
  icon_name?: string;
  icon_url?: string;
  max_documents?: number;
};

export type DocsViewMode = "card" | "table";
export type BaseView = "docs" | "hit-test" | "graph";
export const DOCS_VIEW_STORAGE_KEY = "octop:knowledge-bases-docs-view";
export const CATALOG_VIEW_STORAGE_KEY = "octop:knowledge-bases-view";

export const BASE_DOCUMENT_TYPES =
  ".md,.markdown,.txt,.rst,.html,.htm,.json,.jsonl,.yaml,.yml,.csv,.tsv,.pdf,.doc,.wps,.docx,.pptx,.xls,.xlsx,.xlsm";
export const OCR_DOCUMENT_TYPES = ".png,.jpg,.jpeg,.webp";

export function loadStoredView(key: string): DocsViewMode {
  const stored = localStorage.getItem(key);
  return stored === "table" ? "table" : "card";
}

export function documentStatusStyle(
  status: KnowledgeDocument["status"],
): CSSProperties {
  if (status === "ready") return { color: "#088f50", background: "#e7f8f0" };
  if (status === "failed") return { color: "#d93026", background: "#fdecec" };
  if (status === "processing") {
    return { color: "#1a73e8", background: "#e8f0fe" };
  }
  return { color: "rgba(0,0,0,0.6)", background: "rgba(0,0,0,0.04)" };
}

export function documentStatusColor(status: KnowledgeDocument["status"]) {
  if (status === "ready") return "success";
  if (status === "failed") return "error";
  if (status === "processing") return "processing";
  return "default";
}

export function fileExtensionLabel(filename: string): string {
  const ext = filename.includes(".")
    ? filename.slice(filename.lastIndexOf(".") + 1)
    : "";
  return ext.trim().toUpperCase().slice(0, 5);
}

/** Match ``<input accept>`` extension tokens (e.g. ``.pdf,.docx``). */
export function fileMatchesAccept(file: File, acceptCsv: string): boolean {
  const tokens = acceptCsv
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const name = file.name.toLowerCase();
  return tokens.some((token) =>
    token.startsWith(".") ? name.endsWith(token) : false,
  );
}

export function canManageKnowledgeBase(
  base: Pick<KnowledgeBase, "owner_user_id" | "shared">,
  user: OctopUser | null,
): boolean {
  return Boolean(
    user &&
    (user.role === "admin" ||
      (base.owner_user_id === user.id &&
        (userCan(user, "knowledge_bases") ||
          (userCan(user, "knowledge_bases_private") && !base.shared)))),
  );
}

export function isKnowledgeOwner(
  base: Pick<KnowledgeBase, "owner_user_id">,
  user: OctopUser | null,
): boolean {
  return Boolean(user && base.owner_user_id === user.id);
}

export function formatKnowledgeOwner(
  base: Pick<
    KnowledgeBase,
    "owner_display_name" | "owner_username" | "owner_user_id"
  >,
): string {
  const displayName = base.owner_display_name?.trim() || "";
  const username = base.owner_username?.trim() || "";
  return displayName || username || String(base.owner_user_id);
}

export const FOLDER_ICON_COLOR = "#d97706";

export type DocTreeNode = TreeDataNode & {
  path: string;
  isDir: boolean;
  isLoadMore?: boolean;
};
export type MoveTreeNode = TreeDataNode & { kbId: string; path: string };

export function treeLoadMoreKey(folder: string): string {
  return `__kb_tree_load_more__:${folder}`;
}

export function DocumentFormatIcon({
  filename,
  size = 14,
  className,
  isDir = false,
}: {
  filename: string;
  size?: number;
  className?: string;
  isDir?: boolean;
}) {
  const { Icon, color } = isDir
    ? { Icon: Folder, color: FOLDER_ICON_COLOR }
    : fileTreeIconSpec(filename);
  return (
    <span
      className={
        className ??
        "mt-px inline-flex size-7 shrink-0 items-center justify-center rounded-[7px]"
      }
      style={{ color, background: `${color}14` }}
      aria-hidden
    >
      <Icon size={size} strokeWidth={2} />
    </span>
  );
}

export function ReadinessRow({
  label,
  ok,
  okText,
  failText,
}: {
  label: string;
  ok: boolean;
  okText: string;
  failText: string;
}) {
  return (
    <div className="flex items-center gap-1.5 text-xs leading-[1.6]">
      <span className="min-w-18 flex-none text-muted-foreground">{label}</span>
      {ok ? (
        <Check size={13} color="var(--success)" />
      ) : (
        <X size={13} color="var(--warning)" />
      )}
      <Typography.Text type={ok ? "success" : "warning"}>
        {ok ? okText : failText}
      </Typography.Text>
    </div>
  );
}

export function MissingProviderNotice({
  stale,
  storedId,
  draftId,
  model,
  hintKey,
}: {
  stale?: string;
  storedId?: string;
  draftId?: string;
  model: string;
  hintKey:
    | "providerMissingEmbedding"
    | "providerMissingOcr"
    | "providerMissingRerank"
    | "providerMissingGraph";
}) {
  const { t } = useTranslation();
  if (stale !== "provider_not_found" || !storedId || draftId !== storedId) {
    return null;
  }
  return (
    <Alert
      type="error"
      showIcon
      style={{ marginBottom: 12 }}
      message={t(`knowledgeBases.${hintKey}`, { model: model || "—" })}
    />
  );
}

export function withMissingProviderOption(
  options: { value: string; label: string }[],
  stale: string | undefined,
  storedId: string | undefined,
  draftId: string | undefined,
  missingLabel: string,
) {
  if (stale !== "provider_not_found" || !storedId || draftId !== storedId) {
    return options;
  }
  if (options.some((option) => option.value === storedId)) return options;
  return [{ value: storedId, label: missingLabel }, ...options];
}

const MemoryAtlas = lazy(() => import("../Agent/Memory/MemoryAtlas"));
const AtomDetailDrawer = lazy(() =>
  import("../Agent/Memory/MemoryTree").then(({ AtomDetailDrawer }) => ({
    default: AtomDetailDrawer,
  })),
);

export function KnowledgeMemoryTab() {
  const { t } = useTranslation();
  const { activeAgentId, agents } = useAgent((state) => ({
    activeAgentId: state.activeAgentId,
    agents: state.agents,
  }));
  const ownedAgents = useMemo(() => ownedExperts(agents), [agents]);
  const activeAgent = ownedAgents.find((a) => a.agent_id === activeAgentId);
  const agentId = activeAgent?.agent_id ?? null;
  const [selectedAtom, setSelectedAtom] = useState<AtomItem | null>(null);
  const [atomDrawerMounted, setAtomDrawerMounted] = useState(false);
  if (selectedAtom && !atomDrawerMounted) {
    setAtomDrawerMounted(true);
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        height: "100%",
        minHeight: 0,
      }}
    >
      <div>
        <AgentSelector showTeams={false} />
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        {agentId ? (
          <MemoryAtlas
            agentId={agentId}
            version={0}
            onOpen={setSelectedAtom}
            query=""
            type=""
          />
        ) : (
          <Empty description={t("memory.noAgentSelected")} />
        )}
      </div>
      {agentId && atomDrawerMounted && (
        <Suspense fallback={<Spin />}>
          <AtomDetailDrawer
            open={Boolean(selectedAtom)}
            atom={selectedAtom}
            agentId={agentId}
            onClose={() => setSelectedAtom(null)}
            readOnly
          />
        </Suspense>
      )}
    </div>
  );
}
