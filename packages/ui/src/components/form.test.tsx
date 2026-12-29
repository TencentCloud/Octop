import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it } from "vitest";

import { Form } from "./form";
import { Input } from "./input";
import { Switch } from "./controls";

describe("Form initialValues seeding", () => {
  it("preserves values set before a delayed mount while seeding unset defaults", () => {
    let formRef:
      | ReturnType<typeof Form.useForm<{ name: string; enabled: boolean }>>[0]
      | null = null;

    function Harness({ mounted }: { mounted: boolean }) {
      const [form] = Form.useForm<{ name: string; enabled: boolean }>();
      formRef = form;
      useEffect(() => {
        form.setFieldsValue({ name: "Digest" });
      }, [form]);
      if (!mounted) return null;
      return (
        <Form form={form} initialValues={{ name: "", enabled: true }}>
          <Form.Item name="name" label="Name">
            <Input />
          </Form.Item>
          <Form.Item name="enabled" label="Enabled" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      );
    }

    const { rerender } = render(<Harness mounted={false} />);
    rerender(<Harness mounted />);

    expect(screen.getByDisplayValue("Digest")).toBeInTheDocument();
    expect(formRef!.getFieldValue("enabled")).toBe(true);

    act(() => {
      formRef!.resetFields();
    });
    expect(formRef!.getFieldValue("name")).toBe("");
    expect(formRef!.getFieldValue("enabled")).toBe(true);
  });
});

describe("Form.Item shouldUpdate", () => {
  it("renders as a standalone layout item without a Form", () => {
    render(
      <Form.Item label="Filename" htmlFor="filename">
        <Input id="filename" />
      </Form.Item>,
    );
    expect(screen.getByLabelText("Filename")).toBeInTheDocument();
  });

  it("re-renders dependent fields when a sibling switch changes", () => {
    function Harness() {
      const [form] = Form.useForm<{ limit: boolean; amount?: number }>();
      return (
        <Form form={form} initialValues={{ limit: false }}>
          <Form.Item name="limit" label="Limit" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prev, cur) => prev.limit !== cur.limit}
          >
            {({ getFieldValue }) =>
              getFieldValue("limit") ? (
                <Form.Item name="amount" label="Amount">
                  <Input />
                </Form.Item>
              ) : null
            }
          </Form.Item>
        </Form>
      );
    }

    render(<Harness />);
    expect(screen.queryByLabelText("Amount")).toBeNull();
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByLabelText("Amount")).toBeInTheDocument();
  });
});
