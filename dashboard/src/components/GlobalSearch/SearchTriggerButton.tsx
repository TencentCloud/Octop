import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isMacPlatform } from "../../utils/railShortcuts";
import { openGlobalSearch } from "./globalSearchSession";
import styles from "../../pages/Chat/index.module.less";

export default function SearchTriggerButton() {
  const { t } = useTranslation();
  const shortcut = isMacPlatform() ? "⌘K" : "Ctrl+K";
  return (
    <button
      type="button"
      className={styles.sessionSearchWrap}
      data-octop-no-drag
      onClick={() => openGlobalSearch()}
      aria-label={t("chat.globalSearch.open", "打开全局搜索")}
    >
      <Search size={14} className={styles.sessionSearchIcon} strokeWidth={2} />
      <span
        className={`${styles.sessionSearchInput} ${styles.sessionSearchTrigger}`}
      >
        <span className={styles.sessionSearchLabel}>
          {t("chat.globalSearch.trigger", "搜索会话或文件")}
        </span>
        <span aria-hidden className={styles.sessionSearchShortcut}>
          {shortcut}
        </span>
      </span>
    </button>
  );
}
