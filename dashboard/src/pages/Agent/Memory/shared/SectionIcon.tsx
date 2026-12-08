import type { LucideIcon } from "lucide-react";
import styles from "./SectionIcon.module.less";

export default function SectionIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className={styles.tile} aria-hidden="true">
      <Icon size={18} />
    </span>
  );
}
