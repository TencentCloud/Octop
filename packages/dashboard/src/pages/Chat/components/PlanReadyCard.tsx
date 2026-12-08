import { useTranslation } from "react-i18next";
import { ListTodo } from "lucide-react";
import { Button, CardContent, Tray, TrayCard } from "@octop/ui";

export interface PlanReadyCardProps {
  path: string;
  onExecute: () => void;
  onKeepEditing: () => void;
}

export default function PlanReadyCard({
  path,
  onExecute,
  onKeepEditing,
}: PlanReadyCardProps) {
  const { t } = useTranslation();
  return (
    <Tray
      className="octop-blur-in box-border w-full max-w-[var(--chat-column-max,960px)]"
      data-testid="plan-ready-card"
    >
      <TrayCard className="w-full gap-0 py-0 transition-[border-color,background-color,box-shadow] duration-200 ease-[var(--octop-ease)]">
        <CardContent className="p-4">
          <div className="mb-2 flex items-center gap-2">
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-[8px] bg-[var(--info-surface)] text-info-foreground">
              <ListTodo className="size-4" />
            </span>
            <div className="text-sm font-semibold text-foreground">
              {t("chat.conversationMode.planReadyTitle")}
            </div>
          </div>
          <p className="m-0 mb-3 text-[13.5px] leading-relaxed text-muted-foreground">
            {t("chat.conversationMode.planReadyBody", { path })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={onExecute}>
              {t("chat.conversationMode.execute")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onKeepEditing}
            >
              {t("chat.conversationMode.keepEditing")}
            </Button>
          </div>
        </CardContent>
      </TrayCard>
    </Tray>
  );
}
