/** Maximum attachments per message (aligned with PRD §6). */
export const MAX_CHAT_UPLOAD_FILES = 20;

export const MESSAGE_IMAGE_DRAG_MIME = "application/x-octop-message-image";

export interface MessageImageDragPayload {
  url: string;
  filename?: string;
  workspacePath?: string;
  mediaType?: string;
}

export interface DropSnapshot {
  entries: FileSystemEntry[];
  directoryEntries: FileSystemDirectoryEntry[];
  files: File[];
  /** True when the drop contained at least one file or folder item. */
  hadFileItems: boolean;
  /** True when the drop contained at least one directory entry. */
  hasDirectories: boolean;
  /** True when non-disk items (e.g. webpage link / temp object) were dropped without files. */
  nonDiskItems: boolean;
  /** Parsed internal message image drag payload when present. */
  messageImagePayload: MessageImageDragPayload | null;
}

export interface CollectedDrop {
  files: File[];
  truncated: boolean;
  skippedDirectories: number;
}

function readEntryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

function readAllDirectoryEntries(
  reader: FileSystemDirectoryReader,
): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const all: FileSystemEntry[] = [];
    const readBatch = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(all);
          return;
        }
        all.push(...batch);
        readBatch();
      }, reject);
    };
    readBatch();
  });
}

/** Collect a bounded directory tree structure without reading file contents. */
export async function collectDirectoryTree(
  entry: FileSystemDirectoryEntry,
  maxEntries = 200,
): Promise<{ name: string; paths: string[]; fileCount: number }> {
  const paths: string[] = [];
  let fileCount = 0;

  const walk = async (dir: FileSystemDirectoryEntry, prefix: string) => {
    if (paths.length >= maxEntries) return;
    const reader = dir.createReader();
    const children = await readAllDirectoryEntries(reader);
    for (const child of children) {
      if (paths.length >= maxEntries) return;
      const rel = prefix ? `${prefix}/${child.name}` : child.name;
      if (child.isDirectory) {
        paths.push(`${rel}/`);
        await walk(child as FileSystemDirectoryEntry, rel);
      } else {
        paths.push(rel);
        fileCount += 1;
      }
    }
  };

  await walk(entry, "");
  return { name: entry.name || "folder", paths, fileCount };
}

/** Returns true when another entry exists past the cap. */
async function collectEntryFiles(
  entry: FileSystemEntry,
  out: File[],
  max: number,
): Promise<boolean> {
  if (out.length >= max) return true;
  if (entry.isFile) {
    out.push(await readEntryFile(entry as FileSystemFileEntry));
    return false;
  }
  if (!entry.isDirectory) return false;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const children = await readAllDirectoryEntries(reader);
  for (const child of children) {
    if (await collectEntryFiles(child, out, max)) return true;
  }
  return false;
}

export function dragHasMessageImage(
  dataTransfer: DataTransfer | null,
): boolean {
  if (!dataTransfer?.types) return false;
  return Array.from(dataTransfer.types).includes(MESSAGE_IMAGE_DRAG_MIME);
}

export function dragHasFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer?.types) return false;
  const types = Array.from(dataTransfer.types);
  if (types.includes(MESSAGE_IMAGE_DRAG_MIME)) return false;
  return types.includes("Files");
}

function parseMessageImagePayload(
  dataTransfer: DataTransfer,
): MessageImageDragPayload | null {
  try {
    const raw =
      typeof dataTransfer.getData === "function"
        ? dataTransfer.getData(MESSAGE_IMAGE_DRAG_MIME)
        : "";
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MessageImageDragPayload>;
    if (!parsed || typeof parsed.url !== "string" || !parsed.url.trim()) {
      return null;
    }
    return {
      url: parsed.url,
      ...(typeof parsed.filename === "string"
        ? { filename: parsed.filename }
        : {}),
      ...(typeof parsed.workspacePath === "string"
        ? { workspacePath: parsed.workspacePath }
        : {}),
      ...(typeof parsed.mediaType === "string"
        ? { mediaType: parsed.mediaType }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Capture drop payload synchronously. Directory entries stay readable after
 * the drop event ends; ``File`` objects from ``getAsFile`` must be taken now.
 */
export function snapshotDroppedEntries(
  dataTransfer: DataTransfer | null,
): DropSnapshot {
  if (!dataTransfer) {
    return {
      entries: [],
      directoryEntries: [],
      files: [],
      hadFileItems: false,
      hasDirectories: false,
      nonDiskItems: false,
      messageImagePayload: null,
    };
  }

  const messageImagePayload = dragHasMessageImage(dataTransfer)
    ? parseMessageImagePayload(dataTransfer)
    : null;
  if (messageImagePayload) {
    return {
      entries: [],
      directoryEntries: [],
      files: [],
      hadFileItems: false,
      hasDirectories: false,
      nonDiskItems: false,
      messageImagePayload,
    };
  }

  const entries: FileSystemEntry[] = [];
  const directoryEntries: FileSystemDirectoryEntry[] = [];
  const loose: File[] = [];
  const items = dataTransfer.items;
  let sawFileItem = false;
  let sawNonFileItem = false;

  if (items && items.length > 0) {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item) continue;
      if (item.kind !== "file") {
        sawNonFileItem = true;
        continue;
      }
      sawFileItem = true;
      const entry =
        typeof item.webkitGetAsEntry === "function"
          ? item.webkitGetAsEntry()
          : null;
      if (entry) {
        if (entry.isDirectory) {
          directoryEntries.push(entry as FileSystemDirectoryEntry);
        }
        entries.push(entry);
        continue;
      }
      const file = item.getAsFile();
      if (file) loose.push(file);
    }
  }

  if (sawFileItem) {
    const emptyNonDisk =
      entries.length === 0 && loose.length === 0 && sawNonFileItem;
    return {
      entries,
      directoryEntries,
      files: loose,
      hadFileItems: true,
      hasDirectories: directoryEntries.length > 0,
      nonDiskItems: emptyNonDisk,
      messageImagePayload: null,
    };
  }

  const fallback = Array.from(dataTransfer.files ?? []);
  const types = Array.from(dataTransfer.types ?? []);
  const nonDiskItems =
    fallback.length === 0 &&
    (types.includes("text/uri-list") || types.includes("text/html"));
  return {
    entries: [],
    directoryEntries: [],
    files: fallback,
    hadFileItems: fallback.length > 0,
    hasDirectories: false,
    nonDiskItems,
    messageImagePayload: null,
  };
}

export async function filesFromSnapshot(
  snapshot: DropSnapshot,
  options?: { ignoreDirectories?: boolean; maxFiles?: number },
): Promise<CollectedDrop> {
  const max = options?.maxFiles ?? MAX_CHAT_UPLOAD_FILES;
  const ignoreDirectories = options?.ignoreDirectories ?? false;
  const out: File[] = [];
  let truncated = false;
  let skippedDirectories = 0;

  for (const entry of snapshot.entries) {
    if (entry.isDirectory && ignoreDirectories) {
      skippedDirectories += 1;
      continue;
    }
    if (await collectEntryFiles(entry, out, max)) {
      truncated = true;
      break;
    }
  }
  if (!truncated) {
    const room = max - out.length;
    if (snapshot.files.length > room) {
      out.push(...snapshot.files.slice(0, room));
      truncated = true;
    } else {
      out.push(...snapshot.files);
    }
  }
  return { files: out, truncated, skippedDirectories };
}
