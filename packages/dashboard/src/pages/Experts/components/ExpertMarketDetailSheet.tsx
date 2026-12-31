import {
  Button,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Spin,
  Tag,
} from "@octop/ui";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MarketExpert } from "@/api/modules/expertMarket";
import Markdown from "@/components/Markdown/LazyMarkdown";
import { iconForName } from "@/components/iconForName";
import { pastelIconBackground } from "@/utils/pastelIconBackground";
import type { parseWorkflowFrontmatterMeta } from "@/utils/markdown";
import {
  marketDescOf,
  marketLabelOf,
  marketPromptText,
  marketTaskExampleTexts,
} from "./ExpertMarketCard";

const MARKET_SECTION_TITLE_CLASS =
  "mb-2 text-[11px] font-semibold tracking-[0.06em] uppercase text-muted-foreground";
const MARKET_WORKFLOW_PREVIEW_CLASS =
  "max-h-90 min-h-30 overflow-auto rounded-md border border-border bg-muted px-4 py-3.5 text-foreground";
const MARKET_WORKFLOW_EMPTY_CLASS =
  "text-[13px] leading-[1.6] text-muted-foreground";

export function ExpertMarketDetailSheet({
  selected,
  lang,
  detailLoading,
  installed,
  workflowDoc,
  onClose,
  onOpenCreate,
}: {
  selected: MarketExpert | null;
  lang: "zh" | "en";
  detailLoading: boolean;
  installed: boolean;
  workflowDoc: {
    body: string;
    meta: ReturnType<typeof parseWorkflowFrontmatterMeta>;
  };
  onClose: () => void;
  onOpenCreate: (expert: MarketExpert) => void;
}) {
  const { t } = useTranslation();
  const selectedTaskExamples = selected
    ? marketTaskExampleTexts(selected, lang)
    : [];

  return (
    <Sheet
      open={!!selected}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 560, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {selected ? marketLabelOf(selected, lang) : ""}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          {selected && (
            <div className="flex min-w-0 flex-col gap-4.5">
              <p className="m-0 text-sm leading-[1.7] wrap-break-word text-muted-foreground">
                {marketDescOf(selected, lang) ||
                  t("experts.noMarketDescription")}
              </p>
              <div>
                <div className={MARKET_SECTION_TITLE_CLASS}>
                  {t("experts.marketQuickPrompts")}
                </div>
                {detailLoading ? (
                  <Spin size="small" />
                ) : selected.quick_prompts &&
                  selected.quick_prompts.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    {selected.quick_prompts.map((card, idx) => (
                      <div
                        key={`${marketPromptText(card, lang, "title")}-${idx}`}
                        className="flex min-w-0 items-start gap-2.5 rounded-md border border-border bg-muted px-3 py-2.5"
                      >
                        <div
                          className="flex size-7 shrink-0 items-center justify-center rounded-[8px] text-[rgba(15,23,42,0.62)] dark:text-[rgba(15,23,42,0.72)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]"
                          style={{
                            background: pastelIconBackground(card.color, idx),
                          }}
                        >
                          {iconForName(card.icon_name || "zap", 16)}
                        </div>
                        <div>
                          <div className="truncate text-[13px] leading-[1.4] font-semibold text-foreground">
                            {marketPromptText(card, lang, "title")}
                          </div>
                          <div className="mt-0.5 line-clamp-2 overflow-hidden text-xs leading-[1.45] wrap-break-word text-muted-foreground">
                            {marketPromptText(card, lang, "description")}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className={MARKET_WORKFLOW_PREVIEW_CLASS}>
                    {t("experts.marketQuickPromptsEmpty")}
                  </div>
                )}
              </div>
              <div>
                <div className={MARKET_SECTION_TITLE_CLASS}>
                  {t("experts.marketTaskExamples")}
                </div>
                {detailLoading ? (
                  <Spin size="small" />
                ) : selectedTaskExamples.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    {selectedTaskExamples.map((text, idx) => (
                      <div
                        key={`${text}-${idx}`}
                        className="line-clamp-2 overflow-hidden rounded-md border border-border bg-muted px-3 py-2.5 text-left text-xs leading-[1.45] text-muted-foreground"
                        title={text}
                      >
                        {text}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className={MARKET_WORKFLOW_EMPTY_CLASS}>
                    {t("experts.marketTaskExamplesEmpty")}
                  </div>
                )}
              </div>
              <div>
                <div className={MARKET_SECTION_TITLE_CLASS}>
                  {t("experts.marketWorkflowPrompt")}
                </div>
                {detailLoading ? (
                  <div className={MARKET_WORKFLOW_PREVIEW_CLASS}>
                    <Spin size="small" />
                  </div>
                ) : workflowDoc.body ||
                  workflowDoc.meta.version ||
                  workflowDoc.meta.children.length > 0 ? (
                  <div className="flex min-w-0 flex-col gap-2.5">
                    {(workflowDoc.meta.displayName ||
                      workflowDoc.meta.version ||
                      workflowDoc.meta.packageType ||
                      workflowDoc.meta.children.length > 0) && (
                      <div className="rounded-md border border-border bg-muted px-3.5 py-3">
                        <div className="mb-2 text-[11px] font-semibold tracking-[0.04em] text-muted-foreground">
                          {t("experts.marketWorkflowMeta")}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {workflowDoc.meta.displayName && (
                            <Tag bordered={false}>
                              {workflowDoc.meta.displayName}
                            </Tag>
                          )}
                          {workflowDoc.meta.version && (
                            <Tag bordered={false}>
                              {t("experts.marketWorkflowVersion", {
                                version: workflowDoc.meta.version,
                              })}
                            </Tag>
                          )}
                          {workflowDoc.meta.packageType && (
                            <Tag bordered={false}>
                              {workflowDoc.meta.packageType}
                            </Tag>
                          )}
                        </div>
                        {workflowDoc.meta.children.length > 0 && (
                          <div className="mt-2.5">
                            <div className="mb-1.5 text-xs text-muted-foreground">
                              {t("experts.marketWorkflowChildren")}
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {workflowDoc.meta.children.map((slug) => (
                                <Tag key={slug}>{slug}</Tag>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {workflowDoc.body ? (
                      <div className={MARKET_WORKFLOW_PREVIEW_CLASS}>
                        <Markdown
                          content={workflowDoc.body}
                          className="octop-expert-workflow-markdown"
                        />
                      </div>
                    ) : (
                      <div className={MARKET_WORKFLOW_PREVIEW_CLASS}>
                        <span className={MARKET_WORKFLOW_EMPTY_CLASS}>
                          {t("experts.marketWorkflowEmpty")}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className={MARKET_WORKFLOW_PREVIEW_CLASS}>
                    <span className={MARKET_WORKFLOW_EMPTY_CLASS}>
                      {t("experts.marketWorkflowEmpty")}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        {selected ? (
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button
              type="primary"
              size="large"
              block
              icon={<Download size={14} />}
              onClick={() => onOpenCreate(selected)}
            >
              {installed
                ? t("experts.createAgainFromMarket")
                : t("experts.createFromMarket")}
            </Button>
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
