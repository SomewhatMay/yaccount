import { describe, expect, it } from "vitest";
import { TransactionSchema } from "@/core/model";
import {
  buildSuggestResponse,
  validateAndBuildExpenseOp,
  validateShortcutMeta,
  type ShortcutMeta,
} from "./shortcut";

const sampleMeta: ShortcutMeta = {
  categories: [
    { id: "cat-groceries", name: "Groceries" },
    { id: "cat-coffee", name: "Coffee" },
    { id: "cat-dining", name: "Dining" },
  ],
  containers: [
    { id: "general", name: "General" },
    { id: "cont-card", name: "Credit Card" },
    { id: "cont-cash", name: "Cash" },
  ],
  vendorRecall: {
    "blue bottle": { categoryId: "cat-coffee", containerId: "cont-card" },
  },
};

describe("worker/shortcut metadata validation", () => {
  it("accepts valid privacy-safe shortcut metadata", () => {
    const res = validateShortcutMeta(sampleMeta);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.meta).toEqual(sampleMeta);
    }
  });

  it("rejects extra top-level fields such as balances or history", () => {
    const res = validateShortcutMeta({
      ...sampleMeta,
      balances: { general: 50000 },
    });
    expect(res.ok).toBe(false);
  });

  it("rejects extra fields on category, container, or vendorRecall entries", () => {
    expect(
      validateShortcutMeta({
        ...sampleMeta,
        containers: [{ id: "general", name: "General", balance: 12345 }],
      }).ok,
    ).toBe(false);

    expect(
      validateShortcutMeta({
        ...sampleMeta,
        categories: [{ id: "cat-coffee", name: "Coffee", amount: -450 }],
      }).ok,
    ).toBe(false);

    expect(
      validateShortcutMeta({
        ...sampleMeta,
        vendorRecall: {
          "blue bottle": {
            categoryId: "cat-coffee",
            containerId: "cont-card",
            notes: "oat latte",
          },
        },
      }).ok,
    ).toBe(false);
  });
});

describe("worker/shortcut suggest", () => {
  it("pins recalled category and container at index 0 while preserving order for the rest", () => {
    const res = buildSuggestResponse(sampleMeta, "  Blue Bottle ");
    expect(res.suggestedCategoryId).toBe("cat-coffee");
    expect(res.suggestedContainerId).toBe("cont-card");
    expect(res.categories.map((c) => c.id)).toEqual([
      "cat-coffee",
      "cat-groceries",
      "cat-dining",
    ]);
    expect(res.containers.map((c) => c.id)).toEqual([
      "cont-card",
      "general",
      "cont-cash",
    ]);
  });

  it("returns original usage-ranked order when vendor has no match", () => {
    const res = buildSuggestResponse(sampleMeta, "Unknown Shop");
    expect(res.suggestedCategoryId).toBeNull();
    expect(res.suggestedContainerId).toBeNull();
    expect(res.categories.map((c) => c.id)).toEqual([
      "cat-groceries",
      "cat-coffee",
      "cat-dining",
    ]);
    expect(res.containers.map((c) => c.id)).toEqual([
      "general",
      "cont-card",
      "cont-cash",
    ]);
  });
});

describe("worker/shortcut expense validation and op building", () => {
  it("builds a valid approved transaction.create op matching Yaccount TransactionSchema", () => {
    const now = new Date("2026-07-15T18:30:00.000Z");
    const res = validateAndBuildExpenseOp(
      {
        amount: 12.5,
        vendor: "Blue Bottle",
        category_id: "cat-coffee",
        container_id: "cont-card",
        notes: "Iced latte",
      },
      sampleMeta,
      now,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.op.type).toBe("transaction.create");
    expect(res.op.payload.row.amount).toBe(-1250);
    expect(res.op.payload.row.vendor_source).toBe("Blue Bottle");
    expect(res.op.payload.row.category_id).toBe("cat-coffee");
    expect(res.op.payload.row.container_id).toBe("cont-card");
    expect(res.op.payload.row.inbox_status).toBe("approved");
    expect(res.op.payload.row.date).toBe("2026-07-15");
    expect(res.op.payload.row.yearMonth).toBe("2026-07");
    expect(res.message).toContain("-$12.50");
    expect(res.message).toContain("Blue Bottle");
    expect(res.message).toContain("Coffee");

    // Must pass Yaccount's canonical TransactionSchema verbatim.
    expect(() => TransactionSchema.parse(res.op.payload.row)).not.toThrow();
  });

  it("defaults tz to UTC, container_id to general, and uncategorized to pending Inbox", () => {
    // 2026-07-16T02:30:00Z is 2026-07-16 in UTC.
    const now = new Date("2026-07-16T02:30:00.000Z");
    const res = validateAndBuildExpenseOp(
      {
        amount: 12.505,
        vendor: "Corner Store",
      },
      sampleMeta,
      now,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.op.payload.row.amount).toBe(-1251); // rounded half-up to negative cents
    expect(res.op.payload.row.date).toBe("2026-07-16");
    expect(res.op.payload.row.yearMonth).toBe("2026-07");
    expect(res.op.payload.row.container_id).toBe("general");
    expect(res.op.payload.row.category_id).toBeNull();
    expect(res.op.payload.row.inbox_status).toBe("pending");
    expect(res.message).toContain("to Inbox");
    expect(() => TransactionSchema.parse(res.op.payload.row)).not.toThrow();
  });

  it("uses custom defaultTimezone when provided and allows per-request tz override", () => {
    // 2026-07-16T02:30:00Z is 2026-07-15 22:30 in America/Toronto (EDT = UTC-4)
    // and 2026-07-16 11:30 in Asia/Tokyo (JST = UTC+9).
    const now = new Date("2026-07-16T02:30:00.000Z");

    const toronto = validateAndBuildExpenseOp(
      { amount: 5, vendor: "Late Night Snack" },
      sampleMeta,
      now,
      "America/Toronto",
    );
    expect(toronto.ok).toBe(true);
    if (toronto.ok) {
      expect(toronto.op.payload.row.date).toBe("2026-07-15");
    }

    const override = validateAndBuildExpenseOp(
      { amount: 5, vendor: "Morning Coffee", tz: "Asia/Tokyo" },
      sampleMeta,
      now,
      "America/Toronto",
    );
    expect(override.ok).toBe(true);
    if (override.ok) {
      expect(override.op.payload.row.date).toBe("2026-07-16");
    }

    const fallbackToUtc = validateAndBuildExpenseOp(
      { amount: 5, vendor: "UTC Fallback" },
      sampleMeta,
      now,
      undefined,
    );
    expect(fallbackToUtc.ok).toBe(true);
    if (fallbackToUtc.ok) {
      expect(fallbackToUtc.op.payload.row.date).toBe("2026-07-16");
    }
  });

  it("rejects non-positive amounts, blank vendor, invalid calendar dates, and invalid tz", () => {
    expect(validateAndBuildExpenseOp({ amount: 0, vendor: "X" }, null).ok).toBe(false);
    expect(validateAndBuildExpenseOp({ amount: -5, vendor: "X" }, null).ok).toBe(false);
    expect(validateAndBuildExpenseOp({ amount: 5, vendor: "   " }, null).ok).toBe(false);
    expect(
      validateAndBuildExpenseOp({ amount: 5, vendor: "X", date: "2026-02-30" }, null).ok,
    ).toBe(false);
    expect(
      validateAndBuildExpenseOp({ amount: 5, vendor: "X", tz: "Not/A_Zone" }, null).ok,
    ).toBe(false);
  });
});
