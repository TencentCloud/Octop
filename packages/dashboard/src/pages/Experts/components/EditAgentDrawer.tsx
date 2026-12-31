import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Button,
} from "@octop/ui";
import EditExpertDrawerTitle from "./EditExpertDrawerTitle";
import { expertDrawerWidth } from "./expertDrawer/expertDrawerWidth";
import { ED_DRAWER_CLASS } from "./expertDrawer/expertDrawerStyles";
import {
  EditAgentDrawerProps,
  EditAgentDrawerBodyProps,
} from "./editAgentDrawerShared";
import { useEditAgentDrawerState } from "./useEditAgentDrawerState";
import { useEditAgentDrawerActions } from "./useEditAgentDrawerActions";
import { EditAgentDrawerPanels } from "./EditAgentDrawerPanels";

function EditAgentDrawerBody(props: EditAgentDrawerBodyProps) {
  const state = useEditAgentDrawerState(props);
  const actions = useEditAgentDrawerActions(state);
  return <EditAgentDrawerPanels kbPage={{ ...state, ...actions }} />;
}

export default function EditAgentDrawer({
  focusCompact,
  open,
  agent,
  onClose,
  onSaved,
}: EditAgentDrawerProps) {
  const { t } = useTranslation();
  const saveRef = useRef<(() => Promise<void>) | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSaveReady = useCallback((save: () => Promise<void>) => {
    saveRef.current = save;
  }, []);

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className={`${ED_DRAWER_CLASS} sm:max-w-none`}
        style={{ width: expertDrawerWidth, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            <EditExpertDrawerTitle agent={agent} />
          </SheetTitle>
        </SheetHeader>
        <div className="octop-drawer-body min-h-0 flex-1 overflow-y-auto text-sm">
          {open && agent ? (
            <EditAgentDrawerBody
              focusCompact={focusCompact}
              agent={agent}
              onClose={onClose}
              onSaved={onSaved}
              onSaveReady={handleSaveReady}
              onSavingChange={setSaving}
            />
          ) : null}
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            type="primary"
            loading={saving}
            onClick={() => void saveRef.current?.()}
          >
            {saving ? t("experts.savingInProgress") : t("common.save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
