/* eslint-disable @typescript-eslint/no-explicit-any */
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import {
  useForm as useRHForm,
  type FieldValues,
  type RegisterOptions,
  type UseFormReturn,
} from "react-hook-form";

/* -------------------------------------------------------------------------- */
/*                                    types                                   */
/* -------------------------------------------------------------------------- */

export type NamePath = string | number | Array<string | number>;

export interface FormRule {
  required?: boolean;
  message?: string;
  min?: number;
  max?: number;
  len?: number;
  pattern?: RegExp;
  type?:
    | "string"
    | "number"
    | "integer"
    | "email"
    | "url"
    | "array"
    | "boolean"
    | "date"
    | "any";
  enum?: unknown[];
  whitespace?: boolean;
  transform?: (value: unknown) => unknown;
  validator?: (
    rule: FormRule,
    value: any,
    callback?: (error?: string) => void,
  ) => Promise<void | unknown> | void | unknown;
  validateTrigger?: string | string[];
  warningOnly?: boolean;
  messageVariables?: Record<string, unknown>;
  validateFirst?: boolean;
  [key: string]: any;
}

export type Rule = FormRule;

export interface FieldError {
  name: NamePath;
  errors: string[];
}

export interface FormInstance<Values = any> {
  getFieldValue: (name: NamePath) => any;
  getFieldsValue: (allValues?: boolean | NamePath[]) => Values;
  setFieldValue: (name: NamePath, value: unknown) => void;
  setFieldsValue: (values: Partial<Values> | Record<string, unknown>) => void;
  resetFields: (names?: NamePath[]) => void;
  validateFields: (names?: NamePath[]) => Promise<Values>;
  submit: () => void;
  setFields: (
    fields: Array<{ name: NamePath; value?: unknown; errors?: string[] }>,
  ) => void;
  getFieldError: (name: NamePath) => string[];
  getFieldsError: (
    names?: NamePath[],
  ) => Array<{ name: string[]; errors: string[] }>;
  isFieldTouched: (name: NamePath) => boolean;
  isFieldsTouched: (names?: NamePath[]) => boolean;
  scrollToField: (name: NamePath) => void;
  getInternalForm?: () => UseFormReturn<FieldValues>;
}

export type AnyForm = UseFormReturn<FieldValues>;

/**
 * `form.submit()` must behave like a native submit: validate, then hand the
 * values to the owning `<Form onFinish>`. The instance has no idea which Form
 * renders it, so the Form registers its handlers here.
 */
export const submitHooks = new WeakMap<
  object,
  {
    onFinish?: (values: any) => void;
    onFinishFailed?: (info: any) => void;
  }
>();

/**
 * antd field names may be a `NamePath[]` (`["compaction", "ratio"]`), but
 * react-hook-form's `Controller` requires a dot-path string — it calls
 * `name.split(…)` internally, so handing it an array crashes.
 */
export function toRHName(name: NamePath): string {
  return Array.isArray(name) ? name.map(String).join(".") : String(name);
}

export function toPath(name: NamePath): string[] {
  return (Array.isArray(name) ? name : [name]).map(String);
}

export function readValue(source: unknown, name: NamePath): unknown {
  let current: unknown = source;
  for (const key of toPath(name)) {
    if (current === null || current === undefined) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function isEmpty(value: unknown) {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** Evaluates one antd-style rule against a value. */
async function evaluateRule(
  rule: FormRule,
  value: unknown,
): Promise<string | null> {
  const label = rule.message || "";
  const empty = isEmpty(value);

  if (rule.required) {
    if (empty) return label || "This field is required";
    if (rule.whitespace && typeof value === "string" && !value.trim()) {
      return label || "This field is required";
    }
  }

  const transformed = rule.transform ? rule.transform(value) : value;
  const text = typeof transformed === "string" ? transformed : "";

  if (!empty) {
    if (rule.type === "email" && !/^\S+@\S+\.\S+$/.test(text)) {
      return label || "Please enter a valid email address";
    }
    if (
      rule.type === "url" &&
      !/^(https?:\/\/|mailto:|tel:|\/)\S+/i.test(text)
    ) {
      return label || "Please enter a valid URL";
    }
    if (rule.type === "number" && Number.isNaN(Number(transformed))) {
      return label || "Please enter a number";
    }
    if (rule.type === "integer" && !Number.isInteger(Number(transformed))) {
      return label || "Please enter an integer";
    }
    if (rule.type === "array" && !Array.isArray(transformed)) {
      return label || "Invalid value";
    }
    if (rule.enum && !rule.enum.includes(transformed)) {
      return label || "Invalid value";
    }
    if (rule.min !== undefined) {
      if (typeof transformed === "number" || rule.type === "number") {
        if (Number(transformed) < rule.min) {
          return label || `Must be at least ${rule.min}`;
        }
      } else if (text.length < rule.min) {
        return label || `Please enter at least ${rule.min} characters`;
      }
    }
    if (rule.max !== undefined) {
      if (typeof transformed === "number" || rule.type === "number") {
        if (Number(transformed) > rule.max) {
          return label || `Must be at most ${rule.max}`;
        }
      } else if (text.length > rule.max) {
        return label || `Please enter at most ${rule.max} characters`;
      }
    }
    if (rule.len !== undefined && text.length !== rule.len) {
      return label || `Must be exactly ${rule.len} characters`;
    }
    if (rule.pattern && !rule.pattern.test(text)) {
      return label || "Invalid format";
    }
  }

  if (rule.validator) {
    return await new Promise<string | null>((resolve) => {
      let settled = false;
      const done = (error?: string) => {
        if (settled) return;
        settled = true;
        resolve(error ? label || error : null);
      };
      try {
        const result = rule.validator?.(
          rule,
          transformed,
          done,
        ) as Promise<unknown> | void;
        if (result && typeof (result as Promise<unknown>).then === "function") {
          (result as Promise<unknown>).then(
            () => done(),
            (error: unknown) =>
              done(error instanceof Error ? error.message : String(error)),
          );
        } else if (
          (rule.validator as (...args: unknown[]) => unknown).length < 3
        ) {
          done();
        }
      } catch (error) {
        done(error instanceof Error ? error.message : String(error));
      }
    });
  }

  return null;
}

/** antd rules → react-hook-form register options. */
export function toRHFRules(rules: FormRule[]): RegisterOptions {
  if (rules.length === 0) return {};
  const options: RegisterOptions = {};
  const requiredRule = rules.find((rule) => rule.required);
  if (requiredRule) {
    options.required = requiredRule.message || "This field is required";
  }
  options.validate = async (value: unknown) => {
    for (const rule of rules) {
      const error = await evaluateRule(rule, value);
      if (error) return error;
    }
    return true;
  };
  return options;
}

export function collectErrors(
  errors: any,
  prefix: string[] = [],
): FieldError[] {
  if (!errors || typeof errors !== "object") return [];
  const result: FieldError[] = [];
  for (const [key, value] of Object.entries(errors as Record<string, any>)) {
    if (key === "ref" || key === "types") continue;
    if (value && typeof value === "object" && value.message !== undefined) {
      result.push({
        name: [...prefix, key],
        errors: [String(value.message) || "Invalid value"],
      });
    } else if (value && typeof value === "object") {
      result.push(...collectErrors(value, [...prefix, key]));
    }
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/*                             form instance bridge                           */
/* -------------------------------------------------------------------------- */

export function createFormInstance(form: AnyForm): FormInstance<any> {
  return {
    getFieldValue: (name) => form.getValues(toRHName(name) as never),
    getFieldsValue: (allValues) => {
      const values = form.getValues() as Record<string, unknown>;
      if (!Array.isArray(allValues)) return values as any;
      const picked: Record<string, unknown> = {};
      for (const name of allValues) {
        const key = toPath(name).join(".");
        const value = readValue(values, name);
        if (value !== undefined) picked[key] = value;
      }
      return picked as any;
    },
    setFieldValue: (name, value) => {
      form.setValue(toRHName(name) as never, value as never, {
        shouldDirty: true,
        shouldTouch: true,
      });
    },
    setFieldsValue: (values) => {
      Object.entries(values as Record<string, unknown>).forEach(
        ([key, value]) => {
          form.setValue(key as never, value as never, { shouldDirty: true });
        },
      );
    },
    resetFields: (names) => {
      if (!names || names.length === 0) {
        form.reset();
        return;
      }
      const defaults = form.formState.defaultValues as
        | Record<string, unknown>
        | undefined;
      names.forEach((name) => {
        form.setValue(
          toRHName(name) as never,
          readValue(defaults, name) as never,
          {
            shouldDirty: false,
            shouldTouch: false,
          },
        );
      });
    },
    validateFields: async (names) => {
      const namesToValidate = names?.map((name) => toRHName(name)) as
        | string[]
        | undefined;
      const valid = await form.trigger(namesToValidate as never);
      if (!valid) {
        const errorFields = collectErrors(form.formState.errors);
        const error = new Error(
          errorFields[0]?.errors[0] ?? "Validation failed",
        ) as Error & {
          errorFields: FieldError[];
          outOfDate: boolean;
        };
        error.errorFields = errorFields;
        error.outOfDate = false;
        throw error;
      }
      return form.getValues() as never;
    },
    submit: () => {
      const hooks = submitHooks.get(form);
      void form.handleSubmit(
        (values) => hooks?.onFinish?.(values),
        (errors) =>
          hooks?.onFinishFailed?.({
            values: form.getValues(),
            errorFields: collectErrors(errors as never),
          }),
      )();
    },
    setFields: (fields) => {
      fields.forEach((field) => {
        // A present-but-undefined `value` is how callers clear a field and
        // roll back to "untouched"; only a missing key means "leave it alone".
        if ("value" in field) {
          form.setValue(toRHName(field.name) as never, field.value as never);
        }
        if (field.errors && field.errors.length > 0) {
          form.setError(toRHName(field.name) as never, {
            type: "manual",
            message: field.errors[0],
          });
        }
      });
    },
    getFieldError: (name) => {
      const error = form.getFieldState(toRHName(name) as never, form.formState)
        .error as { message?: unknown } | undefined;
      const message = error?.message ? String(error.message) : "";
      return message ? [message] : [];
    },
    getFieldsError: (names) => {
      const list =
        names && names.length > 0
          ? names
          : Object.keys(form.formState.errors ?? {});
      return list
        .map((name) => {
          const error = readValue(form.formState.errors ?? {}, name) as
            | { message?: unknown }
            | undefined;
          const message = error?.message ? String(error.message) : "";
          return { name: toPath(name), errors: message ? [message] : [] };
        })
        .filter((entry) => entry.errors.length > 0);
    },
    isFieldTouched: (name) => {
      const touched = form.formState.touchedFields as Record<string, unknown>;
      return Boolean(readValue(touched, name));
    },
    isFieldsTouched: (names) => {
      const touched = form.formState.touchedFields as Record<string, unknown>;
      if (!names || names.length === 0) return Object.keys(touched).length > 0;
      return names.some((name) => Boolean(readValue(touched, name)));
    },
    scrollToField: (name) => {
      const key = toPath(name).join(".");
      document
        .querySelector(`[data-field-key="${CSS.escape(key)}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    },
    getInternalForm: () => form,
  };
}

/* -------------------------------------------------------------------------- */
/*                                  context                                   */
/* -------------------------------------------------------------------------- */

export interface FormConfig {
  layout: "horizontal" | "vertical" | "inline";
  requiredMark: boolean;
  disabled: boolean;
  labelAlign?: "left" | "right";
  /** `<Form name>`; antd prefixes every field id with it. */
  formName?: string;
}

export const KitFormContext = createContext<{
  form: AnyForm;
  instance: FormInstance;
  config: FormConfig;
} | null>(null);

export function useKitForm(component: string) {
  const context = useContext(KitFormContext);
  if (!context) throw new Error(`<${component}> must be used inside <Form>`);
  return context;
}

/**
 * `<Form.Item>` without a `name` is a layout primitive in antd: it renders a
 * label + control + help even outside a form (a modal's file-name field, for
 * example). Only a named item needs the form context.
 */
const STANDALONE_FORM_CONFIG: FormConfig = {
  layout: "vertical",
  requiredMark: true,
  disabled: false,
};

/** Form context, or a layout-only stand-in when the item has no `name`. */
export function useKitFormProvider(
  component: string,
  name: NamePath | undefined,
) {
  const context = useContext(KitFormContext);
  if (context) return context;
  if (name !== undefined) {
    throw new Error(`<${component}> with a name must be used inside <Form>`);
  }
  return {
    form: null as AnyForm | null,
    instance: null as FormInstance | null,
    config: STANDALONE_FORM_CONFIG,
  };
}

export function useFormInstance(): FormInstance {
  const { instance } = useKitForm("useFormInstance");
  return instance;
}

/**
 * antd derives a control's id from its field path, which is unique per form but
 * not per page: two forms mounting the same field name would emit the same id
 * and break `<label for>` / `getElementById` lookups. Reserve the antd-style id
 * first come, first served and fall back to a generated one on collision.
 */
const reservedFieldIds = new Map<string, symbol>();

export function useFieldDomId(
  preferred: string | undefined,
  fallback: string,
): string {
  const [owner] = useState(() => Symbol("field-dom-id"));
  const [id] = useState(() => {
    if (preferred) {
      const holder = reservedFieldIds.get(preferred);
      if (holder === undefined || holder === owner) {
        reservedFieldIds.set(preferred, owner);
        return preferred;
      }
    }
    reservedFieldIds.set(fallback, owner);
    return fallback;
  });
  useEffect(() => {
    reservedFieldIds.set(id, owner);
    return () => {
      if (reservedFieldIds.get(id) === owner) {
        reservedFieldIds.delete(id);
      }
    };
  }, [id, owner]);
  return id;
}

export function useForm<Values extends FieldValues = any>(options?: {
  initialValues?: Partial<Values>;
}): [FormInstance<Values>] {
  const rhf = useRHForm<FieldValues>({
    mode: "onTouched",
    defaultValues: (options?.initialValues as FieldValues) ?? undefined,
  });
  const instance = useMemo(
    () => createFormInstance(rhf) as FormInstance<Values>,
    [rhf],
  );
  return [instance];
}
