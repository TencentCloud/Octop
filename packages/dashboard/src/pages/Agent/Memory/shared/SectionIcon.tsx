import type { LucideIcon } from "lucide-react";
const styles = {
  tile: "box-border inline-flex size-[34px] shrink-0 items-center justify-center rounded-[9px] bg-[var(--fn-color-brand-bg)] text-[var(--fn-text-brand)]",
};

export default function SectionIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className={styles.tile} aria-hidden="true">
      <Icon size={18} />
    </span>
  );
}
