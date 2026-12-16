import type { LucideIcon } from "lucide-react";
const styles = {
  tile: "box-border inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-secondary text-foreground/80",
};

export default function SectionIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className={styles.tile} aria-hidden="true">
      <Icon size={16} strokeWidth={1.85} />
    </span>
  );
}
