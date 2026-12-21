import { Tabs } from "antd";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import TabLabel, { type TabIcon } from "./index";
import styles from "./index.module.less";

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
      className={cx(styles.tabBar, plain && styles.tabBarPlainAnt)}
      activeKey={activeKey}
      onChange={(key) => onChange(key as T)}
      items={tabs.map((tab) => ({
        key: tab.key,
        label: <TabLabel icon={tab.icon}>{t(tab.labelKey)}</TabLabel>,
      }))}
    />
  );
}
