import { Form, Input, Segmented } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { StorageCubeFields } from "./StorageCubeFields";
import { StorageJsonEditor } from "./StorageJsonEditor";

export function StorageCubeConfigPanel({
  isEdit,
  backendId,
  cubeView,
  cubeJsonText,
  onViewChange,
  onJsonChange,
}: {
  isEdit: boolean;
  backendId?: number;
  cubeView: "form" | "json";
  cubeJsonText: string;
  onViewChange: (next: "form" | "json") => void;
  onJsonChange: (next: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className="mb-3 flex justify-end">
        <Segmented
          value={cubeView}
          onChange={(value) => onViewChange(value === "json" ? "json" : "form")}
          options={[
            { value: "form", label: t("storage.cubesandboxViewForm") },
            { value: "json", label: t("storage.cubesandboxViewJson") },
          ]}
        />
      </div>
      {cubeView === "json" ? (
        <Form.Item
          label={t("storage.cubesandboxViewJson")}
          extra={t("storage.cubesandboxJsonExtra")}
        >
          <StorageJsonEditor value={cubeJsonText} onChange={onJsonChange} />
        </Form.Item>
      ) : null}
      <div className={cubeView === "json" ? "hidden" : undefined}>
        <StorageCubeFields isEdit={isEdit} backendId={backendId} />
      </div>
      <Form.Item name="config_json" hidden>
        <Input />
      </Form.Item>
    </>
  );
}
