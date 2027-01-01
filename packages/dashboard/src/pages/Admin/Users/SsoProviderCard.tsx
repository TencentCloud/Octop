import type { ReactNode } from "react";
import { Collapse } from "@octop/ui";
import { SSO_KIND_BADGE_CLASS } from "./userStyles";

interface SsoProviderCardProps {
  kind: string;
  title: string;
  description: string;
  extra?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}

export default function SsoProviderCard({
  kind,
  title,
  description,
  extra,
  defaultOpen = false,
  children,
}: SsoProviderCardProps) {
  return (
    <Collapse
      data-sso-collapse=""
      className="overflow-hidden rounded-lg border border-border bg-background"
      defaultActiveKey={defaultOpen ? ["provider"] : []}
      items={[
        {
          key: "provider",
          label: (
            <div className="flex min-w-0 flex-col gap-1 pr-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className={SSO_KIND_BADGE_CLASS}>{kind}</span>
                <span className="m-0 text-sm leading-[1.35] font-semibold text-balance text-foreground">
                  {title}
                </span>
              </div>
              <span className="m-0 text-xs leading-normal text-pretty text-muted-foreground">
                {description}
              </span>
            </div>
          ),
          extra: extra ? (
            <div
              className="flex shrink-0 items-center gap-2.5 pt-0.5 max-[720px]:flex-wrap max-[720px]:justify-end"
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {extra}
            </div>
          ) : undefined,
          children,
        },
      ]}
    />
  );
}
