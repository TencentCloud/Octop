import { Tabs } from "@/ui";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import TabLabel, { type TabIcon } from "./index";

export interface TabBarItem<T extends string = string> {
  key: T;
  labelKey: string;
  /** Optional; page-level tabs should omit icons. */
  icon?: TabIcon;
}

interface TabBarProps<T extends string> {
  tabs: readonly TabBarItem<T>[];
  activeKey: T;
  onChange: (key: T) => void;
  /**
   * Match Experts-style underline tabs. Also suppresses the extra
   * container border so Ant Design's nav line is the only separator.
   */
  plain?: boolean;
}

/** Underline tab bar. Overflow uses Ant Design Tabs' own more menu. */
export default function TabBar<T extends string>({
  tabs,
  activeKey,
  onChange,
  plain = false,
}: TabBarProps<T>) {
  const { t } = useTranslation();

  return (
    <Tabs
      className={cn(
        "octop-no-scrollbar flex min-w-0 shrink-0 gap-1 overflow-x-auto pb-0",
        plain ? "mb-0 [&_[data-slot=tabs-header]]:mb-3" : "mb-3.5",
      )}
      activeKey={activeKey}
      onChange={(key) => onChange(key as T)}
      items={tabs.map((tab) => ({
        key: tab.key,
        label: <TabLabel icon={tab.icon}>{t(tab.labelKey)}</TabLabel>,
      }))}
    />
  );
}
