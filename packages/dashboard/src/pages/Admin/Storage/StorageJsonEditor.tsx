import CodeEditor from "../../Agent/Workspace/components/CodeEditor";

/** Ant Design Form-compatible Monaco JSON editor. */
export function StorageJsonEditor({
  value,
  onChange,
}: {
  value?: string;
  onChange?: (next: string) => void;
}) {
  return (
    <div className="flex h-55 w-full flex-col overflow-hidden rounded-md border border-border bg-card [&>div]:h-[218px] [&>div]:min-h-[218px]">
      <CodeEditor
        path="storage-backend-config.json"
        language="json"
        height="218px"
        value={value ?? ""}
        onChange={(next) => onChange?.(next)}
      />
    </div>
  );
}
