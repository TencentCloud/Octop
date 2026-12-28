import { Dropdown } from "@octop/ui";
import { ChevronDown, Maximize2, Minimize2, Pause, Play } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AtlasLens, AtlasScope } from "./memoryAtlasLayout";
import { memoryAtlasStyles as styles } from "./memoryAtlasStyles";

export function AtlasToolbar({
  scope,
  setScope,
  viewsOpen,
  setViewsOpen,
  lens,
  setLens,
  topicFilter,
  candidatesLoading,
  totals,
  paused,
  toggleMotion,
  full,
  setFull,
  tool,
  label,
}: {
  scope: AtlasScope;
  setScope: (scope: AtlasScope) => void;
  viewsOpen: boolean;
  setViewsOpen: (open: boolean) => void;
  lens: AtlasLens;
  setLens: (lens: AtlasLens) => void;
  topicFilter?: ReactNode;
  candidatesLoading: boolean;
  totals: { memory: number; candidate: number; conflict: number };
  paused: boolean;
  toggleMotion: () => void;
  full: boolean;
  setFull: (full: boolean) => void;
  tool: (name: string, action: () => void, icon: ReactNode) => ReactNode;
  label: (key: string, fallback: string) => string;
}) {
  const { t } = useTranslation();
  const scopeNames: Record<AtlasScope, string> = {
    memory: t("memory.tabs.library", "记忆树"),
    candidate: t("memory.atlas.layersMap.candidate", "记忆草稿"),
    conflict: t("memory.atlas.layersMap.conflict", "可能冲突"),
    all: label("combined", "记忆与草稿"),
    history: t("memory.atlas.filters.history", "记忆与全部草稿（含已处理）"),
  };
  const moreViews = label("moreViews", "更多视图");

  return (
    <div className={styles.bar}>
      <div
        className={styles.layers}
        role="group"
        aria-label={label("layers", "信息图层")}
      >
        <Dropdown
          trigger={["click"]}
          placement="bottomLeft"
          autoFocus
          open={viewsOpen}
          onOpenChange={setViewsOpen}
          menu={{
            selectable: true,
            selectedKeys: [scope],
            items: (
              ["memory", "candidate", "conflict", "all", "history"] as const
            ).map((key) => ({
              key,
              label: (
                <span className={styles.viewOption}>
                  <span>{scopeNames[key]}</span>
                  {(key === "memory" ||
                    key === "candidate" ||
                    key === "conflict") && (
                    <small>
                      {key !== "memory" && candidatesLoading
                        ? "…"
                        : totals[key]}
                    </small>
                  )}
                </span>
              ),
            })),
            onClick: ({ key }) => {
              setScope(key as AtlasScope);
              setViewsOpen(false);
            },
          }}
        >
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={viewsOpen}
            aria-label={
              scope === "memory"
                ? moreViews
                : moreViews + " · " + scopeNames[scope]
            }
          >
            {scope === "memory" ? moreViews : scopeNames[scope]}
            <ChevronDown size={13} aria-hidden />
          </button>
        </Dropdown>
        {topicFilter}
        <select
          aria-label={label("lens", "筛选线索")}
          value={lens}
          onChange={(e) => setLens(e.target.value as AtlasLens)}
        >
          <option value="">{label("lens", "筛选线索")}</option>
          {(["important", "uncertain"] as const).map((k) => (
            <option key={k} value={k}>
              {t("memory.atlas.filters." + k)}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.tools}>
        {tool(
          paused ? label("play", "播放动效") : label("pause", "暂停动效"),
          toggleMotion,
          paused ? <Play size={15} /> : <Pause size={15} />,
        )}
        {tool(
          full ? label("exit", "退出大图") : label("expand", "展开大图"),
          () => setFull(!full),
          full ? <Minimize2 size={16} /> : <Maximize2 size={16} />,
        )}
      </div>
    </div>
  );
}
