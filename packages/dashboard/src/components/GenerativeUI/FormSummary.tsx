import { useContext, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, ClipboardCheck, FileText } from "lucide-react";
import { z } from "zod";
import type { UserContentProps } from "./index";
import type { Message } from "./Workspace";
import { GenerativeContext } from "./Context";
import { splitViews } from "./blocks";
import { lookup, surfaceHeading, type Surface } from "./surface";
import { resolveRevision } from "./revisions";

const submission = z.strictObject({
  version: z.literal("1.0"),
  action: z.strictObject({
    name: z.string(),
    surfaceId: z.string(),
    sourceComponentId: z.string(),
    timestamp: z.iso.datetime({ offset: true }).optional(),
    context: z.record(z.string(), z.unknown()),
  }),
});
export type Action = z.infer<typeof submission>["action"];

// Resolve labels against the original form, keeping the values from the submission.
function findSubmission(
  messages: readonly Message[],
  id: string,
  content: string,
) {
  const index = messages.findIndex((m) => m.id === id);
  if (index < 1) return;
  try {
    const { action } = submission.parse(JSON.parse(content));
    const prior = messages.slice(Math.max(0, index - 25), index);
    for (let i = prior.length - 1; i >= 0; i--) {
      const message = prior[i];
      if (message.role !== "assistant" || !message.content.includes("a2ui"))
        continue;
      for (const block of splitViews(message.content, false)) {
        if (block.kind !== "a2ui") continue;
        const surface = resolveRevision(
          block.source,
          false,
          prior,
          message.id,
        ).surface;
        if (surface?.id !== action.surfaceId) continue;
        const button = surface.nodes.get(action.sourceComponentId);
        if (
          button?.component === "Button" &&
          button.action.event.name === action.name
        ) {
          return { surface, action };
        }
      }
    }
  } catch {
    // Ordinary JSON examples and unsupported views stay plain chat text.
  }
}

export default function FormReply({ id, content, children }: UserContentProps) {
  const messages = useContext(GenerativeContext)?.messages;
  const submitted = messages && findSubmission(messages, id, content);
  if (!submitted) return children();
  return <FormSummary {...submitted} wire={content} renderReceipt={children} />;
}

export function FormSummary({
  surface,
  action,
  wire,
  children,
  renderReceipt,
}: {
  surface: Surface;
  action: Action;
  wire: string;
  children?: ReactNode;
  renderReceipt?: UserContentProps["children"];
}) {
  const { t } = useTranslation();
  const button = surface.nodes.get(action.sourceComponentId);
  const event =
    button?.component === "Button" ? button.action.event : undefined;
  const caption =
    button?.component === "Button"
      ? surface.nodes.get(button.child)
      : undefined;
  const nodes = Array.from(surface.nodes.values());
  const label = (v: unknown) => {
    const text = lookup(surface.model, v);
    return typeof text === "string" ? text.trim() : "";
  };
  const formTitle = surfaceHeading(surface);
  const buttonLabel = caption?.component === "Text" && label(caption.text);
  const heading = formTitle || buttonLabel || t("genui.formReply");
  const multipleActions =
    nodes.filter((n) => n.component === "Button").length > 1;
  const title =
    multipleActions && formTitle && buttonLabel
      ? heading + " · " + buttonLabel
      : heading;
  const fields = Object.entries(action.context).map(([key, value]) => {
    const binding = event?.context?.[key];
    const field =
      typeof binding === "object"
        ? nodes.find(
            (n) =>
              "value" in n &&
              typeof n.value === "object" &&
              "path" in n.value &&
              n.value.path === binding.path &&
              "label" in n,
          )
        : undefined;
    const fieldLabel = field && "label" in field && label(field.label);
    function format(v: unknown): string {
      if (typeof v === "boolean") return t(v ? "genui.yes" : "genui.no");
      if (v == null || v === "") return t("genui.emptyField");
      if (typeof v === "string" && field && "options" in field) {
        const choice = field.options.find((o) => o.value === v);
        if (choice) return label(choice.label) || v;
      }
      return typeof v === "string" ? v : JSON.stringify(v);
    }
    return {
      key,
      label: fieldLabel || key,
      value: Array.isArray(value)
        ? value.map(format).join(t("genui.separator")) || t("genui.emptyField")
        : format(value),
    };
  });
  const Icon = children ? ClipboardCheck : FileText;
  const card = (
    <div className="@container min-w-0 whitespace-normal text-sm text-foreground wrap-anywhere">
      <div className="flex items-center gap-2 font-semibold">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span>{title}</span>
        {children && (
          <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground">
            {t("genui.formReview")}
          </span>
        )}
      </div>
      <dl className="m-0 my-3 grid max-h-64 grid-cols-1 gap-x-6 gap-y-3 overflow-auto border-y border-border/70 py-3 @2xs:grid-cols-2">
        {fields.map(({ key, label, value }) => (
          <div key={key} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="m-0 mt-0.5 font-medium whitespace-pre-wrap">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <details className="group/raw min-w-0 text-xs text-muted-foreground open:w-full">
          <summary className="flex cursor-pointer list-none items-center gap-1 py-1 hover:text-foreground">
            <ChevronRight
              className="size-3.5 group-open/raw:rotate-90"
              aria-hidden
            />
            {t("genui.details")}
          </summary>
          <pre className="my-2 max-h-40 overflow-auto rounded-md bg-background p-2 whitespace-pre-wrap">
            {wire}
          </pre>
        </details>
        {children}
      </div>
    </div>
  );
  if (!renderReceipt) return card;
  return renderReceipt({
    card: <div className="w-80 max-w-full py-1">{card}</div>,
    text: [
      title,
      ...fields.map(
        ({ label, value }) => label + t("genui.fieldSeparator") + value,
      ),
    ].join("\n"),
  });
}
