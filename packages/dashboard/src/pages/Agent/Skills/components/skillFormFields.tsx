import type { Dispatch, SetStateAction } from "react";
import { Form, Input, Button, Segmented } from "@/ui";
import type { FormInstance } from "@/ui";
import { MinusCircle, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import EmojiPicker from "../../../../components/EmojiPicker";
import { TextAssistBar } from "../../../../components/TextAssistBar";
import { DEFAULT_SKILL_EMOJI } from "../skillMarkdown";
import type { SkillFormValues } from "./skillFormModel";

export const TEXT_ASSIST_FIELD_CLASS = "mb-1!";

export function SkillPresentationFields({
  form,
  fieldsEditable,
  presentationLocale,
  setPresentationLocale,
}: {
  form: FormInstance<SkillFormValues>;
  fieldsEditable: boolean;
  presentationLocale: "zh" | "en";
  setPresentationLocale: Dispatch<SetStateAction<"zh" | "en">>;
}) {
  const { t } = useTranslation();
  const skillAssistName = () => {
    const name = String(form.getFieldValue("name") ?? "").trim();
    const labelZh = String(form.getFieldValue("labelZh") ?? "").trim();
    const labelEn = String(form.getFieldValue("labelEn") ?? "").trim();
    return name || labelZh || labelEn;
  };
  return (
    <div className="mb-2 flex flex-col gap-1 rounded-md border border-border bg-background px-3.5 py-3">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13px] font-semibold text-foreground">
            {t("skills.presentationSection")}
          </span>
          <span className="text-xs leading-[1.45] text-muted-foreground">
            {t("skills.presentationHint")}
          </span>
        </div>
        <Segmented
          size="small"
          value={presentationLocale}
          onChange={(value) => setPresentationLocale(value as "zh" | "en")}
          options={[
            { value: "zh", label: t("skills.presentationTabZh") },
            { value: "en", label: t("skills.presentationTabEn") },
          ]}
        />
      </div>
      <div className={presentationLocale === "zh" ? undefined : "hidden"}>
        <Form.Item
          name="labelZh"
          label={t("skills.presentationDisplayName")}
          className={fieldsEditable ? TEXT_ASSIST_FIELD_CLASS : undefined}
        >
          <Input
            placeholder={t("skills.displayNameZhPlaceholder")}
            disabled={!fieldsEditable}
          />
        </Form.Item>
        {fieldsEditable ? (
          <TextAssistBar
            kind="skill.label_zh"
            getName={skillAssistName}
            getText={() => String(form.getFieldValue("labelZh") ?? "")}
            onApply={(text) => form.setFieldsValue({ labelZh: text })}
          />
        ) : null}
        <Form.Item
          name="summaryZh"
          label={t("skills.presentationSummary")}
          className={fieldsEditable ? TEXT_ASSIST_FIELD_CLASS : undefined}
        >
          <Input.TextArea
            placeholder={t("skills.displaySummaryZhPlaceholder")}
            autoSize={{ minRows: 2, maxRows: 3 }}
            disabled={!fieldsEditable}
          />
        </Form.Item>
        {fieldsEditable ? (
          <TextAssistBar
            kind="skill.summary_zh"
            getName={skillAssistName}
            getText={() => String(form.getFieldValue("summaryZh") ?? "")}
            onApply={(text) => form.setFieldsValue({ summaryZh: text })}
          />
        ) : null}
      </div>
      <div className={presentationLocale === "en" ? undefined : "hidden"}>
        <Form.Item
          name="labelEn"
          label={t("skills.presentationDisplayName")}
          className={fieldsEditable ? TEXT_ASSIST_FIELD_CLASS : undefined}
        >
          <Input
            placeholder={t("skills.displayNameEnPlaceholder")}
            disabled={!fieldsEditable}
          />
        </Form.Item>
        {fieldsEditable ? (
          <TextAssistBar
            kind="skill.label_en"
            getName={skillAssistName}
            getText={() => String(form.getFieldValue("labelEn") ?? "")}
            onApply={(text) => form.setFieldsValue({ labelEn: text })}
          />
        ) : null}
        <Form.Item
          name="summaryEn"
          label={t("skills.presentationSummary")}
          className={fieldsEditable ? TEXT_ASSIST_FIELD_CLASS : undefined}
        >
          <Input.TextArea
            placeholder={t("skills.displaySummaryEnPlaceholder")}
            autoSize={{ minRows: 2, maxRows: 3 }}
            disabled={!fieldsEditable}
          />
        </Form.Item>
        {fieldsEditable ? (
          <TextAssistBar
            kind="skill.summary_en"
            getName={skillAssistName}
            getText={() => String(form.getFieldValue("summaryEn") ?? "")}
            onApply={(text) => form.setFieldsValue({ summaryEn: text })}
          />
        ) : null}
      </div>
    </div>
  );
}

export function SkillEmojiField({ fieldsEditable }: { fieldsEditable: boolean }) {
  const { t } = useTranslation();
  return (
    <Form.Item
      name="emoji"
      label={t("skills.emojiLabel")}
      extra={fieldsEditable ? t("skills.emojiHint") : undefined}
    >
      {fieldsEditable ? (
        <EmojiPicker fallback={DEFAULT_SKILL_EMOJI} />
      ) : (
        <Input disabled />
      )}
    </Form.Item>
  );
}

export function SkillMetadataFields({
  fieldsEditable,
}: {
  fieldsEditable: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="mb-1 min-w-0">
      <Form.List name="metadata">
        {(fields, { add, remove }) => (
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-foreground">
                {t("skills.metadataLabel")}
              </span>
              {fieldsEditable ? (
                <Button
                  type="dashed"
                  size="small"
                  icon={<Plus size={14} />}
                  onClick={() => add({ key: "", value: "" })}
                >
                  {t("skills.addMetadata")}
                </Button>
              ) : null}
            </div>
            {fields.map((field) => (
              <div
                className="mb-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_32px] items-center gap-2 last:mb-0"
                key={field.key}
              >
                <Form.Item name={[field.name, "key"]}>
                  <Input
                    placeholder={t("skills.metadataKey")}
                    disabled={!fieldsEditable}
                  />
                </Form.Item>
                <Form.Item name={[field.name, "value"]}>
                  <Input
                    placeholder={t("skills.metadataValue")}
                    disabled={!fieldsEditable}
                  />
                </Form.Item>
                {fieldsEditable ? (
                  <Button
                    type="text"
                    danger
                    icon={<MinusCircle size={14} />}
                    onClick={() => remove(field.name)}
                    aria-label={t("common.delete")}
                  />
                ) : (
                  <span />
                )}
              </div>
            ))}
          </>
        )}
      </Form.List>
    </div>
  );
}
