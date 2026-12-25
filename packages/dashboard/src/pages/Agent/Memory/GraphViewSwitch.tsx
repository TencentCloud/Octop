import { Layers, List } from "lucide-react";
import { useTranslation } from "react-i18next";
import { memoryFocusStyles as styles } from "./memoryFocusStyles";

export type TreeView = "atlas" | "list";
export function GraphViewSwitch({
  view,
  onChange,
}: {
  view: TreeView;
  onChange: (view: TreeView) => void;
}) {
  const { t } = useTranslation();
  const options = [
    ["atlas", Layers, t("memory.atlas.view", "全景")],
    ["list", List, t("memory.topicGraph.list", "列表")],
  ] as const;
  return (
    <div
      className={styles.switcher}
      role="group"
      aria-label={t("memory.topicGraph.view", "记忆树视图")}
    >
      {options.map(([value, Icon, name]) => (
        <button
          type="button"
          key={value}
          aria-pressed={view === value}
          onClick={() => {
            if (value !== view) onChange(value);
          }}
        >
          <Icon size={14} aria-hidden />
          {name}
        </button>
      ))}
    </div>
  );
}
