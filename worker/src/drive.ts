/**
 * Minimal Google Drive AppData client for appending `transaction.create` ops to
 * `yaccount/ledger_shortcut.json` with self-truncation against `snapshot.json`.
 *
 * Matches drivestore's `rootName: "yaccount"` layout in `appDataFolder` so
 * Yaccount's existing checkpointer picks up `ledger_shortcut.json` automatically
 * on the next sync cycle without any changes to `drivestore` or `checkpointer.ts`.
 */

import type { ShortcutOp } from "./shortcut";

const DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";
const ROOT_FOLDER_NAME = "yaccount";
const SHORTCUT_LEDGER_NAME = "ledger_shortcut.json";
const SNAPSHOT_NAME = "snapshot.json";

interface DriveFileEntry {
  id: string;
  name: string;
}

async function driveJson<T>(
  url: string,
  accessToken: string,
  fetchImpl: typeof fetch,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetchImpl(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error(`Drive API error (${res.status})`);
  }
  return (await res.json()) as T;
}

async function findOrCreateRootFolder(
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const q = encodeURIComponent(
    `name = '${ROOT_FOLDER_NAME}' and 'appDataFolder' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
  );
  const list = await driveJson<{ files?: DriveFileEntry[] }>(
    `${DRIVE_FILES_API}?spaces=appDataFolder&fields=files(id,name)&q=${q}`,
    accessToken,
    fetchImpl,
  );
  const existing = list.files?.[0];
  if (existing) return existing.id;

  const created = await driveJson<{ id: string }>(
    DRIVE_FILES_API,
    accessToken,
    fetchImpl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: ROOT_FOLDER_NAME,
        mimeType: "application/vnd.google-apps.folder",
        parents: ["appDataFolder"],
      }),
    },
  );
  return created.id;
}

async function listFolderFiles(
  folderId: string,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<DriveFileEntry[]> {
  const q = encodeURIComponent(
    `'${folderId}' in parents and trashed = false and (name = '${SHORTCUT_LEDGER_NAME}' or name = '${SNAPSHOT_NAME}')`,
  );
  const files: DriveFileEntry[] = [];
  let pageToken: string | undefined;
  do {
    const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
    const list = await driveJson<{
      files?: DriveFileEntry[];
      nextPageToken?: string;
    }>(
      `${DRIVE_FILES_API}?spaces=appDataFolder&fields=nextPageToken,files(id,name)&q=${q}${tokenParam}`,
      accessToken,
      fetchImpl,
    );
    if (list.files) files.push(...list.files);
    pageToken = list.nextPageToken || undefined;
  } while (pageToken);
  return files;
}

async function downloadText(
  fileId: string,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const res = await fetchImpl(`${DRIVE_FILES_API}/${fileId}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Drive download error (${res.status})`);
  return res.text();
}

function parseJsonlOps(text: string): Array<{ id: string }> {
  const out: Array<{ id: string }> = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as { id?: unknown };
      if (typeof parsed?.id === "string") {
        out.push(parsed as { id: string });
      }
    } catch {
      // Ignore torn/corrupt lines
    }
  }
  return out;
}

function parseSnapshotOpIds(text: string): Set<string> {
  const ids = new Set<string>();
  try {
    const parsed = JSON.parse(text) as { ops?: Array<{ id?: unknown }> };
    if (Array.isArray(parsed?.ops)) {
      for (const op of parsed.ops) {
        if (typeof op?.id === "string") ids.add(op.id);
      }
    }
  } catch {
    // Ignore corrupt snapshot
  }
  return ids;
}

async function createLedgerFile(
  folderId: string,
  content: string,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const boundary = `yaccount_${crypto.randomUUID().replace(/-/g, "")}`;
  const metadata = JSON.stringify({
    name: SHORTCUT_LEDGER_NAME,
    parents: [folderId],
    mimeType: "application/x-ndjson",
  });
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/x-ndjson; charset=UTF-8\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;

  const res = await fetchImpl(`${DRIVE_UPLOAD_API}?uploadType=multipart`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!res.ok) {
    throw new Error(`Drive create error (${res.status})`);
  }
}

async function updateLedgerFile(
  fileId: string,
  content: string,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const res = await fetchImpl(`${DRIVE_UPLOAD_API}/${fileId}?uploadType=media`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/x-ndjson; charset=UTF-8",
    },
    body: content,
  });
  if (!res.ok) {
    throw new Error(`Drive update error (${res.status})`);
  }
}

/**
 * Append `op` to `yaccount/ledger_shortcut.json` in Google Drive AppData.
 * - Creates the file if missing / 404 (e.g. after `runDriveReset`).
 * - When the existing file is non-empty, self-truncates any ops already folded
 *   into `snapshot.json` before appending `op`.
 */
export async function appendShortcutOp(
  accessToken: string,
  op: ShortcutOp,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const folderId = await findOrCreateRootFolder(accessToken, fetchImpl);
  const files = await listFolderFiles(folderId, accessToken, fetchImpl);
  const ledgerFile = files.find((f) => f.name === SHORTCUT_LEDGER_NAME);
  const snapshotFile = files.find((f) => f.name === SNAPSHOT_NAME);

  let survivingOps: unknown[] = [];
  let ledgerExists = false;

  if (ledgerFile) {
    const existingText = await downloadText(ledgerFile.id, accessToken, fetchImpl);
    if (existingText !== null) {
      ledgerExists = true;
      if (existingText.trim().length > 0) {
        const existingOps = parseJsonlOps(existingText);
        let foldedIds = new Set<string>();
        if (snapshotFile) {
          const snapText = await downloadText(snapshotFile.id, accessToken, fetchImpl);
          if (snapText) foldedIds = parseSnapshotOpIds(snapText);
        }
        survivingOps = existingOps.filter((item) => !foldedIds.has(item.id));
      }
    }
  }

  survivingOps.push(op);
  const nextContent = survivingOps.map((item) => JSON.stringify(item)).join("\n") + "\n";

  if (ledgerFile && ledgerExists) {
    await updateLedgerFile(ledgerFile.id, nextContent, accessToken, fetchImpl);
  } else {
    await createLedgerFile(folderId, nextContent, accessToken, fetchImpl);
  }
}
