import type { ReactElement } from "react";
import { Form } from "@/ui";

import {
  TextAssistBar,
  type TextAssistBarProps,
} from "../../../../components/TextAssistBar";

export default function ExpertTextAssistField({
  name,
  label,
  tooltip,
  kind,
  getName,
  children,
}: {
  name: "description" | "welcome_message";
  label: string;
  tooltip?: string;
  kind: TextAssistBarProps["kind"];
  getName?: () => string;
  children: ReactElement;
}) {
  const form = Form.useFormInstance();

  return (
    <div className="relative [&_.octop-form-item-label]:pe-[100px]">
      <Form.Item name={name} label={label} tooltip={tooltip}>
        {children}
      </Form.Item>
      <div className="absolute top-[-2px] end-0">
        <TextAssistBar
          compact
          kind={kind}
          getName={getName ?? (() => String(form.getFieldValue("name") ?? ""))}
          getText={() => String(form.getFieldValue(name) ?? "")}
          onApply={(text) => form.setFieldValue(name, text)}
        />
      </div>
    </div>
  );
}
