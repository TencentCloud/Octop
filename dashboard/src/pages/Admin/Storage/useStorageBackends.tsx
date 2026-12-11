/**
 * useStorageBackends — admin storage backend management hook + type definitions.
 */
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Terminal } from "lucide-react";
import { getStorageLogo } from "../../../assets/storage";
import { request } from "../../../api/request";

function storageBrandIcon(kind: string): ReactNode {
  const src = getStorageLogo(kind);
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      width={44}
      height={44}
      draggable={false}
      style={{
        width: "100%",
        height: "100%",
        display: "block",
        borderRadius: "inherit",
        objectFit:
          kind === "opensandbox" || kind === "cubesandbox"
            ? "contain"
            : "cover",
      }}
    />
  );
}

export interface StorageBackendRow {
  id: number;
  name: string;
  kind: string;
  endpoint: string | null;
  /** Masked on the server — first 4 chars + asterisks. */
  access_key: string | null;
  bucket: string | null;
  region: string | null;
  config_json: string | null;
  note: string | null;
  enabled: boolean;
  /** Admin storage browse only (``/admin/backend``); expert workspace is always available. */
  previewable?: boolean;
  visibility?: "all" | "groups";
  group_ids?: string[];
  created_at: number;
  updated_at: number;
}

/** Field descriptor for a single form field in a StorageTypeDef */
export interface StorageFieldDef {
  key: string;
  /** i18n key for the label, e.g. "storage.accessKeyLabel" */
  labelKey: string;
  /** i18n key for required-field validation (defaults by ``key`` when omitted). */
  requiredMessageKey?: string;
  required?: boolean;
  secret?: boolean;
  placeholder?: string;
  type?: "text" | "password" | "number" | "textarea" | "switch";
}

/** Kinds that map to a harness backend spec. */
export const AGENT_RESOLVABLE_STORAGE_KINDS = new Set([
  "cos",
  "s3",
  "oss",
  "obs",
  "tos",
  "custom",
  "filesystem",
  "shell",
  "postgres",
  "docker",
  "opensandbox",
  "cubesandbox",
  "e2b_compat",
]);

export function isAgentResolvableStorageKind(kind: string): boolean {
  return AGENT_RESOLVABLE_STORAGE_KINDS.has(kind.toLowerCase());
}

/** Definition of a preset storage backend type shown in the supported-types tab. */
export interface StorageTypeDef {
  kind: string;
  /** i18n key for the display name */
  nameKey: string;
  /** i18n key for the description */
  descKey: string;
  /** accent color for the card */
  color: string;
  /** Brand / figurative icon node */
  icon: ReactNode;
  /** ordered list of form fields relevant to this type */
  fields: StorageFieldDef[];
}

export const STORAGE_TYPE_DEFS: StorageTypeDef[] = [
  {
    kind: "cos",
    nameKey: "storage.kindCos",
    descKey: "storage.descCos",
    color: "#0052d9",
    icon: storageBrandIcon("cos"),
    fields: [
      {
        key: "access_key",
        labelKey: "storage.accessKeyLabel",
        required: true,
        secret: false,
        placeholder: "AKIDxxx",
      },
      {
        key: "secret_key",
        labelKey: "storage.secretKeyLabel",
        required: true,
        secret: true,
        placeholder: "SKEYxxx",
      },
      {
        key: "bucket",
        labelKey: "storage.bucketLabel",
        required: true,
        placeholder: "my-bucket-1250000000",
      },
      {
        key: "region",
        labelKey: "storage.regionLabel",
        required: true,
        placeholder: "ap-guangzhou",
      },
      {
        key: "endpoint",
        labelKey: "storage.endpointLabel",
        placeholder: "cos.ap-guangzhou.myqcloud.com",
      },
    ],
  },
  {
    kind: "s3",
    nameKey: "storage.kindS3",
    descKey: "storage.descS3",
    color: "#ff9900",
    icon: storageBrandIcon("s3"),
    fields: [
      {
        key: "access_key",
        labelKey: "storage.accessKeyLabel",
        required: true,
        placeholder: "AKIAxxx",
      },
      {
        key: "secret_key",
        labelKey: "storage.secretKeyLabel",
        required: true,
        secret: true,
        placeholder: "xxxxxxxx",
      },
      {
        key: "bucket",
        labelKey: "storage.bucketLabel",
        required: true,
        placeholder: "my-bucket",
      },
      {
        key: "region",
        labelKey: "storage.regionLabel",
        required: true,
        placeholder: "us-east-1",
      },
      {
        key: "endpoint",
        labelKey: "storage.endpointLabel",
        placeholder: "s3.us-east-1.amazonaws.com",
      },
    ],
  },
  {
    kind: "oss",
    nameKey: "storage.kindOss",
    descKey: "storage.descOss",
    color: "#ff6a00",
    icon: storageBrandIcon("oss"),
    fields: [
      {
        key: "access_key",
        labelKey: "storage.accessKeyLabel",
        required: true,
        placeholder: "LTAIxxx",
      },
      {
        key: "secret_key",
        labelKey: "storage.secretKeyLabel",
        required: true,
        secret: true,
        placeholder: "xxxxxxxx",
      },
      {
        key: "bucket",
        labelKey: "storage.bucketLabel",
        required: true,
        placeholder: "my-bucket",
      },
      {
        key: "region",
        labelKey: "storage.regionLabel",
        required: true,
        placeholder: "oss-cn-hangzhou",
      },
      {
        key: "endpoint",
        labelKey: "storage.endpointLabel",
        placeholder: "oss-cn-hangzhou.aliyuncs.com",
      },
    ],
  },
  {
    kind: "obs",
    nameKey: "storage.kindObs",
    descKey: "storage.descObs",
    color: "#cf0a2c",
    icon: storageBrandIcon("obs"),
    fields: [
      {
        key: "access_key",
        labelKey: "storage.accessKeyLabel",
        required: true,
        placeholder: "AKxxx",
      },
      {
        key: "secret_key",
        labelKey: "storage.secretKeyLabel",
        required: true,
        secret: true,
        placeholder: "xxxxxxxx",
      },
      {
        key: "bucket",
        labelKey: "storage.bucketLabel",
        required: true,
        placeholder: "my-bucket",
      },
      {
        key: "region",
        labelKey: "storage.regionLabel",
        required: true,
        placeholder: "cn-north-4",
      },
      {
        key: "endpoint",
        labelKey: "storage.endpointLabel",
        placeholder: "obs.cn-north-4.myhuaweicloud.com",
      },
    ],
  },
  {
    kind: "tos",
    nameKey: "storage.kindTos",
    descKey: "storage.descTos",
    color: "#1664ff",
    icon: storageBrandIcon("tos"),
    fields: [
      {
        key: "access_key",
        labelKey: "storage.accessKeyLabel",
        required: true,
        placeholder: "AKxxx",
      },
      {
        key: "secret_key",
        labelKey: "storage.secretKeyLabel",
        required: true,
        secret: true,
        placeholder: "xxxxxxxx",
      },
      {
        key: "bucket",
        labelKey: "storage.bucketLabel",
        required: true,
        placeholder: "my-bucket",
      },
      {
        key: "region",
        labelKey: "storage.regionLabel",
        required: true,
        placeholder: "cn-beijing",
      },
      {
        key: "endpoint",
        labelKey: "storage.endpointLabel",
        required: true,
        placeholder: "tos-cn-beijing.volces.com",
      },
    ],
  },
  {
    kind: "filesystem",
    nameKey: "storage.kindFilesystem",
    descKey: "storage.descFilesystem",
    color: "#52c41a",
    icon: storageBrandIcon("filesystem"),
    fields: [
      {
        key: "bucket",
        labelKey: "storage.rootDirLabel",
        requiredMessageKey: "storage.pleaseEnterRootDir",
        required: true,
        placeholder: "/data/agent-workspace",
      },
    ],
  },
  {
    kind: "shell",
    nameKey: "storage.kindShell",
    descKey: "storage.descShell",
    color: "#722ed1",
    icon: storageBrandIcon("shell"),
    fields: [
      {
        key: "bucket",
        labelKey: "storage.rootDirLabel",
        requiredMessageKey: "storage.pleaseEnterRootDir",
        required: true,
        placeholder: "/workspace",
      },
      { key: "region", labelKey: "storage.timeoutLabel", placeholder: "120" },
    ],
  },
  {
    kind: "docker",
    nameKey: "storage.kindDocker",
    descKey: "storage.descDocker",
    color: "#2496ed",
    icon: storageBrandIcon("docker"),
    fields: [
      {
        key: "bucket",
        labelKey: "storage.dockerImageLabel",
        requiredMessageKey: "storage.pleaseEnterDockerImage",
        required: true,
        placeholder: "python:3.12-slim",
      },
    ],
  },
  {
    kind: "opensandbox",
    nameKey: "storage.kindOpensandbox",
    descKey: "storage.descOpensandbox",
    color: "#0f766e",
    icon: storageBrandIcon("opensandbox"),
    fields: [
      {
        key: "bucket",
        labelKey: "storage.dockerImageLabel",
        requiredMessageKey: "storage.pleaseEnterDockerImage",
        required: true,
        placeholder: "python:3.12",
      },
      {
        key: "endpoint",
        labelKey: "storage.opensandboxDomainLabel",
        placeholder: "localhost:8080",
      },
      {
        key: "secret_key",
        labelKey: "storage.opensandboxApiKeyLabel",
        secret: true,
        placeholder: "sk-…",
      },
      {
        key: "region",
        labelKey: "storage.opensandboxProtocolLabel",
        placeholder: "http",
      },
    ],
  },
  {
    kind: "cubesandbox",
    nameKey: "storage.kindCubesandbox",
    descKey: "storage.descCubesandbox",
    color: "#4338ca",
    icon: storageBrandIcon("cubesandbox"),
    fields: [
      {
        key: "bucket",
        labelKey: "storage.cubesandboxTemplateLabel",
        requiredMessageKey: "storage.cubesandboxTemplateRequired",
        required: true,
        placeholder: "tpl-…",
      },
    ],
  },
  {
    kind: "postgres",
    nameKey: "storage.kindPostgres",
    descKey: "storage.descPostgres",
    color: "#336791",
    icon: storageBrandIcon("postgres"),
    fields: [
      {
        key: "endpoint",
        labelKey: "storage.hostLabel",
        requiredMessageKey: "storage.pleaseEnterHost",
        required: true,
        placeholder: "localhost:5432",
      },
      {
        key: "access_key",
        labelKey: "storage.dbUserLabel",
        requiredMessageKey: "storage.pleaseEnterDbUser",
        required: true,
        placeholder: "postgres",
      },
      {
        key: "secret_key",
        labelKey: "storage.dbPasswordLabel",
        requiredMessageKey: "storage.pleaseEnterDbPassword",
        required: true,
        secret: true,
        placeholder: "••••••••",
      },
      {
        key: "bucket",
        labelKey: "storage.dbNameLabel",
        requiredMessageKey: "storage.pleaseEnterDbName",
        required: true,
        placeholder: "mydb",
      },
      {
        key: "region",
        labelKey: "storage.dbSchemaLabel",
        placeholder: "public",
      },
    ],
  },
  {
    kind: "custom",
    nameKey: "storage.kindCustom",
    descKey: "storage.descCustom",
    color: "#7aa116",
    icon: storageBrandIcon("custom"),
    fields: [
      {
        key: "endpoint",
        labelKey: "storage.endpointLabel",
        placeholder: "https://...",
      },
      {
        key: "access_key",
        labelKey: "storage.accessKeyLabel",
        placeholder: "AKxxx",
      },
      {
        key: "secret_key",
        labelKey: "storage.secretKeyLabel",
        secret: true,
        placeholder: "SKxxx",
      },
      {
        key: "bucket",
        labelKey: "storage.bucketLabel",
        placeholder: "my-bucket",
      },
      {
        key: "region",
        labelKey: "storage.regionLabel",
        placeholder: "us-east-1",
      },
    ],
  },
  {
    kind: "webdav",
    nameKey: "storage.kindWebdav",
    descKey: "storage.descWebdav",
    color: "#3681F7",
    icon: storageBrandIcon("webdav"),
    fields: [
      {
        key: "endpoint",
        labelKey: "storage.endpointLabel",
        required: true,
        placeholder: "https://dav.example/remote.php/dav/files/user/",
      },
      {
        key: "access_key",
        labelKey: "storage.usernameLabel",
        placeholder: "username",
        secret: false,
      },
      {
        key: "secret_key",
        labelKey: "storage.passwordLabel",
        secret: true,
        placeholder: "password",
      },
    ],
  },
];

export const STORAGE_KINDS = STORAGE_TYPE_DEFS.map((t) => ({
  value: t.kind,
  labelKey: t.nameKey,
}));

/**
 * Custom backend types configured from dedicated actions rather than the
 * preset-types catalog tab.
 */
export const CUSTOM_STORAGE_TYPE_DEFS: StorageTypeDef[] = [
  {
    kind: "e2b_compat",
    nameKey: "storage.kindE2bCompat",
    descKey: "storage.descE2bCompat",
    color: "#1f2937",
    icon: <Terminal size={22} />,
    fields: [
      {
        key: "endpoint",
        labelKey: "storage.e2bCompatApiUrlLabel",
        requiredMessageKey: "storage.pleaseEnterEndpoint",
        required: true,
        placeholder: "https://api.example.com",
      },
      {
        key: "secret_key",
        labelKey: "storage.e2bCompatApiKeyLabel",
        secret: true,
        placeholder: "e2b_…",
      },
      {
        key: "bucket",
        labelKey: "storage.e2bCompatTemplateLabel",
        required: false,
        placeholder: "base",
      },
      {
        key: "region",
        labelKey: "storage.e2bCompatDomainLabel",
        placeholder: "sandbox.example.com",
      },
    ],
  },
];

/** Look up metadata across preset and custom storage backend types. */
export function findStorageTypeDef(kind: string): StorageTypeDef | undefined {
  const normalized = kind.toLowerCase();
  return (
    STORAGE_TYPE_DEFS.find((d) => d.kind === normalized) ??
    CUSTOM_STORAGE_TYPE_DEFS.find((d) => d.kind === normalized)
  );
}

export interface StorageTypeGroup {
  id: string;
  titleKey: string;
  kinds: readonly string[];
}

export const STORAGE_TYPE_GROUPS: StorageTypeGroup[] = [
  {
    id: "local",
    titleKey: "storage.groupLocal",
    kinds: ["filesystem", "shell"],
  },
  {
    id: "object",
    titleKey: "storage.groupObject",
    kinds: ["cos", "s3", "oss", "obs", "tos", "custom"],
  },
  {
    id: "sandbox",
    titleKey: "storage.groupSandbox",
    kinds: ["docker", "opensandbox", "cubesandbox", "e2b_compat"],
  },
  {
    id: "database",
    titleKey: "storage.groupDatabase",
    kinds: ["postgres"],
  },
  {
    id: "backup",
    titleKey: "storage.groupBackup",
    kinds: ["webdav"],
  },
];

/** Group a backend kind belongs to (local / object / sandbox / database). */
export function storageKindGroup(kind: string): StorageTypeGroup | undefined {
  const normalized = kind.toLowerCase();
  return STORAGE_TYPE_GROUPS.find((g) => g.kinds.includes(normalized));
}

export interface UseStorageBackendsResult {
  backends: StorageBackendRow[];
  loading: boolean;
  error: string | null;
  fetchAll: (opts?: { silent?: boolean }) => Promise<void>;
}

export function useStorageBackends(): UseStorageBackendsResult {
  const [backends, setBackends] = useState<StorageBackendRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAll = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const rows = await request<StorageBackendRow[]>(
        "/admin/storage-backends",
      );
      setBackends(Array.isArray(rows) ? rows : []);
      if (silent) setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载存储后端失败");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  return { backends, loading, error, fetchAll };
}
