/**
 * Shortcut metadata validation, suggestion pinning, and expense op construction.
 * Pure, dependency-free TypeScript shared by the Cloudflare Worker and Vitest.
 */

export const MAX_BODY_BYTES = 16 * 1024;
export const DEFAULT_TIMEZONE = "UTC";

export interface ShortcutOption {
  id: string;
  name: string;
}

export interface VendorRecallEntry {
  categoryId: string;
  containerId: string;
}

export interface ShortcutMeta {
  categories: ShortcutOption[];
  containers: ShortcutOption[];
  vendorRecall: Record<string, VendorRecallEntry>;
}

export interface ShortcutSuggestResponse {
  categories: ShortcutOption[];
  containers: ShortcutOption[];
  suggestedCategoryId: string | null;
  suggestedContainerId: string | null;
}

export interface ShortcutTransactionRow {
  id: string;
  date: string;
  amount: number;
  vendor_source: string;
  category_id: string | null;
  container_id: string;
  to_container_id: null;
  is_template: false;
  template_name: null;
  inbox_status: "pending" | "approved";
  recurring_rule_id: null;
  recurring_occurrence_date: null;
  notes: string | null;
  reverses_id: null;
  entered_at: string;
  distribution_preset_id: null;
  distribution_parent_id: null;
  yearMonth: string;
}

export interface ShortcutOp {
  id: string;
  ts: string;
  type: "transaction.create";
  payload: { row: ShortcutTransactionRow };
}

export function normalizeVendor(value: string): string {
  return value.trim().normalize("NFC").toLocaleLowerCase();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const allowedSet = new Set(allowed);
  return Object.keys(obj).every((k) => allowedSet.has(k));
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Strictly validate shortcut metadata against the privacy allowlist.
 * Rejects any unknown/extra fields so balances, amounts, history, or notes
 * can never be written to KV.
 */
export function validateShortcutMeta(
  raw: unknown,
): { ok: true; meta: ShortcutMeta } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "Metadata must be a JSON object" };
  }
  if (!hasOnlyKeys(raw, ["categories", "containers", "vendorRecall"])) {
    return { ok: false, error: "Metadata contains disallowed fields" };
  }
  if (!Array.isArray(raw.categories) || !Array.isArray(raw.containers)) {
    return { ok: false, error: "categories and containers must be arrays" };
  }
  if (!isPlainObject(raw.vendorRecall)) {
    return { ok: false, error: "vendorRecall must be an object" };
  }

  const categories: ShortcutOption[] = [];
  for (const item of raw.categories) {
    if (
      !isPlainObject(item) ||
      !hasOnlyKeys(item, ["id", "name"]) ||
      !isNonEmptyString(item.id) ||
      !isNonEmptyString(item.name)
    ) {
      return { ok: false, error: "Invalid category entry" };
    }
    categories.push({ id: item.id, name: item.name });
  }

  const containers: ShortcutOption[] = [];
  for (const item of raw.containers) {
    if (
      !isPlainObject(item) ||
      !hasOnlyKeys(item, ["id", "name"]) ||
      !isNonEmptyString(item.id) ||
      !isNonEmptyString(item.name)
    ) {
      return { ok: false, error: "Invalid container entry" };
    }
    containers.push({ id: item.id, name: item.name });
  }

  const vendorRecall: Record<string, VendorRecallEntry> = {};
  for (const [vendorKey, entry] of Object.entries(raw.vendorRecall)) {
    if (
      !isNonEmptyString(vendorKey) ||
      !isPlainObject(entry) ||
      !hasOnlyKeys(entry, ["categoryId", "containerId"]) ||
      !isNonEmptyString(entry.categoryId) ||
      !isNonEmptyString(entry.containerId)
    ) {
      return { ok: false, error: "Invalid vendorRecall entry" };
    }
    vendorRecall[normalizeVendor(vendorKey)] = {
      categoryId: entry.categoryId,
      containerId: entry.containerId,
    };
  }

  return { ok: true, meta: { categories, containers, vendorRecall } };
}

function pinFirst(options: ShortcutOption[], targetId: string | null): ShortcutOption[] {
  if (!targetId) return [...options];
  const idx = options.findIndex((o) => o.id === targetId);
  if (idx <= 0) return [...options];
  return [options[idx]!, ...options.slice(0, idx), ...options.slice(idx + 1)];
}

export function buildSuggestResponse(
  meta: ShortcutMeta,
  vendor: string,
): ShortcutSuggestResponse {
  const key = normalizeVendor(vendor);
  const recalled = key ? meta.vendorRecall[key] : undefined;

  const suggestedCategoryId =
    recalled && meta.categories.some((c) => c.id === recalled.categoryId)
      ? recalled.categoryId
      : null;
  const suggestedContainerId =
    recalled && meta.containers.some((c) => c.id === recalled.containerId)
      ? recalled.containerId
      : null;

  return {
    categories: pinFirst(meta.categories, suggestedCategoryId),
    containers: pinFirst(meta.containers, suggestedContainerId),
    suggestedCategoryId,
    suggestedContainerId,
  };
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isCalendarDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m! < 1 || m! > 12 || d! < 1) return false;
  return d! <= new Date(Date.UTC(y!, m!, 0)).getUTCDate();
}

function formatDateInTimeZone(date: Date, timeZone: string): string | null {
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const parts = formatter.formatToParts(date);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (!year || !month || !day) return null;
    return `${year}-${month}-${day}`;
  } catch {
    return null;
  }
}

function formatUsdNegative(cents: number): string {
  const abs = Math.abs(cents);
  return `-$${(abs / 100).toFixed(2)}`;
}

const ALLOWED_EXPENSE_KEYS = [
  "amount",
  "vendor",
  "category_id",
  "container_id",
  "date",
  "tz",
  "notes",
] as const;

export function validateAndBuildExpenseOp(
  raw: unknown,
  meta: ShortcutMeta | null,
  now: Date = new Date(),
  defaultTimezone: string = DEFAULT_TIMEZONE,
): { ok: true; op: ShortcutOp; message: string } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "Payload must be a JSON object" };
  }
  if (!hasOnlyKeys(raw, ALLOWED_EXPENSE_KEYS)) {
    return { ok: false, error: "Payload contains unknown fields" };
  }

  // Amount: positive number (or numeric string), rounded half-up to negative safe integer cents.
  const amountNum =
    typeof raw.amount === "number"
      ? raw.amount
      : typeof raw.amount === "string" && raw.amount.trim() !== ""
        ? Number(raw.amount.trim())
        : Number.NaN;
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    return { ok: false, error: "amount must be a positive number" };
  }
  const positiveCents = Math.floor(amountNum * 100 + 0.5 + 1e-12);
  if (!Number.isSafeInteger(positiveCents) || positiveCents <= 0) {
    return { ok: false, error: "amount out of safe range" };
  }
  const signedCents = -positiveCents;

  if (!isNonEmptyString(raw.vendor)) {
    return { ok: false, error: "vendor must be a non-empty string" };
  }
  const vendor = raw.vendor.trim();

  const fallbackTz =
    typeof defaultTimezone === "string" && defaultTimezone.trim().length > 0
      ? defaultTimezone.trim()
      : DEFAULT_TIMEZONE;
  const tz =
    raw.tz === undefined || raw.tz === null || raw.tz === ""
      ? fallbackTz
      : typeof raw.tz === "string"
        ? raw.tz.trim()
        : null;
  if (!tz) {
    return { ok: false, error: "tz must be a valid IANA timezone string" };
  }

  let dateStr: string;
  if (raw.date === undefined || raw.date === null || raw.date === "") {
    const derived = formatDateInTimeZone(now, tz);
    if (!derived) {
      return { ok: false, error: `Invalid timezone: ${tz}` };
    }
    dateStr = derived;
  } else if (typeof raw.date === "string" && isCalendarDate(raw.date.trim())) {
    // Still validate tz if explicitly provided
    if (formatDateInTimeZone(now, tz) === null) {
      return { ok: false, error: `Invalid timezone: ${tz}` };
    }
    dateStr = raw.date.trim();
  } else {
    return { ok: false, error: "date must be a real calendar date YYYY-MM-DD" };
  }

  const categoryId =
    raw.category_id === undefined || raw.category_id === null || raw.category_id === ""
      ? null
      : typeof raw.category_id === "string" && raw.category_id.trim().length > 0
        ? raw.category_id.trim()
        : undefined;
  if (categoryId === undefined) {
    return { ok: false, error: "category_id must be a string or null" };
  }

  const containerId =
    raw.container_id === undefined || raw.container_id === null || raw.container_id === ""
      ? "general"
      : typeof raw.container_id === "string" && raw.container_id.trim().length > 0
        ? raw.container_id.trim()
        : null;
  if (!containerId) {
    return { ok: false, error: "container_id must be a non-empty string" };
  }

  const notes =
    raw.notes === undefined || raw.notes === null
      ? null
      : typeof raw.notes === "string"
        ? raw.notes.trim() || null
        : undefined;
  if (notes === undefined) {
    return { ok: false, error: "notes must be a string or null" };
  }

  const ts = now.toISOString();
  const txId = crypto.randomUUID();
  const opId = crypto.randomUUID();

  const row: ShortcutTransactionRow = {
    id: txId,
    date: dateStr,
    amount: signedCents,
    vendor_source: vendor,
    category_id: categoryId,
    container_id: containerId,
    to_container_id: null,
    is_template: false,
    template_name: null,
    inbox_status: categoryId ? "approved" : "pending",
    recurring_rule_id: null,
    recurring_occurrence_date: null,
    notes,
    reverses_id: null,
    entered_at: ts,
    distribution_preset_id: null,
    distribution_parent_id: null,
    yearMonth: dateStr.slice(0, 7),
  };

  const op: ShortcutOp = {
    id: opId,
    ts,
    type: "transaction.create",
    payload: { row },
  };

  const amountLabel = formatUsdNegative(signedCents);
  let message: string;
  if (!categoryId) {
    message = `Logged ${amountLabel} at ${vendor} to Inbox`;
  } else {
    const catName = meta?.categories.find((c) => c.id === categoryId)?.name;
    const contName = meta?.containers.find((c) => c.id === containerId)?.name;
    const suffix =
      catName && contName
        ? ` (${catName} · ${contName})`
        : catName
          ? ` (${catName})`
          : "";
    message = `Logged ${amountLabel} at ${vendor}${suffix}`;
  }

  return { ok: true, op, message };
}
