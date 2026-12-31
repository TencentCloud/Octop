import {
  Button,
  Checkbox,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { Activity } from "lucide-react";
import { useTranslation } from "react-i18next";
import customProviderLogo from "@/assets/providers/custom-provider.svg";
import jevLogo from "@/assets/providers/jev.png";
import layaLogo from "@/assets/providers/laya.png";
import microsoftLogo from "@/assets/providers/microsoft.png";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHint,
  OctopCardIcon,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import { DrawerFields } from "./DecisionDrawerFields";
import { PRESETS, type PresetId } from "./decisionShared";
import type { ServiceDraft } from "./decisionSettingsHelpers";

const SECTION_LABEL_CLASS =
  "mt-5.5 mb-2.5 text-[13px] font-semibold text-muted-foreground";
const HOST_FLAG_CLASS =
  "mt-0.5 inline-flex h-5.5 items-center rounded-full border border-transparent px-2 text-[11px] leading-none font-semibold whitespace-nowrap";
const TASK_CARD_CLASS =
  "flex cursor-pointer flex-col items-start gap-1 rounded-lg border border-border bg-background p-3 text-left";
const TASK_CARD_ON_CLASS =
  "border-[color-mix(in_srgb,var(--primary)_55%,var(--border))] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_35%,transparent)]";

const PRESET_LOGOS: Record<PresetId, { src: string; mark: boolean }> = {
  jev: { src: jevLogo, mark: true },
  microsoft: { src: microsoftLogo, mark: false },
  laya: { src: layaLogo, mark: false },
  custom: { src: customProviderLogo, mark: false },
};

export function DecisionProviderCardGrid({
  preset,
  savedEndpoints,
  drafts,
  layaReady,
  testingId,
  choiceCopy,
  onSelectProvider,
  onOpenEditor,
  onRunTest,
}: {
  preset: PresetId;
  savedEndpoints: Record<PresetId, string>;
  drafts: Record<PresetId, ServiceDraft>;
  layaReady: boolean;
  testingId: string | null;
  choiceCopy: Record<
    PresetId,
    { name: string; host: string; blurb: string; hostTone: string }
  >;
  onSelectProvider: (id: PresetId) => void;
  onOpenEditor: (id: PresetId) => void;
  onRunTest: (id: PresetId) => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <div className={SECTION_LABEL_CLASS}>{t("models.decisionPick")}</div>
      <div className="mb-5 grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-x-3 gap-y-4 *:min-w-0 max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-3">
        {PRESETS.map((id) => {
          const copy = choiceCopy[id];
          const configured = Boolean(savedEndpoints[id]);
          const selected = preset === id;
          return (
            <OctopCard
              key={id}
              clickable
              aria-pressed={selected}
              onClick={() => onSelectProvider(id)}
            >
              <OctopCardHeader>
                <OctopCardIcon style={{ background: "transparent" }}>
                  <img
                    className={cn(
                      "block size-full object-contain",
                      PRESET_LOGOS[id].mark && "dark:invert",
                    )}
                    src={PRESET_LOGOS[id].src}
                    alt=""
                  />
                </OctopCardIcon>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>{copy.name}</OctopCardName>
                    {selected ? (
                      <OctopCardState
                        style={{
                          color: "#52c41a",
                          background: "rgba(82, 196, 26, 0.12)",
                        }}
                      >
                        {t("models.decisionInUse")}
                      </OctopCardState>
                    ) : null}
                    {id === "laya" && layaReady ? (
                      <OctopCardState
                        style={{
                          color: "#047857",
                          background: "rgba(16, 185, 129, 0.12)",
                        }}
                      >
                        {t("models.decisionServiceReady")}
                      </OctopCardState>
                    ) : null}
                    {configured && !selected ? (
                      <OctopCardState>
                        {t("models.decisionConfiguredInactive")}
                      </OctopCardState>
                    ) : null}
                  </OctopCardNameRow>
                  <span className={cn(HOST_FLAG_CLASS, copy.hostTone)}>
                    {copy.host}
                  </span>
                </OctopCardTitleBlock>
              </OctopCardHeader>
              <OctopCardDesc>{copy.blurb}</OctopCardDesc>
              <OctopCardFooter>
                <OctopCardFooterStart>
                  <OctopCardHint
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenEditor(id);
                    }}
                    style={{ cursor: "pointer" }}
                  >
                    {configured
                      ? t("models.decisionClickToEdit")
                      : t("models.decisionClickToConfigure")}
                  </OctopCardHint>
                </OctopCardFooterStart>
                {drafts[id].endpoint ? (
                  <OctopCardFooterRight>
                    <Button
                      type="text"
                      size="small"
                      className="text-muted-foreground hover:bg-transparent hover:text-muted-foreground focus:bg-transparent focus:text-muted-foreground active:bg-transparent active:text-muted-foreground dark:hover:bg-transparent"
                      aria-label={t("models.decisionTest")}
                      title={t("models.decisionTest")}
                      icon={<Activity size={15} />}
                      loading={testingId === id}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRunTest(id);
                      }}
                    />
                  </OctopCardFooterRight>
                ) : null}
              </OctopCardFooter>
            </OctopCard>
          );
        })}
      </div>
    </>
  );
}

export function DecisionScopeGrid({
  taskChecked,
  onToggle,
}: {
  taskChecked: { skills: unknown; tools: unknown; team: unknown };
  onToggle: (name: "skills" | "tools" | "team", checked: boolean) => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <div className={SECTION_LABEL_CLASS}>{t("models.decisionScope")}</div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
        {(
          [
            ["skills", "models.decisionSkills", "models.decisionSkillsDesc"],
            ["tools", "models.decisionTools", "models.decisionToolsDesc"],
            ["team", "models.decisionTeam", "models.decisionTeamDesc"],
          ] as const
        ).map(([name, titleKey, descKey]) => {
          const checked = Boolean(taskChecked[name]);
          return (
            <div
              key={name}
              className={cn(TASK_CARD_CLASS, checked && TASK_CARD_ON_CLASS)}
              role="checkbox"
              aria-checked={checked}
              onClick={() => onToggle(name, !checked)}
            >
              <span className="flex items-center gap-2">
                <Checkbox
                  checked={checked}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => onToggle(name, event.target.checked)}
                />
                <span className="text-sm font-semibold text-foreground">
                  {t(titleKey)}
                </span>
              </span>
              <span className="text-xs leading-[1.45] text-muted-foreground">
                {t(descKey)}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function DecisionEditorSheet({
  editing,
  title,
  draft,
  openRouterProviderId,
  layaActive,
  testing,
  saving,
  onClose,
  onLayaStatus,
  onPatchDraft,
  onUseSavedKey,
  onTest,
  onSave,
}: {
  editing: PresetId | null;
  title: string;
  draft: ServiceDraft | null;
  openRouterProviderId?: number;
  layaActive: boolean;
  testing: boolean;
  saving: boolean;
  onClose: () => void;
  onLayaStatus: (running: boolean) => void;
  onPatchDraft: (id: PresetId, patch: Partial<ServiceDraft>) => void;
  onUseSavedKey: (id: PresetId) => void;
  onTest: (id: PresetId) => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Sheet
      open={editing !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {title}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          {editing && draft ? (
            <DrawerFields
              preset={editing}
              endpoint={draft.endpoint}
              model={draft.model}
              apiKey={draft.apiKey}
              apiKeySet={draft.apiKeySet && !draft.apiKey}
              filledSavedKey={draft.filledSavedKey}
              openRouterProviderId={openRouterProviderId}
              layaActive={layaActive}
              onLayaStatus={(status) => onLayaStatus(status.running)}
              onEndpoint={(value) =>
                onPatchDraft(editing, { endpoint: value, edited: true })
              }
              onModel={(value) =>
                onPatchDraft(editing, { model: value, edited: true })
              }
              onApiKey={(value) =>
                onPatchDraft(editing, { apiKey: value, edited: true })
              }
              onUseSavedKey={() => onUseSavedKey(editing)}
            />
          ) : null}
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            icon={<Activity size={14} />}
            loading={testing}
            onClick={() => {
              if (editing) onTest(editing);
            }}
          >
            {t("models.decisionTest")}
          </Button>
          <Button type="primary" loading={saving} onClick={onSave}>
            {t("common.save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
