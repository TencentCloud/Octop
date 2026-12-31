import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { Button, Tabs, TabsList, TabsTrigger } from "@octop/ui";
import { CHAT_NAV_SCOPES, type ChatNavScope } from "../utils/chatNavScope";

const NAV_SCOPE_LABELS: Record<
  ChatNavScope,
  {
    key: string;
    fallback: string;
    emptyKey: string;
    emptyFallback: string;
    hintKey: string;
    hintFallback: string;
  }
> = {
  experts: {
    key: "chat.navScopeExperts",
    fallback: "专家",
    emptyKey: "chat.navScopeEmptyExperts",
    emptyFallback: "还没有专家",
    hintKey: "chat.noAgentsHint",
    hintFallback: "从专家列表选择模板，快速创建你的第一个 AI 专家。",
  },
  teams: {
    key: "chat.navScopeTeams",
    fallback: "团队",
    emptyKey: "chat.navScopeEmptyTeams",
    emptyFallback: "还没有团队",
    hintKey: "chat.navScopeEmptyTeamsHint",
    hintFallback: "把几个专家组成团队，一起处理同一件事。",
  },
  cloud: {
    key: "chat.navScopeCloud",
    fallback: "云端",
    emptyKey: "chat.navScopeEmptyCloud",
    emptyFallback: "还没有云端协同",
    hintKey: "chat.navScopeEmptyCloudHint",
    hintFallback: "连上一台云端 Octop，这里会列出那边的专家和团队。",
  },
};

const NAV_SCOPE_CREATE: Record<
  ChatNavScope,
  { key: string; fallback: string }
> = {
  experts: { key: "chat.createExpert", fallback: "去创建专家" },
  teams: {
    key: "chat.navScopeCreateTeam",
    fallback: "创建第一个团队",
  },
  cloud: {
    key: "chat.navScopeCreateCloud",
    fallback: "添加云端协同",
  },
};

const NAV_CREATE_BUTTON: Record<
  ChatNavScope,
  { key: string; fallback: string }
> = {
  experts: { key: "chat.navCreateExpert", fallback: "创建专家" },
  teams: { key: "chat.navCreateTeam", fallback: "创建团队" },
  cloud: { key: "chat.navCreateCloud", fallback: "添加云端" },
};

/** Create action under the scope tabs. Opens a right-hand drawer. */
export function ChatNavCreateButton({
  scope,
  onCreate,
}: {
  scope: ChatNavScope;
  onCreate: () => void;
}) {
  const { t } = useTranslation();
  const action = NAV_CREATE_BUTTON[scope];
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="m-0 inline-flex h-7.5 min-w-0 flex-1 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-foreground/8 bg-foreground/4 px-2.5 py-0 text-xs leading-none font-normal text-muted-foreground shadow-none transition-[background-color,border-color,color] duration-150 hover:border-foreground/20 hover:bg-foreground/6 hover:text-foreground focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-1"
      onClick={onCreate}
    >
      <Plus size={14} strokeWidth={2} aria-hidden />
      {t(action.key, action.fallback)}
    </Button>
  );
}

/** Empty expert / team / cloud list. The action opens a drawer. */
export function ChatNavScopeEmpty({
  scope,
  onCreate,
}: {
  scope: ChatNavScope;
  onCreate: () => void;
}) {
  const { t } = useTranslation();
  const meta = NAV_SCOPE_LABELS[scope];
  const action = NAV_SCOPE_CREATE[scope];
  return (
    <div className="flex flex-col items-start gap-2 px-3 py-4">
      <p className="m-0 text-[13px] leading-[1.4] font-semibold text-muted-foreground">
        {t(meta.emptyKey, meta.emptyFallback)}
      </p>
      <p className="m-0 text-[13px] leading-normal text-muted-foreground">
        {scope === "experts"
          ? t(meta.hintKey)
          : t(meta.hintKey, meta.hintFallback)}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-1 inline-flex h-7.5 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-input bg-card px-3 text-xs leading-none font-medium text-foreground shadow-none transition-[background-color,border-color,color] duration-150 hover:border-(--border-strong) hover:bg-muted focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-1"
        onClick={onCreate}
      >
        <Plus size={13} strokeWidth={2} aria-hidden />
        {scope === "experts" ? t(action.key) : t(action.key, action.fallback)}
      </Button>
    </div>
  );
}

/** Expert / team / cloud switch under the chat nav search box. */
export default function ChatNavScopeTabs({
  value,
  onChange,
}: {
  value: ChatNavScope;
  onChange: (scope: ChatNavScope) => void;
}) {
  const { t } = useTranslation();
  return (
    <Tabs
      value={value}
      onValueChange={(next) => onChange(next as ChatNavScope)}
      className="m-0 block min-w-0 flex-1 shrink-0"
    >
      <TabsList className="grid h-auto w-full grid-cols-3 gap-2 rounded-[10px] bg-foreground/4 p-0.5">
        {CHAT_NAV_SCOPES.map((scope) => {
          const meta = NAV_SCOPE_LABELS[scope];
          return (
            <TabsTrigger
              key={scope}
              value={scope}
              className="h-7 min-w-0 rounded-[8px] border-0 bg-transparent px-1.5 text-xs leading-7 font-normal text-muted-foreground shadow-none hover:text-foreground data-[state=active]:bg-background data-[state=active]:font-semibold data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
            >
              {t(meta.key, meta.fallback)}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </Tabs>
  );
}
