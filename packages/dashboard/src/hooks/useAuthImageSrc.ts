import { useLayoutEffect, useRef, useState } from "react";
import { requestBlob } from "../api/request";
import {
  asImageBlob,
  isDataUrl,
  needsAuthBlobFetch,
} from "../utils/toolMediaBlocks";

export type AuthImageLoadState = "loading" | "ready" | "error";

type HeldAuthImage = {
  url: string;
  filename?: string;
  objectUrl?: string;
};

type AuthImageCacheEntry = {
  objectUrl?: string;
  refs: number;
  inflight?: Promise<string>;
};

const AUTH_IMAGE_CACHE_LIMIT = 32;
const authImageCache = new Map<string, AuthImageCacheEntry>();

/** Uploaded portraits use the browser HTTP cache rather than the local Blob cache. */
export function isCacheableAvatarUrl(url: string): boolean {
  const path = url.startsWith("http")
    ? new URL(url).pathname
    : url.split("?")[0];
  return (
    path.endsWith("/avatar") ||
    /^\/api\/connectors\/custom-mcp\/avatars\/[^/]+$/.test(path)
  );
}

function touchAuthImage(key: string, entry: AuthImageCacheEntry): void {
  authImageCache.delete(key);
  authImageCache.set(key, entry);
}

function evictIdleAuthImages(): void {
  let idle = 0;
  for (const entry of authImageCache.values()) {
    if (entry.refs <= 0 && !entry.inflight) idle += 1;
  }
  if (idle <= AUTH_IMAGE_CACHE_LIMIT) return;
  for (const [key, entry] of authImageCache) {
    if (idle <= AUTH_IMAGE_CACHE_LIMIT) break;
    if (entry.refs > 0 || entry.inflight) continue;
    if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
    authImageCache.delete(key);
    idle -= 1;
  }
}

function apiPathFromUrl(url: string): string {
  if (url.startsWith("http")) {
    const parsed = new URL(url);
    return parsed.pathname.replace(/^\/api/, "") + parsed.search;
  }
  return url.replace(/^\/api/, "");
}

export async function fetchAuthImageBlob(
  url: string,
  filename?: string,
): Promise<Blob> {
  if (isDataUrl(url)) {
    const res = await fetch(url);
    return asImageBlob(await res.blob(), filename);
  }
  const blob = await requestBlob(apiPathFromUrl(url), {
    cache: isCacheableAvatarUrl(url) ? "default" : "no-store",
    consumeRenewedAccessToken: !isCacheableAvatarUrl(url),
  });
  return asImageBlob(blob, filename);
}

function cacheKey(url: string, filename?: string): string {
  return filename ? `${url}\0${filename}` : url;
}

export function acquireAuthImageSrc(
  url: string,
  filename?: string,
): Promise<string> {
  if (isCacheableAvatarUrl(url)) {
    return fetchAuthImageBlob(url, filename).then((blob) =>
      URL.createObjectURL(blob),
    );
  }
  const key = cacheKey(url, filename);
  let entry = authImageCache.get(key);
  if (!entry) {
    entry = { refs: 0 };
    authImageCache.set(key, entry);
  }
  entry.refs += 1;
  if (entry.objectUrl) {
    touchAuthImage(key, entry);
    return Promise.resolve(entry.objectUrl);
  }
  if (!entry.inflight) {
    const pending = entry;
    pending.inflight = fetchAuthImageBlob(url, filename)
      .then((blob) => {
        const objectUrl = URL.createObjectURL(blob);
        pending.objectUrl = objectUrl;
        pending.inflight = undefined;
        touchAuthImage(key, pending);
        evictIdleAuthImages();
        return objectUrl;
      })
      .catch((err: unknown) => {
        pending.inflight = undefined;
        if (pending.refs <= 0) {
          authImageCache.delete(key);
        }
        throw err;
      });
  }
  if (!entry.inflight) {
    throw new Error("auth image cache missing inflight");
  }
  return entry.inflight;
}

export function releaseAuthImageSrc(
  url: string,
  filename?: string,
  objectUrl?: string,
): void {
  if (isCacheableAvatarUrl(url)) {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    return;
  }
  const key = cacheKey(url, filename);
  const entry = authImageCache.get(key);
  if (!entry) return;
  entry.refs -= 1;
  if (entry.refs > 0 || entry.inflight) return;
  touchAuthImage(key, entry);
  evictIdleAuthImages();
}

function releaseHeld(held: HeldAuthImage | undefined): void {
  if (!held) return;
  releaseAuthImageSrc(held.url, held.filename, held.objectUrl);
}

/** Load JWT-protected or data-URL images into a blob object URL. */
export function useAuthImageSrc(
  url: string,
  filename?: string,
): {
  src: string;
  loadState: AuthImageLoadState;
  setSrc: React.Dispatch<React.SetStateAction<string>>;
} {
  const needsFetch = needsAuthBlobFetch(url) || isDataUrl(url);
  const [src, setSrc] = useState(() => (needsFetch ? "" : url));
  const [loadState, setLoadState] = useState<AuthImageLoadState>(() =>
    needsFetch ? "loading" : "ready",
  );
  const heldRef = useRef<HeldAuthImage | undefined>(undefined);

  useLayoutEffect(() => {
    if (!needsAuthBlobFetch(url) && !isDataUrl(url)) {
      releaseHeld(heldRef.current);
      heldRef.current = undefined;
      setSrc(url);
      setLoadState("ready");
      return;
    }

    let cancelled = false;
    setLoadState("loading");

    const load = async () => {
      try {
        const objectUrl = await acquireAuthImageSrc(url, filename);
        if (cancelled) {
          releaseAuthImageSrc(url, filename, objectUrl);
          return;
        }
        if (
          heldRef.current &&
          (heldRef.current.url !== url || heldRef.current.filename !== filename)
        ) {
          releaseHeld(heldRef.current);
        }
        heldRef.current = {
          url,
          filename,
          objectUrl: isCacheableAvatarUrl(url) ? objectUrl : undefined,
        };
        setSrc(objectUrl);
        setLoadState("ready");
      } catch {
        releaseAuthImageSrc(url, filename);
        if (!cancelled) {
          setSrc("");
          setLoadState("error");
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [url, filename]);

  useLayoutEffect(() => {
    return () => {
      releaseHeld(heldRef.current);
      heldRef.current = undefined;
    };
  }, []);

  return { src, loadState, setSrc };
}
