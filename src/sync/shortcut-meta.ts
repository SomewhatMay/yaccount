/**
 * Privacy-safe metadata builder and deduplicated sync for the iOS Shortcut Bridge.
 *
 * Strictly emits ONLY:
 *   { categories: { id, name }[], containers: { id, name }[], vendorRecall: Record<string, { categoryId, containerId }> }
 * Zero balances, zero amounts, zero transaction history, zero notes.
 */

import { getStoredDeviceToken, getWorkerUrl, putShortcutMeta } from "@/auth/worker";
import { partitionArchivedGoalContainers } from "@/core/engine/archived-goal-containers";
import { activeRows, hideDistributionPieces } from "@/core/engine/ledger";
import type { Category, Container, Goal, Transaction } from "@/core/model";

export interface ShortcutMetaOption {
  id: string;
  name: string;
}

export interface ShortcutMetaPayload {
  categories: ShortcutMetaOption[];
  containers: ShortcutMetaOption[];
  vendorRecall: Record<string, { categoryId: string; containerId: string }>;
}

interface Usage {
  count: number;
  recent: string;
}

export const SHORTCUT_META_HASH_KEY = "yaccount.shortcut_meta_hash";
/** Stay safely under the Worker's 16 KB `PUT /shortcut/meta` body cap. */
const MAX_SHORTCUT_META_BYTES = 15_360;

function normalizeVendor(value: string): string {
  return value.trim().normalize("NFC").toLocaleLowerCase();
}

function touch(usage: Map<string, Usage>, id: string, row: Transaction): void {
  const recent = row.entered_at ?? `${row.date}T00:00:00.000Z`;
  const current = usage.get(id);
  usage.set(id, {
    count: (current?.count ?? 0) + 1,
    recent: current && current.recent > recent ? current.recent : recent,
  });
}

function rankByUsage<T extends { id: string; name: string }>(
  candidates: readonly T[],
  usage: Map<string, Usage>,
): T[] {
  return [...candidates].sort((a, b) => {
    const au = usage.get(a.id);
    const bu = usage.get(b.id);
    const count = (bu?.count ?? 0) - (au?.count ?? 0);
    if (count !== 0) return count;
    const recent = (bu?.recent ?? "").localeCompare(au?.recent ?? "");
    if (recent !== 0) return recent;
    const name = a.name.localeCompare(b.name);
    if (name !== 0) return name;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Build the privacy-safe metadata payload for the Cloudflare Worker KV.
 * - Active expense categories ranked by usage
 * - Active containers ranked by usage with archived-goal containers demoted
 * - Normalized `vendor -> { categoryId, containerId }` recall map from latest
 *   approved non-transfer, non-distribution-piece expenses
 */
export function buildShortcutMeta(input: {
  categories: readonly Category[];
  containers: readonly Container[];
  goals: readonly Goal[];
  transactions: readonly Transaction[];
}): ShortcutMetaPayload {
  const activeExpenseCategories = input.categories.filter(
    (c) => !c.is_archived && c.type === "expense",
  );
  const activeContainers = input.containers.filter((c) => !c.is_archived);
  const activeCategoryIds = new Set(activeExpenseCategories.map((c) => c.id));
  const activeContainerIds = new Set(activeContainers.map((c) => c.id));

  const categoryUsage = new Map<string, Usage>();
  const containerUsage = new Map<string, Usage>();
  const recallCandidates = new Map<
    string,
    { categoryId: string; containerId: string; recent: string; id: string }
  >();

  const liveExpenses = hideDistributionPieces(activeRows([...input.transactions]));
  for (const row of liveExpenses) {
    if (row.to_container_id !== null) continue;
    if (row.category_id && activeCategoryIds.has(row.category_id)) {
      touch(categoryUsage, row.category_id, row);
    }
    if (activeContainerIds.has(row.container_id)) {
      touch(containerUsage, row.container_id, row);
    }

    if (
      !row.category_id ||
      !activeCategoryIds.has(row.category_id) ||
      !activeContainerIds.has(row.container_id)
    ) {
      continue;
    }

    const key = normalizeVendor(row.vendor_source);
    if (!key) continue;
    const recent = row.entered_at ?? `${row.date}T00:00:00.000Z`;
    const prev = recallCandidates.get(key);
    if (!prev || recent > prev.recent || (recent === prev.recent && row.id > prev.id)) {
      recallCandidates.set(key, {
        categoryId: row.category_id,
        containerId: row.container_id,
        recent,
        id: row.id,
      });
    }
  }

  const rankedCategories = rankByUsage(activeExpenseCategories, categoryUsage).map(
    (c) => ({ id: c.id, name: c.name }),
  );

  const partitioned = partitionArchivedGoalContainers(activeContainers, input.goals);
  const rankedContainers = [
    ...rankByUsage(partitioned.primary, containerUsage),
    ...rankByUsage(partitioned.archivedGoal, containerUsage),
  ].map((c) => ({ id: c.id, name: c.name }));

  const byRecency = [...recallCandidates.entries()].sort(([ak, av], [bk, bv]) => {
    if (av.recent !== bv.recent) return av.recent < bv.recent ? 1 : -1;
    if (av.id !== bv.id) return av.id < bv.id ? 1 : -1;
    return ak < bk ? -1 : ak > bk ? 1 : 0;
  });

  const encoder = new TextEncoder();
  let totalBytes = encoder.encode(
    JSON.stringify({
      categories: rankedCategories,
      containers: rankedContainers,
      vendorRecall: {},
    }),
  ).byteLength;

  const kept: Array<[string, { categoryId: string; containerId: string }]> = [];
  for (const [key, match] of byRecency) {
    const value = {
      categoryId: match.categoryId,
      containerId: match.containerId,
    };
    const entryBytes =
      encoder.encode(`${JSON.stringify(key)}:${JSON.stringify(value)}`).byteLength +
      (kept.length > 0 ? 1 : 0);
    if (totalBytes + entryBytes > MAX_SHORTCUT_META_BYTES) break;
    kept.push([key, value]);
    totalBytes += entryBytes;
  }

  kept.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const vendorRecall: Record<string, { categoryId: string; containerId: string }> = {};
  for (const [key, value] of kept) {
    vendorRecall[key] = value;
  }

  return {
    categories: rankedCategories,
    containers: rankedContainers,
    vendorRecall,
  };
}

/** Deterministic FNV-1a 64-bit hex hash of the canonical JSON payload for dedupe. */
export function hashShortcutMeta(meta: ShortcutMetaPayload): string {
  const json = JSON.stringify(meta);
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export interface SyncShortcutMetaDeps {
  workerUrl?: string;
  deviceToken?: string | null;
  fetch?: typeof fetch;
  readHash?: () => string | null;
  writeHash?: (hash: string) => void;
}

function defaultReadHash(): string | null {
  try {
    return typeof window !== "undefined"
      ? window.localStorage.getItem(SHORTCUT_META_HASH_KEY)
      : null;
  } catch {
    return null;
  }
}

function defaultWriteHash(hash: string): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(SHORTCUT_META_HASH_KEY, hash);
    }
  } catch {
    /* ignore */
  }
}

export function clearShortcutMetaHash(
  storage: Storage | null = typeof window !== "undefined" ? window.localStorage : null,
): void {
  try {
    storage?.removeItem(SHORTCUT_META_HASH_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Push shortcut metadata to `PUT /shortcut/meta` if and only if:
 * - Worker URL is configured and a `pwa_token` is present, AND
 * - The stable metadata hash differs from the last synced hash.
 *
 * Best-effort: never throws so Drive sync is never disrupted.
 */
export async function syncShortcutMetaIfChanged(
  meta: ShortcutMetaPayload,
  deps: SyncShortcutMetaDeps = {},
): Promise<boolean> {
  const workerUrl = deps.workerUrl ?? getWorkerUrl();
  const deviceToken =
    deps.deviceToken !== undefined ? deps.deviceToken : getStoredDeviceToken();
  if (!workerUrl || !deviceToken) return false;

  const readHash = deps.readHash ?? defaultReadHash;
  const writeHash = deps.writeHash ?? defaultWriteHash;
  const nextHash = hashShortcutMeta(meta);
  if (readHash() === nextHash) return false;

  try {
    await putShortcutMeta(meta, workerUrl, deps.fetch ?? fetch, deviceToken);
    writeHash(nextHash);
    return true;
  } catch {
    return false;
  }
}
