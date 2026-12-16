/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  Controller,
  FormProvider as RHFFormProvider,
  useFieldArray,
  useForm as useRHForm,
  useFormContext as useRHFormContext,
  useWatch as useRHWatch,
  type FieldValues,
  type RegisterOptions,
  type UseFormReturn,
} from "react-hook-form";

import { CircleHelp } from "lucide-react";
import { Label as UiLabel } from "@octop/ui";

import { cn } from "../lib/utils";
import { Tooltip } from "./overlay";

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

type AnyForm = UseFormReturn<FieldValues>;

/**
 * `form.submit()` must behave like a native submit: validate, then hand the
 * values to the owning `<Form onFinish>`. The instance has no idea which Form
 * renders it, so the Form registers its handlers here.
 */
const submitHooks = new WeakMap<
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
function toRHName(name: NamePath): string {
  return Array.isArray(name) ? name.map(String).join(".") : String(name);
}

function toPath(name: NamePath): string[] {
  return (Array.isArray(name) ? name : [name]).map(String);
}

function readValue(source: unknown, name: NamePath): unknown {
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
function toRHFRules(rules: FormRule[]): RegisterOptions {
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

function collectErrors(errors: any, prefix: string[] = []): FieldError[] {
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

function createFormInstance(form: AnyForm): FormInstance<any> {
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

interface FormConfig {
  layout: "horizontal" | "vertical" | "inline";
  requiredMark: boolean;
  disabled: boolean;
  labelAlign?: "left" | "right";
  /** `<Form name>`; antd prefixes every field id with it. */
  formName?: string;
}

const KitFormContext = createContext<{
  form: AnyForm;
  instance: FormInstance;
  config: FormConfig;
} | null>(null);

function useKitForm(component: string) {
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
function useKitFormProvider(component: string, name: NamePath | undefined) {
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

/* -------------------------------------------------------------------------- */
/*                                    Form                                    */
/* -------------------------------------------------------------------------- */

export interface FormProps<Values = any> {
  form?: FormInstance<Values>;
  initialValues?: Partial<Values>;
  onFinish?: (values: Values) => void;
  onFinishFailed?: (errorInfo: {
    values: Values;
    errorFields: FieldError[];
  }) => void;
  onValuesChange?: (changed: Record<string, unknown>, all: Values) => void;
  layout?: "horizontal" | "vertical" | "inline";
  requiredMark?: boolean | "optional";
  disabled?: boolean;
  size?: "small" | "middle" | "large";
  labelAlign?: "left" | "right";
  labelCol?: unknown;
  wrapperCol?: unknown;
  colon?: boolean;
  preserve?: boolean;
  scrollToFirstError?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  name?: string;
  validateTrigger?: string | string[];
  [key: string]: any;
}

function FormComponent<Values extends FieldValues = Record<string, unknown>>({
  form: externalInstance,
  initialValues,
  onFinish,
  onFinishFailed,
  onValuesChange,
  layout = "vertical",
  requiredMark = true,
  disabled = false,
  labelAlign,
  className,
  style,
  children,
  name: formName,
  onReset,
  ...rest
}: FormProps<Values> & { onReset?: () => void }) {
  const createdForm = useRHForm<FieldValues>({
    mode: "onTouched",
    defaultValues: (initialValues as FieldValues) ?? undefined,
  });

  const rhf =
    (externalInstance?.getInternalForm?.() as AnyForm | undefined) ??
    createdForm;

  const instance = useMemo(() => createFormInstance(rhf), [rhf]);

  // antd seeds the form from `initialValues` on first render. When the caller
  // owns the instance (the usual `const [form] = Form.useForm()` pattern) the
  // hook created it without defaults, so apply them once here.
  const seededRef = useRef<AnyForm | null>(null);
  useEffect(() => {
    const external = externalInstance?.getInternalForm?.();
    if (!external || !initialValues || seededRef.current === rhf) return;
    seededRef.current = rhf;
    rhf.reset(initialValues as FieldValues, { keepDefaultValues: false });
  }, [rhf, initialValues, externalInstance]);

  // Bind a caller-supplied instance that was created before this <Form>.
  useEffect(() => {
    if (externalInstance && !externalInstance.getInternalForm?.()) {
      Object.assign(externalInstance as object, createFormInstance(rhf));
    }
  }, [externalInstance, rhf]);

  useEffect(() => {
    if (!onValuesChange) return;
    const subscription = rhf.watch((value, info) => {
      const changed: Record<string, unknown> = {};
      changed[String(info.name ?? "")] = info.name
        ? readValue(value, info.name as string)
        : undefined;
      onValuesChange(changed, value as Values);
    });
    return () => subscription.unsubscribe();
  }, [rhf, onValuesChange]);

  const config: FormConfig = useMemo(
    () => ({
      layout,
      requiredMark: requiredMark !== false,
      disabled,
      labelAlign,
      formName,
    }),
    [layout, requiredMark, disabled, labelAlign, formName],
  );

  // Let `form.submit()` reach this Form's onFinish (see `submitHooks`).
  useEffect(() => {
    submitHooks.set(rhf, {
      onFinish: (values) => onFinish?.(values as Values),
      onFinishFailed: (info) => onFinishFailed?.(info as never),
    });
  }, [rhf, onFinish, onFinishFailed]);

  return (
    <KitFormContext.Provider value={{ form: rhf, instance, config }}>
      <RHFFormProvider {...rhf}>
        <form
          className={cn(
            "w-full",
            layout === "inline"
              ? "flex flex-wrap items-end gap-3"
              : "flex flex-col gap-1",
            className,
          )}
          style={style}
          onSubmit={(event) => {
            // React bubbles events through the React tree, so a form rendered
            // inside a portal (Modal/Drawer content) still reaches an outer
            // Form's onSubmit. antd stops propagation here for exactly that
            // reason: only the form whose own element fired may submit.
            event.stopPropagation();
            if (event.target !== event.currentTarget) return;
            void rhf.handleSubmit(
              (values) => onFinish?.(values as Values),
              (errors) =>
                onFinishFailed?.({
                  values: rhf.getValues() as Values,
                  errorFields: collectErrors(errors),
                }),
            )(event);
          }}
          onReset={(event) => {
            event.preventDefault();
            rhf.reset();
            onReset?.();
          }}
          noValidate
          name={formName}
          {...rest}
        >
          {children}
        </form>
      </RHFFormProvider>
    </KitFormContext.Provider>
  );
}

/**
 * antd derives a control's id from its field path, which is unique per form but
 * not per page: two forms mounting the same field name would emit the same id
 * and break `<label for>` / `getElementById` lookups. Reserve the antd-style id
 * first come, first served and fall back to a generated one on collision.
 */
const reservedFieldIds = new Set<string>();

function useFieldDomId(
  preferred: string | undefined,
  fallback: string,
): string {
  const idRef = useRef<string | undefined>(undefined);
  if (idRef.current === undefined) {
    const candidate =
      preferred && !reservedFieldIds.has(preferred) ? preferred : fallback;
    reservedFieldIds.add(candidate);
    idRef.current = candidate;
  }
  const id = idRef.current;
  useEffect(() => {
    reservedFieldIds.add(id);
    return () => {
      reservedFieldIds.delete(id);
    };
  }, [id]);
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

/* -------------------------------------------------------------------------- */
/*                                 Form.Item                                  */
/* -------------------------------------------------------------------------- */

export interface FormItemProps {
  name?: NamePath;
  label?: ReactNode;
  rules?: Array<FormRule | ((form: FormInstance) => FormRule)>;
  required?: boolean;
  initialValue?: unknown;
  valuePropName?: string;
  trigger?: string;
  getValueFromEvent?: (...args: any[]) => any;
  normalize?: (value: any, prev?: any, all?: any) => any;
  validateTrigger?: string | string[];
  validateStatus?: "success" | "warning" | "error" | "validating";
  help?: ReactNode;
  extra?: ReactNode;
  tooltip?: ReactNode;
  hidden?: boolean;
  noStyle?: boolean;
  shouldUpdate?: boolean | ((prev: any, next: any) => boolean);
  dependencies?: NamePath[];
  preserve?: boolean;
  colon?: boolean;
  htmlFor?: string;
  className?: string;
  style?: CSSProperties;
  children?:
    | ReactNode
    | ((form: FormInstance, meta: { errors: string[] }) => ReactNode);
  labelCol?: unknown;
  wrapperCol?: unknown;
  [key: string]: any;
}

export function FormItem({
  name,
  label,
  rules,
  required,
  initialValue,
  valuePropName = "value",
  trigger = "onChange",
  getValueFromEvent,
  normalize,
  validateStatus,
  help,
  extra,
  tooltip,
  hidden,
  noStyle,
  shouldUpdate,
  className,
  style,
  children,
  htmlFor,
  ...rest
}: FormItemProps) {
  const { form, instance, config } = useKitFormProvider("Form.Item", name);
  const autoId = useId();

  const mergedRules = useMemo<FormRule[]>(() => {
    const list = (rules ?? []).map((rule) =>
      typeof rule === "function" && instance
        ? rule(instance)
        : (rule as FormRule),
    );
    if (required && !list.some((rule) => rule.required)) {
      list.unshift({ required: true });
    }
    return list;
  }, [rules, required, instance]);

  // antd wires the label to the control automatically; without this an
  // implicit `label` before the input leaves screen readers (and
  // `getByLabelText`) with no association at all.
  // antd's field id is the field path (`<Form name>` prefixes it), which apps
  // rely on for `<label for>`, anchors and direct DOM lookups. Kept above the
  // early return below so the hook order never changes.
  const fieldPath = name === undefined ? undefined : toPath(name).join(".");
  const preferredFieldId =
    fieldPath === undefined
      ? undefined
      : config.formName
      ? `${config.formName}_${fieldPath}`
      : fieldPath;
  const reservedFieldId = useFieldDomId(preferredFieldId, `${autoId}field`);
  // An unnamed item is a layout primitive: it owns no field, so no id.
  const fieldDomId = name === undefined ? undefined : reservedFieldId;

  if (shouldUpdate && typeof children === "function") {
    return instance ? <>{children(instance, { errors: [] })}</> : null;
  }

  const renderLabel = (forId?: string) =>
    label ? (
      <UiLabel
        htmlFor={htmlFor ?? forId}
        className={cn(
          "flex items-center gap-1.5 text-sm font-medium leading-none text-foreground",
          (config.layout === "horizontal" || config.labelAlign === "right") &&
            "justify-end text-right",
        )}
      >
        {config.requiredMark && mergedRules.some((rule) => rule.required) ? (
          <span className="text-destructive">*</span>
        ) : null}
        <span>{label}</span>
        {tooltip
          ? (() => {
              const tipObj =
                !isValidElement(tooltip) &&
                typeof tooltip === "object" &&
                tooltip !== null &&
                "title" in (tooltip as unknown as Record<string, unknown>)
                  ? (tooltip as { title?: ReactNode; icon?: ReactNode })
                  : null;
              const tipTitle = tipObj ? tipObj.title : tooltip;
              const tipIcon = tipObj?.icon ?? (
                <CircleHelp className="size-3.5" />
              );
              return (
                <Tooltip title={tipTitle}>
                  <span
                    className="inline-flex shrink-0 cursor-help items-center rounded-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    tabIndex={0}
                  >
                    {tipIcon}
                  </span>
                </Tooltip>
              );
            })()
          : null}
      </UiLabel>
    ) : null;

  if (name === undefined) {
    if (hidden) return <div className="hidden">{children as ReactNode}</div>;
    if (noStyle) return <>{children as ReactNode}</>;
    return (
      <div
        className={cn(
          "flex min-w-0 flex-col gap-2 py-1",
          config.layout === "horizontal" && "flex-row items-start gap-3",
          className,
        )}
        style={style}
        {...rest}
      >
        {config.layout === "horizontal" ? (
          <div className="w-[120px] shrink-0 pt-1.5">{renderLabel()}</div>
        ) : (
          renderLabel()
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {children as ReactNode}
          {help ? (
            <div
              data-slot="form-item-help"
              className={cn(
                "text-[0.8rem] leading-5",
                validateStatus === "error"
                  ? "font-medium text-destructive"
                  : "text-muted-foreground",
              )}
            >
              {help}
            </div>
          ) : null}
          {extra ? (
            <div className="mt-0.5 text-xs leading-[1.5] text-muted-foreground">
              {extra}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  // Only reachable with a real form: `useKitFormProvider` throws otherwise.
  const boundForm = form as AnyForm;
  const boundInstance = instance as FormInstance;

  return (
    <Controller
      control={boundForm.control}
      name={toRHName(name) as never}
      defaultValue={(initialValue ?? undefined) as never}
      rules={toRHFRules(mergedRules)}
      render={({ field, fieldState }) => {
        const errors = fieldState.error?.message
          ? [String(fieldState.error.message)]
          : [];
        const showError =
          validateStatus === "error" ||
          Boolean(help) ||
          (errors.length > 0 &&
            (fieldState.isTouched ||
              boundForm.formState.isSubmitted ||
              boundForm.formState.submitCount > 0));

        const handleChange = (...args: unknown[]) => {
          const event = args[0];
          let next: unknown;
          if (getValueFromEvent) {
            next = getValueFromEvent(...args);
          } else if (
            event &&
            typeof event === "object" &&
            "target" in (event as Record<string, unknown>) &&
            (event as { target?: unknown }).target
          ) {
            const target = (
              event as {
                target: {
                  value?: unknown;
                  checked?: boolean;
                  type?: string;
                  files?: unknown;
                };
              }
            ).target;
            if (target.type === "checkbox") next = target.checked;
            else if (target.files) next = target.files;
            else next = target.value;
          } else {
            next = event;
          }
          if (normalize)
            next = normalize(next, field.value, boundForm.getValues());
          field.onChange(next);
        };

        const childContent =
          typeof children === "function"
            ? (
                children as (
                  form: FormInstance,
                  meta: { errors: string[] },
                ) => ReactNode
              )(boundInstance, { errors })
            : children;

        // antd hands the raw stored value to the control: `undefined` means
        // "no value yet", which custom controls rely on to tell an empty array
        // or object apart from an untouched field.
        const injectedProps: Record<string, unknown> = {
          [valuePropName]: field.value,
          [trigger]: handleChange,
          onBlur: field.onBlur,
          name: field.name,
        };
        if (config.disabled) injectedProps.disabled = true;

        const ownDomId = isValidElement(childContent)
          ? (childContent.props as { id?: string }).id
          : undefined;
        const controlDomId = ownDomId ?? fieldDomId;
        if (controlDomId && !ownDomId) injectedProps.id = controlDomId;
        const errorDomId =
          showError && controlDomId ? `${controlDomId}-error` : undefined;
        if (showError && validateStatus !== "warning") {
          injectedProps["aria-invalid"] = true;
        }
        if (errorDomId) {
          injectedProps["aria-describedby"] = errorDomId;
        }

        // `<label for>` only names natively labelable controls; composite ones
        // (Select's role="combobox", tag groups, custom pickers) need an
        // explicit name or screen readers announce an unnamed widget.
        const childProps = isValidElement(childContent)
          ? (childContent.props as Record<string, unknown>)
          : {};
        if (
          typeof label === "string" &&
          !childProps["aria-label"] &&
          !childProps["aria-labelledby"]
        ) {
          injectedProps["aria-label"] = label;
        }

        const control = isValidElement(childContent)
          ? cloneChildWithProps(
              childContent as ReactElement<Record<string, unknown>>,
              injectedProps,
            )
          : childContent;

        if (hidden) return <div className="hidden">{control}</div>;
        if (noStyle) return <>{control}</>;

        return (
          <div
            data-field-key={toPath(name).join(".")}
            className={cn(
              "flex min-w-0 flex-col gap-2 py-1",
              config.layout === "horizontal" && "flex-row items-start gap-3",
              className,
            )}
            style={style}
            {...rest}
          >
            {config.layout === "horizontal" ? (
              <div className="w-[120px] shrink-0 pt-1.5">
                {renderLabel(controlDomId)}
              </div>
            ) : (
              renderLabel(controlDomId)
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {control}
              {showError ? (
                <div
                  id={errorDomId}
                  role="alert"
                  className={cn(
                    "text-[0.8rem] font-medium leading-5",
                    validateStatus === "warning"
                      ? "text-warning"
                      : "text-destructive",
                  )}
                >
                  {help ?? errors[0]}
                </div>
              ) : null}
              {extra ? (
                <div className="mt-0.5 text-xs leading-[1.5] text-muted-foreground">
                  {extra}
                </div>
              ) : null}
            </div>
          </div>
        );
      }}
    />
  );
}

function cloneChildWithProps(
  child: ReactElement<Record<string, unknown>>,
  props: Record<string, unknown>,
) {
  const existing = child.props as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...props };
  for (const propName of Object.keys(props)) {
    if (!propName.startsWith("on") || propName === "onBlur") continue;
    const ours = props[propName];
    const theirs = existing[propName];
    if (typeof ours === "function" && typeof theirs === "function") {
      merged[propName] = (...args: unknown[]) => {
        (ours as (...a: unknown[]) => void)(...args);
        (theirs as (...a: unknown[]) => void)(...args);
      };
    }
  }
  const ref = (child as unknown as { ref?: unknown }).ref;
  if (ref) merged.ref = ref;
  return cloneElement(child, merged);
}

/* -------------------------------------------------------------------------- */
/*                                 Form.List                                  */
/* -------------------------------------------------------------------------- */

export interface FormListField {
  name: number;
  key: number;
  fieldKey: number;
}

export interface FormListOperation {
  add: (defaultValue?: Record<string, unknown>, index?: number) => void;
  remove: (index: number | number[]) => void;
  move: (from: number, to: number) => void;
}

export function FormList({
  name,
  children,
  initialValue,
}: {
  name: NamePath;
  children: (
    fields: FormListField[],
    operation: FormListOperation,
    meta: { errors: string[] },
  ) => ReactNode;
  initialValue?: Record<string, unknown>[];
  rules?: FormRule[];
}) {
  const { form } = useKitForm("Form.List");
  const { fields, append, insert, remove, move } = useFieldArray({
    control: form.control,
    name: toRHName(name) as never,
  });

  return (
    <>
      {children(
        fields.map((_field, index) => ({
          name: index,
          key: index,
          fieldKey: index,
        })),
        {
          add: (defaultValue, index) => {
            const value = (defaultValue ?? initialValue?.[0] ?? {}) as never;
            if (index === undefined) append(value);
            else insert(index, value);
          },
          remove: (index) => remove(index),
          move,
        },
        { errors: [] },
      )}
    </>
  );
}

export function FormErrorList({ errors }: { errors?: string[] }) {
  if (!errors || errors.length === 0) return null;
  return (
    <div className="flex flex-col gap-0.5">
      {errors.map((error) => (
        <div key={error} className="text-sm text-destructive">
          {error}
        </div>
      ))}
    </div>
  );
}

export function FormProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/* -------------------------------------------------------------------------- */
/*                                   hooks                                    */
/* -------------------------------------------------------------------------- */

export function useFormWatch<T = any>(
  name: NamePath,
  form?: FormInstance<any>,
): T {
  const context = useContext(KitFormContext);
  const control = form?.getInternalForm?.()?.control ?? context?.form.control;
  // antd treats `useWatch([])` as "watch every field". react-hook-form reads
  // `name: []` as an (invalid) empty path and always returns undefined, so the
  // whole-form form has to drop `name` instead.
  const isEmptyPath = Array.isArray(name) && name.length === 0;
  const value = useRHWatch({
    control: control as never,
    ...(isEmptyPath ? {} : { name: toRHName(name) as never }),
  });
  return value as T;
}

/* -------------------------------------------------------------------------- */
/*                                  exports                                   */
/* -------------------------------------------------------------------------- */

type FormType = {
  <Values extends FieldValues = Record<string, unknown>>(
    props: FormProps<Values> & { onReset?: () => void },
  ): ReactElement;
  Item: typeof FormItem;
  List: typeof FormList;
  ErrorList: typeof FormErrorList;
  useForm: typeof useForm;
  useWatch: typeof useFormWatch;
  useFormInstance: typeof useFormInstance;
  Provider: typeof FormProvider;
};

export const Form = Object.assign(FormComponent, {
  Item: FormItem,
  List: FormList,
  ErrorList: FormErrorList,
  useForm,
  useWatch: useFormWatch,
  useFormInstance,
  Provider: FormProvider,
}) as unknown as FormType;

export { useRHFormContext as useFormContext };

export default Form;
