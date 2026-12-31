/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  FormProvider as RHFFormProvider,
  useFieldArray,
  useForm as useRHForm,
  useFormContext as useRHFormContext,
  useWatch as useRHWatch,
  type FieldValues,
} from "react-hook-form";

import { cn } from "../lib/utils";
import {
  type AnyForm,
  collectErrors,
  createFormInstance,
  type FieldError,
  type FormConfig,
  type FormInstance,
  type FormRule,
  KitFormContext,
  type NamePath,
  readValue,
  submitHooks,
  toRHName,
  useForm,
  useFormInstance,
  useKitForm,
} from "./form-shared";
import { FormItem } from "./form-item";

export type {
  FieldError,
  FormInstance,
  FormRule,
  NamePath,
  Rule,
} from "./form-shared";
export { useForm, useFormInstance } from "./form-shared";
export { FormItem, type FormItemProps } from "./form-item";

/* -------------------------------------------------------------------------- */
/*                                    Form                                    */
/* -------------------------------------------------------------------------- */

export interface FormProps<Values = any> extends Omit<
  React.FormHTMLAttributes<HTMLFormElement>,
  "children"
> {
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

  // Seed the form from `initialValues` on first render. When the caller
  // owns the instance (the usual `const [form] = Form.useForm()` pattern) the
  // hook created it without defaults, so apply them once here. Preserve dirty
  // values so portal-mounted forms (e.g. inside `<Sheet>`) do not wipe values
  // set by a parent effect before the form mounted.
  const seededRef = useRef<AnyForm | null>(null);
  useEffect(() => {
    const external = externalInstance?.getInternalForm?.();
    if (!external || !initialValues || seededRef.current === rhf) return;
    seededRef.current = rhf;
    rhf.reset(initialValues as FieldValues, {
      keepDefaultValues: false,
      keepDirtyValues: true,
    });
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
              : "flex flex-col gap-4",
            className,
          )}
          style={style}
          onSubmit={(event) => {
            // React bubbles events through the React tree, so a form rendered
            // inside a portal (Modal/Drawer content) still reaches an outer
            // Form's onSubmit. Stop propagation here for exactly that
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
  // Treat `useWatch([])` as "watch every field". react-hook-form reads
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
