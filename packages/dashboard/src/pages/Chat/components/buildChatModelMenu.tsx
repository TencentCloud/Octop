import {
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Info,
  Route,
  Search,
} from "lucide-react";
import { Tooltip, cn } from "@octop/ui";
import { message } from "@/utils/message";
import {
  modelOptionLabel,
  modelOptionValue,
  providerDisplayLabel,
} from "@/utils/modelOptions";
import type { BuildChatInputMenusParams } from "./chatInputTypes";

export function buildChatModelMenu(outer: BuildChatInputMenusParams) {
  const reasoningMenu = outer.reasoningModelCapability ? (
    <div className="max-h-70 w-full min-w-0 overflow-y-auto p-1 group-[]/flyout:max-h-none group-[]/flyout:overflow-auto">
      <div className="flex min-h-8.5 items-center gap-1 overflow-hidden px-2 py-1.5 text-sm font-semibold text-foreground [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap">
        <button
          type="button"
          className="-ml-1.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent"
          onClick={() => outer.setReasoningModelRef(null)}
          aria-label={outer.t("common.back", "返回")}
        >
          <ChevronLeft size={16} />
        </button>
        {outer.reasoningModel ? (
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-semibold leading-tight text-foreground">
              {outer.reasoningModel.name || outer.reasoningModel.model}
            </span>
            <span className="truncate text-[11px] font-normal text-muted-foreground">
              {providerDisplayLabel(outer.reasoningModel)}
            </span>
          </div>
        ) : null}
      </div>
      {outer.reasoningModelCapability.adapter === "status_only" ? (
        <div className="flex w-full items-center justify-start gap-2 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-sm text-primary [&_span]:flex-1">
          <Brain size={16} />
          <span>{outer.t("chat.reasoningAlways", "始终推理")}</span>
          <Check size={16} />
        </div>
      ) : (
        <>
          <div className={outer.REASONING_SECTION_LABEL_CLASS}>
            {outer.t("chat.reasoningMode", "思考模式")}
          </div>
          {(outer.reasoningModelCapability.toggle
            ? (["auto", "enabled", "disabled"] as const)
            : (["auto", "enabled"] as const)
          ).map((mode) => (
            <button
              key={mode}
              type="button"
              className={cn(
                outer.REASONING_CHOICE_CLASS,
                outer.activeReasoningMode === mode &&
                  outer.REASONING_CHOICE_ACTIVE_CLASS,
              )}
              onClick={() =>
                outer.applyModelReasoningChange(
                  mode,
                  outer.activeReasoningEffort,
                )
              }
            >
              <span>{outer.reasoningModeLabel(mode)}</span>
              {outer.activeReasoningMode === mode && <Check size={16} />}
            </button>
          ))}
          {(outer.reasoningModelCapability.efforts?.length ?? 0) > 0 && (
            <>
              <div className="mx-1 mt-1.25 mb-0 h-px bg-(--border)" />
              <div className={outer.REASONING_SECTION_LABEL_CLASS}>
                {outer.t("chat.reasoningEffort", "思考强度")}
              </div>
              {outer.reasoningModelCapability.efforts?.map((effort: string) => (
                <button
                  key={effort}
                  type="button"
                  className={cn(
                    outer.REASONING_CHOICE_CLASS,
                    outer.activeReasoningEffort === effort &&
                      outer.REASONING_CHOICE_ACTIVE_CLASS,
                  )}
                  onClick={() =>
                    outer.applyModelReasoningChange(
                      outer.activeReasoningMode === "disabled"
                        ? "enabled"
                        : outer.activeReasoningMode,
                      effort,
                    )
                  }
                >
                  <span>{effort}</span>
                  {outer.activeReasoningEffort === effort && (
                    <Check size={16} />
                  )}
                </button>
              ))}
            </>
          )}
        </>
      )}
    </div>
  ) : null;

  return (
    <div className="flex w-90 max-w-[min(360px,calc(100vw-32px))] items-stretch p-1 group-[]/flyout:box-border group-[]/flyout:flex-col group-[]/flyout:max-w-[min(360px,calc(100vw-48px))] group-[]/flyout:p-0">
      {!reasoningMenu && (
        <div className="flex w-full min-w-0 flex-col group-[]/flyout:min-h-0">
          <div className="group/search relative mx-1.5 mt-1.5 mb-0.5 group-[]/flyout:shrink-0">
            <input
              type="search"
              className="box-border h-8 w-full rounded-lg border border-input bg-popover pr-2.5 pl-[30px] text-[13px] leading-[1.4] text-foreground transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground hover:not-focus:border-(--border-strong) focus:border-primary/40 focus:ring-2 focus:ring-primary/12"
              placeholder={outer.t("chat.modelPickerSearch", "Search models")}
              value={outer.modelQuery}
              onChange={(event) => outer.setModelQuery(event.target.value)}
            />
            <Search
              size={14}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground transition-colors duration-150 group-focus-within/search:text-foreground/80"
              aria-hidden
            />
          </div>
          <div className="flex max-h-70 w-full min-w-0 flex-col gap-0.5 overflow-y-auto pt-1.5 pb-0.5 group-[]/flyout:min-h-0 group-[]/flyout:max-h-none group-[]/flyout:flex-1">
            {outer.showAutoModel ? (
              <button
                type="button"
                className={cn(
                  "relative flex w-full cursor-pointer select-none flex-col items-start gap-0.5 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                  !outer.selectedModel &&
                    "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] text-primary hover:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]",
                )}
                onClick={() => {
                  outer.modelChange?.(null);
                  outer.closePlusMenu();
                }}
              >
                <span className="flex items-center gap-2">
                  <Route size={16} aria-hidden />
                  <span
                    className={cn(
                      "min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-medium text-foreground group-[]/flyout:[word-break:normal]",
                      !outer.selectedModel && "text-primary",
                    )}
                  >
                    {outer.autoLabel}
                  </span>
                </span>
                <span className="pl-6 text-[11px] text-muted-foreground">
                  {outer.autoHint}
                </span>
              </button>
            ) : null}
            {outer.groupedFilteredModels.map((group) => (
              <div
                key={group.key}
                className="flex flex-col gap-0.5 pt-1.5 first:pt-0.5"
                role="group"
                aria-label={group.providerLabel}
              >
                <div className="sticky top-0 z-10 flex items-center gap-1.5 bg-popover px-2 py-1 text-[11px] font-medium text-muted-foreground">
                  <img
                    src={outer.resolveModelLogo(group)}
                    alt=""
                    className="size-3.5 shrink-0 rounded-[3px] object-contain"
                  />
                  <span className="truncate">{group.providerLabel}</span>
                </div>
                {group.models.map((model) => {
                  const value = modelOptionValue(model);
                  const active = outer.selectedModel === value;
                  const capability = model.reasoning_config;
                  const summary = outer.reasoningSummary(model, active);
                  const modelDisplayName = model.name || model.model;
                  return (
                    <div
                      key={value}
                      className={cn(
                        "flex w-full items-stretch rounded-lg transition-colors hover:bg-accent focus-within:bg-accent",
                        active &&
                          "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] text-primary hover:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]",
                      )}
                    >
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent py-1.5 pr-1.5 pl-6 text-left text-sm outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                        onClick={() => {
                          outer.modelChange?.(active ? null : value);
                          outer.closePlusMenu();
                        }}
                      >
                        <Tooltip
                          title={modelOptionLabel(model)}
                          mouseEnterDelay={0.4}
                          placement="top"
                        >
                          <span
                            className={cn(
                              "min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-medium text-foreground group-[]/flyout:[word-break:normal]",
                              active && "text-primary",
                            )}
                          >
                            {modelDisplayName}
                          </span>
                        </Tooltip>
                      </button>
                      {capability && outer.onReasoningChange && (
                        <button
                          type="button"
                          className="inline-flex max-w-29 shrink-0 cursor-pointer items-center justify-end gap-1 border-0 bg-transparent py-2 pr-2 pl-1 text-[11px] text-muted-foreground hover:text-primary focus-visible:rounded-[6px] focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap"
                          onClick={() => outer.openModelReasoning(value)}
                          aria-label={`${modelOptionLabel(model)} ${outer.t(
                            "chat.reasoningMode",
                            "思考模式",
                          )}`}
                        >
                          <Brain size={14} />
                          {summary && <span>{summary}</span>}
                          {capability.adapter !== "status_only" && (
                            <ChevronRight size={15} />
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            {!outer.showAutoModel &&
            outer.groupedFilteredModels.length === 0 ? (
              <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">
                {outer.t("chat.modelPickerEmpty", "No matching models")}
              </div>
            ) : null}
          </div>
          <div className="my-1 h-px w-full bg-(--border) group-[]/flyout:shrink-0" />
          <button
            type="button"
            className={cn(
              "flex w-full cursor-pointer select-none items-center justify-center gap-1.5 rounded-lg border-0 bg-transparent px-2 py-1.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring group-[]/flyout:shrink-0",
              outer.remoteManaged &&
                "cursor-default text-muted-foreground hover:bg-transparent hover:text-muted-foreground",
            )}
            onClick={() => {
              if (outer.remoteManaged) {
                message.info(outer.t("chat.remoteExpert.manageToast"));
                return;
              }
              outer.closePlusMenu();
              outer.navigate("/admin/models");
            }}
          >
            {outer.remoteManaged ? (
              <Info size={15} aria-hidden />
            ) : (
              <Cpu size={15} aria-hidden />
            )}
            <span>
              {outer.remoteManaged
                ? outer.t("chat.remoteExpert.manageOnPeer")
                : outer.t("chat.modelPickerManage")}
            </span>
          </button>
        </div>
      )}
      {reasoningMenu}
    </div>
  );
}
