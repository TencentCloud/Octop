import { getAuthToken } from "../../api/request";

const BLOCKED_PROXY_PREFIXES = [
  "/auth/login",
  "/auth/password",
  "/auth/mfa",
  "/auth/passkey",
  "/auth/device",
  "/setup",
];

const ALLOWED_PROXY_METHODS = /^(GET|POST|PUT|PATCH|DELETE)$/i;

export function normalizeProxyApiPath(rawPath: unknown): string | null {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (trimmed.includes("://")) return null;
  const stripped = trimmed.startsWith("/api/")
    ? trimmed.slice(4)
    : trimmed === "/api"
      ? "/"
      : trimmed;
  const lower = stripped.toLowerCase();
  for (const prefix of BLOCKED_PROXY_PREFIXES) {
    if (lower === prefix || lower.startsWith(`${prefix}/`)) return null;
  }
  return stripped;
}

export function isStaticAvatarAssetPath(rawPath: unknown): rawPath is string {
  if (typeof rawPath !== "string") return false;
  const trimmed = rawPath.trim();
  return (
    trimmed.startsWith("/experts/avatars/") &&
    !trimmed.includes("..") &&
    !trimmed.includes("://")
  );
}

export function buildProxyRequestInit(
  rawMethod: unknown,
  rawBody: unknown,
): RequestInit {
  const method =
    typeof rawMethod === "string" && ALLOWED_PROXY_METHODS.test(rawMethod)
      ? rawMethod.toUpperCase()
      : "GET";
  const init: RequestInit = { method };
  if (rawBody !== undefined && method !== "GET") {
    init.body = typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody);
  }
  return init;
}

export async function fetchAsDataUrl(
  url: string,
  withAuth: boolean,
  init: RequestInit = {},
): Promise<string> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (withAuth) {
    const token = getAuthToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, {
    method: init.method ?? "GET",
    body: init.body,
    headers,
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const blob = await res.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Failed to read asset"));
    reader.onerror = () => reject(new Error("Failed to read asset"));
    reader.readAsDataURL(blob);
  });
}
