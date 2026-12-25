export const memorySettingsStyles = {
  settingsPage: "flex w-full min-w-0 flex-col gap-4 pb-6",
  sharingBody:
    "grid grid-cols-[minmax(0,1fr)] gap-4 before:hidden after:hidden [&>.overrideHeader]:border-b [&>.overrideHeader]:border-[var(--fn-border-secondary)] [&>.overrideHeader]:pb-3.5 [&_.settingIdentity]:flex-[1_1_260px] [&_.settingIdentity]:[overflow-wrap:anywhere]",
  settingCard:
    "rounded-[14px] border border-border bg-card shadow-[var(--shadow-surface)] [&_[data-slot=card-content]]:p-5 @max-[621px]/memory:[&_[data-slot=card-content]]:p-4",
  advancedSettings:
    "rounded-[14px] border border-border bg-card shadow-[var(--shadow-surface)] [&>.octop-collapse-item>.octop-collapse-header]:items-center! [&>.octop-collapse-item>.octop-collapse-header]:p-5! @max-[621px]/memory:[&>.octop-collapse-item>.octop-collapse-header]:p-4! [&>.octop-collapse-item>.octop-collapse-content>.octop-collapse-content-box]:p-5! @max-[621px]/memory:[&>.octop-collapse-item>.octop-collapse-content>.octop-collapse-content-box]:p-4! [&_.strategyFields]:mt-0",
  callParameterDetail: "w-full max-w-[720px]",
  settingRow: "flex items-center justify-between gap-3 max-[767px]:items-start",
  sectionHeading: "flex items-center gap-3",
  settingIdentity: "flex min-w-0 items-center gap-3",
  settingTitle:
    "m-0 text-sm leading-[1.4] font-semibold text-[var(--fn-text-primary)]",
  settingDescription:
    "mt-[3px] text-xs leading-normal text-[var(--fn-text-tertiary)]",
  switchBlock:
    "flex shrink-0 items-center gap-2.5 max-[767px]:flex-col-reverse max-[767px]:gap-1",
  statusOn: "text-xs text-[var(--mem-accent)]",
  statusOff: "text-xs text-[var(--fn-text-tertiary)]",
  memoryWarning: "mt-4",
  cardDisabled: "opacity-[0.58]",
  strategyFields:
    "mt-5 mb-0 ml-[46px] flex flex-col gap-[18px] border-0 p-0 max-[767px]:ml-0",
  radioTitle: "font-medium text-[var(--fn-text-primary)]",
  radioHint:
    "ml-2 text-xs max-[767px]:m-0 max-[767px]:mt-[3px] max-[767px]:block",
  timeControl:
    "flex items-center gap-2 text-[13px] text-[var(--fn-text-secondary)] max-[767px]:flex-wrap [&_.ant-input-number]:w-[100px]",
  saveBar:
    "flex items-center justify-between gap-4 border-t border-[var(--fn-border-primary)] pt-3.5 max-[767px]:flex-col max-[767px]:items-stretch max-[767px]:gap-2.5 [&>span]:text-xs [&>span]:text-[var(--fn-text-tertiary)]",
  unsaved: "font-medium text-[var(--mem-warn)]",
  storageSection: "flex min-w-0 flex-col gap-3.5 [&_h5]:mb-0 [&_p]:mb-0",
  storageResult:
    "flex flex-col gap-3 rounded-[10px] border border-[var(--fn-border-primary)] p-4",
  backupPath: "[overflow-wrap:anywhere]",
  clientSwitch:
    "inline-flex min-w-11 max-w-11 items-center justify-start overflow-hidden",
  codexSettings: "flex min-w-0 flex-col items-stretch gap-4 pt-2",
  codexField: "flex min-w-0 flex-col items-stretch gap-2.5",
  codexToken: "flex items-center gap-1.5 [overflow-wrap:anywhere]",
  codexSelect: "w-full",
  codexConfigure: "self-start px-0",
  codexCopy: "self-start",
  codexInstructions:
    "text-[var(--fn-text-secondary)] [&_summary]:w-fit [&_summary]:cursor-pointer [&_textarea]:mt-2 [&_textarea]:font-mono [&_textarea]:text-xs",
  codexStatus:
    "grid gap-1.5 rounded-lg border border-[var(--fn-border-primary)] p-3 [overflow-wrap:anywhere]",
  codexStatusHeading: "flex items-center justify-between",
  codexLastRun:
    "mt-1 grid gap-0.5 border-t border-[var(--fn-border-primary)] pt-2",
  overrideHeader: "flex flex-wrap items-center justify-between gap-3",
  inheritSummary:
    "flex flex-col gap-2 rounded-[10px] border border-dashed border-[var(--fn-border-primary)] bg-[var(--fn-bg-subtle,color-mix(in_srgb,var(--fn-bg-elevated)_60%,transparent))] px-3.5 py-3 text-[13px] leading-[1.55] text-[var(--fn-text-secondary)]",
  inheritRow: "flex flex-wrap items-center justify-between gap-3",
  inheritRuleBlock: "flex flex-col gap-0.5",
  inheritRuleLabel: "text-xs font-medium text-[var(--fn-text-tertiary)]",
  inheritRuleText:
    "break-words whitespace-pre-wrap text-[var(--fn-text-primary)]",
  ruleField: "flex flex-col gap-1.5",
  ruleFieldLabel: "text-[13px] font-medium text-[var(--fn-text-primary)]",
  ruleFieldHint: "text-xs leading-normal text-[var(--fn-text-tertiary)]",
  customControlsRow: "flex flex-wrap items-center gap-3",
  connectionForm:
    "max-w-[640px] [&_h4]:m-0 [&_h4]:text-sm [&_h4]:font-semibold [&>p]:mt-1.5 [&>p]:mb-4 [&>p]:text-[var(--mem-muted)] [&_label]:mb-1.5 [&_label]:block [&_details]:mt-3 [&_code]:block [&_code]:[overflow-wrap:anywhere] [&_code]:text-[var(--mem-ink)]",
  connectionInput: "flex gap-2",
  timingHelp:
    "text-xs leading-normal text-[var(--fn-text-tertiary)] [&_summary]:cursor-pointer [&_p]:mt-1.5 [&_p]:mb-0",
};
