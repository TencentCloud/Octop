import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button, Input, Modal, Space, Spin } from "@octop/ui";
import { FileKey, Folder } from "lucide-react";
import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import { message } from "@/utils/message";

interface CertEntry {
  path: string;
  name: string;
}

interface CertListing {
  path: string;
  parent: string | null;
  dirs: CertEntry[];
  files: CertEntry[];
  default_path?: string;
  default_exists?: boolean;
}

type CertPickerOptions = {
  directory?: boolean;
};

type OpenCertPicker = (
  current: string | undefined,
  onChange?: (value: string) => void,
  options?: CertPickerOptions,
) => void;

const CubeCertPickerContext = createContext<OpenCertPicker | null>(null);

export function CubeCertFilePickerHost({
  drawerOpen,
  children,
}: {
  drawerOpen: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [listing, setListing] = useState<CertListing | null>(null);
  const currentPathRef = useRef<string | undefined>(undefined);
  const onChangeRef = useRef<((value: string) => void) | undefined>(undefined);
  const [directoryMode, setDirectoryMode] = useState(false);

  const load = useCallback(
    async (path?: string) => {
      const trimmed = path?.trim() ?? "";
      const query = trimmed ? `?path=${encodeURIComponent(trimmed)}` : "";
      setLoading(true);
      try {
        const result = await request<CertListing>(
          `/admin/storage-backends/cube-cert-files${query}`,
        );
        setListing(result);
      } catch (err) {
        let detail = t("storage.cubesandboxSslCertLoadFailed");
        if (err instanceof Error) detail = err.message;
        message.error(detail);
      }
      setLoading(false);
    },
    [t],
  );

  const openPicker = useCallback<OpenCertPicker>(
    (current, onChange, options) => {
      currentPathRef.current = current;
      onChangeRef.current = onChange;
      setDirectoryMode(Boolean(options?.directory));
      setOpen(true);
      void load(current);
    },
    [load],
  );

  const pick = (path: string) => {
    onChangeRef.current?.(path);
    setOpen(false);
  };

  useEffect(() => {
    if (!drawerOpen) setOpen(false);
  }, [drawerOpen]);

  return (
    <CubeCertPickerContext.Provider value={openPicker}>
      {children}
      <Modal
        title={
          directoryMode
            ? t("storage.dockerTlsCertPickerTitle")
            : t("storage.cubesandboxSslCertPickerTitle")
        }
        open={open}
        onCancel={() => setOpen(false)}
        footer={null}
        width={560}
        destroyOnHidden
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="min-w-0 truncate text-xs text-muted-foreground">
            {listing?.path ?? ""}
          </div>
          <div className="flex shrink-0 gap-2">
            {listing?.parent ? (
              <Button
                size="small"
                onClick={() => void load(listing.parent ?? "")}
              >
                {t("storage.cubesandboxSslCertParent")}
              </Button>
            ) : null}
            {directoryMode && listing?.path ? (
              <Button size="small" onClick={() => pick(listing.path)}>
                {t("storage.dockerTlsCertUseDirectory")}
              </Button>
            ) : null}
            {!directoryMode &&
            listing?.default_exists &&
            listing.default_path ? (
              <Button
                size="small"
                onClick={() => pick(listing.default_path ?? "")}
              >
                {t("storage.cubesandboxSslCertUseDefault")}
              </Button>
            ) : null}
          </div>
        </div>
        {loading ? (
          <div className="flex justify-center py-8">
            <Spin />
          </div>
        ) : (
          <div className="max-h-80 overflow-auto rounded-sm border border-border">
            {(listing?.dirs.length ?? 0) === 0 &&
            (directoryMode || (listing?.files.length ?? 0) === 0) ? (
              <div className="px-3 py-6 text-center text-sm text-muted-foreground">
                {t("storage.cubesandboxSslCertEmpty")}
              </div>
            ) : null}
            {listing?.dirs.map((entry) => (
              <button
                key={entry.path}
                type="button"
                className="flex w-full items-center gap-2 border-0 border-b border-border bg-transparent px-3 py-2 text-left text-sm hover:bg-muted"
                onClick={() => void load(entry.path)}
              >
                <Folder size={14} className="shrink-0 text-muted-foreground" />
                <span className="truncate">{entry.name}</span>
              </button>
            ))}
            {!directoryMode &&
              listing?.files.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  className="flex w-full items-center gap-2 border-0 border-b border-border bg-transparent px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => pick(entry.path)}
                >
                  <FileKey
                    size={14}
                    className="shrink-0 text-muted-foreground"
                  />
                  <span className="truncate">{entry.name}</span>
                </button>
              ))}
          </div>
        )}
      </Modal>
    </CubeCertPickerContext.Provider>
  );
}

export function CubeCertFileField({
  value,
  onChange,
  placeholder = "/root/.local/share/mkcert/rootCA.pem",
  directory = false,
}: {
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  directory?: boolean;
}) {
  const { t } = useTranslation();
  const openPicker = useContext(CubeCertPickerContext);

  return (
    <Space.Compact style={{ width: "100%" }}>
      <Input
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        placeholder={placeholder}
      />
      <Button onClick={() => openPicker?.(value, onChange, { directory })}>
        {t("storage.cubesandboxSslCertPick")}
      </Button>
    </Space.Compact>
  );
}
