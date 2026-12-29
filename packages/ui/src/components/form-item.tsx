/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  cloneElement,
  isValidElement,
  useId,
  useMemo,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { Controller, useWatch as useRHWatch } from "react-hook-form";
import { CircleHelp } from "lucide-react";
import { Label as UiLabel } from "./label";

import { cn } from "../lib/utils";
import { Tooltip } from "./overlay";
import {
  type AnyForm,
  type FormInstance,
  type FormRule,
  type NamePath,
  toPath,
  toRHName,
  toRHFRules,
  useFieldDomId,
  useKitFormProvider,
} from "./form-shared";

function WatchedFormItem(props: FormItemProps) {
  const { form } = useKitFormProvider("Form.Item", props.name);
  // shouldUpdate items have no named Controller, so they must subscribe
  // themselves. Without this, toggling a sibling Switch never re-renders
  // the dependent fields (quota amount / reset period, max agents, …).
  useRHWatch({ control: (form as AnyForm).control as never });
  return <FormItemView {...props} />;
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

export function FormItem(props: FormItemProps) {
  const { form } = useKitFormProvider("Form.Item", props.name);
  // Unnamed Form.Item can render outside <Form> as a layout primitive.
  // useWatch requires a real control, so subscribe only inside a form.
  if (form && props.shouldUpdate) {
    return <WatchedFormItem {...props} />;
  }
  return <FormItemView {...props} />;
}

function FormItemView({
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
          <div className="w-30 shrink-0 pt-1.5">{renderLabel()}</div>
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
              <div className="w-30 shrink-0 pt-1.5">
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
