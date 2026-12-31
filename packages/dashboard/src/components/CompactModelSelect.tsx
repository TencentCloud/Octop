import { Form, Select } from "@octop/ui";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  buildModelSelectOptions,
  type ModelPickerOption,
} from "../utils/modelOptions";

export function ExpertCompactModel({
  models,
  focus,
}: {
  models: ModelPickerOption[];
  focus?: boolean;
}) {
  const { t } = useTranslation();
  const label = t("compactModel.expert");
  const follow = t("compactModel.session", "Follow the current conversation");
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const frame = requestAnimationFrame(() =>
      target.current?.scrollIntoView?.({ block: "center" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [focus]);

  return (
    <div ref={target}>
      <Form.Item
        label={label}
        name={["compaction", "model"]}
        getValueProps={(value) => ({ value: value ?? "" })}
      >
        <Select
          aria-label={label}
          autoFocus={focus}
          showSearch
          optionFilterProp="label"
          placeholder={follow}
          options={buildModelSelectOptions(models, follow)}
        />
      </Form.Item>
    </div>
  );
}
