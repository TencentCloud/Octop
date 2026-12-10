import { useId, type ReactNode } from "react";

export default function ExpertDrawerSection({
  id,
  title,
  action,
  compact = false,
  children,
}: {
  id?: string;
  title?: ReactNode;
  action?: ReactNode;
  /** Less top rhythm — for trailing blocks (More settings) that follow content. */
  compact?: boolean;
  children: ReactNode;
}) {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const anchorId = id || `ed-section-${reactId}`;

  return (
    <section
      id={anchorId}
      className={
        compact
          ? "px-6 not-first:mt-0 not-first:pt-2"
          : "px-6 not-first:mt-1 not-first:pt-4"
      }
    >
      {title ? (
        <h4 className="m-0 mb-[var(--ed-space-title,12px)] text-[length:var(--ed-fs-body,14px)] font-semibold text-foreground">
          {title}
        </h4>
      ) : null}
      {action ? <div className="mb-2">{action}</div> : null}
      <div className="flex min-w-0 flex-col gap-[var(--ed-space-field,16px)] [&>.flex]:gap-2 [&>.flex]:py-0 [&>.relative>.flex]:gap-2 [&>.relative>.flex]:py-0">
        {children}
      </div>
    </section>
  );
}
