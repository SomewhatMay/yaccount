import { describe, expect, it, vi } from "vitest";
import {
  makeCategory,
  makeContainer,
  makeGoal,
  makeTransaction,
  makeVoidRow,
} from "@/core/model";
import { validateShortcutMeta } from "../../worker/src/shortcut";
import {
  SHORTCUT_META_HASH_KEY,
  buildShortcutMeta,
  clearShortcutMetaHash,
  hashShortcutMeta,
  syncShortcutMetaIfChanged,
} from "./shortcut-meta";

describe("sync/shortcut-meta", () => {
  it("builds privacy-safe usage-ranked categories, containers (archived-goal demoted), and vendorRecall with zero amounts/balances/notes", () => {
    const coffee = makeCategory({ id: "cat-coffee", name: "Coffee", type: "expense" });
    const groceries = makeCategory({
      id: "cat-groceries",
      name: "Groceries",
      type: "expense",
    });
    const archivedCat = {
      ...makeCategory({ id: "cat-old", name: "Old", type: "expense" }),
      is_archived: true,
    };
    const salary = makeCategory({ id: "cat-salary", name: "Salary", type: "income" });

    const general = makeContainer({ id: "general", name: "General" });
    const visa = makeContainer({ id: "cont-visa", name: "Visa" });
    const oldTrip = makeContainer({ id: "cont-trip", name: "Old Trip" });
    const archivedCont = {
      ...makeContainer({ id: "cont-closed", name: "Closed" }),
      is_archived: true,
    };

    const archivedGoal = {
      ...makeGoal({
        id: "goal-1",
        name: "Trip 2024",
        container_id: "cont-trip",
        target_amount: 100000,
        kind: "spend_down",
        mode: "passive",
        created_date: "2024-01-01",
      }),
      is_archived: true,
    };

    const tx1 = makeTransaction({
      id: "t1",
      date: "2026-07-01",
      amount: -550,
      vendor_source: "Blue Bottle",
      category_id: "cat-coffee",
      container_id: "general",
      notes: "secret note 1",
      entered_at: "2026-07-01T10:00:00.000Z",
    });
    const tx2 = makeTransaction({
      id: "t2",
      date: "2026-07-02",
      amount: -650,
      vendor_source: "  blue bottle ",
      category_id: "cat-coffee",
      container_id: "cont-visa",
      notes: "secret note 2",
      entered_at: "2026-07-02T10:00:00.000Z",
    });
    const tx3 = makeTransaction({
      id: "t3",
      date: "2026-07-03",
      amount: -8000,
      vendor_source: "Trader Joes",
      category_id: "cat-groceries",
      container_id: "cont-visa",
      notes: "weekly groceries",
      entered_at: "2026-07-03T10:00:00.000Z",
    });
    // Voided transaction should not influence recall or ranking
    const txVoided = makeTransaction({
      id: "t4",
      date: "2026-07-04",
      amount: -999,
      vendor_source: "Ghost Cafe",
      category_id: "cat-groceries",
      container_id: "general",
      entered_at: "2026-07-04T10:00:00.000Z",
    });
    const txReversal = makeVoidRow(txVoided, {
      id: "t4-rev",
      entered_at: "2026-07-04T10:05:00.000Z",
    });
    // Pending transaction should not influence recall
    const txPending = makeTransaction({
      id: "t5",
      date: "2026-07-05",
      amount: -1200,
      vendor_source: "Pending Shop",
      category_id: "cat-coffee",
      container_id: "general",
      inbox_status: "pending",
      entered_at: "2026-07-05T10:00:00.000Z",
    });
    // Old trip container has many txns, but archived goal demotes it below primary containers
    const txTrip = makeTransaction({
      id: "t6",
      date: "2026-07-01",
      amount: -1000,
      vendor_source: "Airline",
      category_id: "cat-coffee",
      container_id: "cont-trip",
      entered_at: "2026-07-01T09:00:00.000Z",
    });

    const meta = buildShortcutMeta({
      categories: [groceries, coffee, archivedCat, salary],
      containers: [general, visa, oldTrip, archivedCont],
      goals: [archivedGoal],
      transactions: [tx1, tx2, tx3, txVoided, txReversal, txPending, txTrip],
    });

    // Must pass Worker's strict privacy allowlist
    expect(validateShortcutMeta(meta).ok).toBe(true);

    // Zero sensitive strings anywhere in serialized output
    const json = JSON.stringify(meta);
    expect(json).not.toContain("secret note");
    expect(json).not.toContain("-550");
    expect(json).not.toContain("8000");
    expect(json).not.toContain("balance");

    // Coffee (3 active txns) ranked before Groceries (1 active txn); archived & income excluded
    expect(meta.categories).toEqual([
      { id: "cat-coffee", name: "Coffee" },
      { id: "cat-groceries", name: "Groceries" },
    ]);

    // Visa (2 active txns) before General (1 active txn), and archived-goal Old Trip demoted last
    expect(meta.containers).toEqual([
      { id: "cont-visa", name: "Visa" },
      { id: "general", name: "General" },
      { id: "cont-trip", name: "Old Trip" },
    ]);

    // Latest approved transaction for "blue bottle" used cont-visa
    expect(meta.vendorRecall["blue bottle"]).toEqual({
      categoryId: "cat-coffee",
      containerId: "cont-visa",
    });
    expect(meta.vendorRecall["trader joes"]).toEqual({
      categoryId: "cat-groceries",
      containerId: "cont-visa",
    });
    expect(meta.vendorRecall["ghost cafe"]).toBeUndefined();
    expect(meta.vendorRecall["pending shop"]).toBeUndefined();
  });

  it("deduplicates PUT /shortcut/meta by stable hash", async () => {
    const coffee = makeCategory({ id: "cat-coffee", name: "Coffee", type: "expense" });
    const general = makeContainer({ id: "general", name: "General" });
    const meta1 = buildShortcutMeta({
      categories: [coffee],
      containers: [general],
      goals: [],
      transactions: [],
    });
    const meta2 = buildShortcutMeta({
      categories: [coffee],
      containers: [general],
      goals: [],
      transactions: [],
    });
    expect(hashShortcutMeta(meta1)).toBe(hashShortcutMeta(meta2));

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    const hashStore = new Map<string, string>();

    await syncShortcutMetaIfChanged(meta1, {
      workerUrl: "https://worker.example.dev",
      deviceToken: "pwa-token",
      fetch: fetchMock,
      readHash: () => hashStore.get("hash") ?? null,
      writeHash: (h) => hashStore.set("hash", h),
    });
    await syncShortcutMetaIfChanged(meta2, {
      workerUrl: "https://worker.example.dev",
      deviceToken: "pwa-token",
      fetch: fetchMock,
      readHash: () => hashStore.get("hash") ?? null,
      writeHash: (h) => hashStore.set("hash", h),
    });

    // Second call with identical meta is a no-op
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Changing metadata triggers a second PUT
    const dining = makeCategory({ id: "cat-dining", name: "Dining", type: "expense" });
    const meta3 = buildShortcutMeta({
      categories: [coffee, dining],
      containers: [general],
      goals: [],
      transactions: [],
    });
    await syncShortcutMetaIfChanged(meta3, {
      workerUrl: "https://worker.example.dev",
      deviceToken: "pwa-token",
      fetch: fetchMock,
      readHash: () => hashStore.get("hash") ?? null,
      writeHash: (h) => hashStore.set("hash", h),
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("caps vendorRecall by recency to stay <= 15_360 UTF-8 bytes while keeping keys sorted", () => {
    const coffee = makeCategory({ id: "cat-coffee", name: "Coffee", type: "expense" });
    const groceries = makeCategory({
      id: "cat-groceries",
      name: "Groceries",
      type: "expense",
    });
    const general = makeContainer({ id: "general", name: "General" });
    const visa = makeContainer({ id: "cont-visa", name: "Visa" });

    const transactions = Array.from({ length: 260 }, (_, i) => {
      const idx = String(i).padStart(3, "0");
      const enteredAt = new Date(Date.UTC(2025, 0, 1) + i * 3_600_000).toISOString();
      return makeTransaction({
        id: `tx-${idx}`,
        date: enteredAt.slice(0, 10),
        amount: -500 - i,
        vendor_source: `Vendor ${idx} Artisan Roasters & Market Place`,
        category_id: i % 2 === 0 ? "cat-coffee" : "cat-groceries",
        container_id: i % 2 === 0 ? "general" : "cont-visa",
        entered_at: enteredAt,
      });
    });

    const meta = buildShortcutMeta({
      categories: [coffee, groceries],
      containers: [general, visa],
      goals: [],
      transactions,
    });

    expect(validateShortcutMeta(meta).ok).toBe(true);
    const bytes = new TextEncoder().encode(JSON.stringify(meta)).byteLength;
    expect(bytes).toBeLessThanOrEqual(15_360);

    const keys = Object.keys(meta.vendorRecall);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.length).toBeLessThan(260);
    // Keys remain sorted for deterministic hashing
    expect(keys).toEqual([...keys].sort());

    // Newest vendors are retained, oldest vendors are evicted
    expect(meta.vendorRecall["vendor 259 artisan roasters & market place"]).toBeDefined();
    expect(meta.vendorRecall["vendor 258 artisan roasters & market place"]).toBeDefined();
    expect(
      meta.vendorRecall["vendor 000 artisan roasters & market place"],
    ).toBeUndefined();
  });

  it("clears the cached shortcut metadata hash from storage", () => {
    const map = new Map<string, string>([[SHORTCUT_META_HASH_KEY, "abc123"]]);
    const storage = {
      removeItem: (key: string) => {
        map.delete(key);
      },
    } as Storage;

    clearShortcutMetaHash(storage);
    expect(map.has(SHORTCUT_META_HASH_KEY)).toBe(false);
  });
});
