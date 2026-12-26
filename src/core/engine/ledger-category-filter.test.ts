import { describe, expect, it } from "vitest";
import { makeCategory } from "@/core/model";
import { filterLedgerCategories } from "./ledger-category-filter";

const groceries = makeCategory({ id: "cat-groc", name: "Groceries", type: "expense" });
const rent = makeCategory({ id: "cat-rent", name: "Rent", type: "expense" });
const salary = makeCategory({ id: "cat-sal", name: "Salary", type: "income" });
const bonus = makeCategory({ id: "cat-bon", name: "Bonus", type: "income" });

const all = [bonus, groceries, rent, salary];

describe("filterLedgerCategories", () => {
  it("shows all categories with no paused selections when Type is empty", () => {
    const res = filterLedgerCategories(all, [], ["cat-groc", "cat-sal"]);
    expect(res.visibleCategories.map((c) => c.id)).toEqual([
      "cat-bon",
      "cat-groc",
      "cat-rent",
      "cat-sal",
    ]);
    expect(res.pausedSelectedCategories).toEqual([]);
    expect(res.effectiveCategoryIds).toEqual(["cat-groc", "cat-sal"]);
    expect(res.emptyReason).toBeNull();
  });

  it("shows all categories when both expense and income are selected", () => {
    const res = filterLedgerCategories(
      all,
      ["expense", "income"],
      ["cat-groc", "cat-sal"],
    );
    expect(res.visibleCategories.map((c) => c.id)).toEqual([
      "cat-bon",
      "cat-groc",
      "cat-rent",
      "cat-sal",
    ]);
    expect(res.pausedSelectedCategories).toEqual([]);
    expect(res.effectiveCategoryIds).toEqual(["cat-groc", "cat-sal"]);
    expect(res.emptyReason).toBeNull();
  });

  it("shows only income categories when Type is income, pausing selected expense categories", () => {
    const res = filterLedgerCategories(all, ["income"], ["cat-groc", "cat-sal"]);
    expect(res.visibleCategories.map((c) => c.id)).toEqual(["cat-bon", "cat-sal"]);
    expect(res.pausedSelectedCategories.map((c) => c.id)).toEqual(["cat-groc"]);
    expect(res.effectiveCategoryIds).toEqual(["cat-sal"]);
    expect(res.emptyReason).toBeNull();
  });

  it("shows only expense categories when Type is expense, pausing selected income categories", () => {
    const res = filterLedgerCategories(all, ["expense"], ["cat-sal"]);
    expect(res.visibleCategories.map((c) => c.id)).toEqual(["cat-groc", "cat-rent"]);
    expect(res.pausedSelectedCategories.map((c) => c.id)).toEqual(["cat-sal"]);
    expect(res.effectiveCategoryIds).toEqual([]);
    expect(res.emptyReason).toBeNull();
  });

  it("handles expense + transfer by showing only expense categories and pausing income", () => {
    const res = filterLedgerCategories(
      all,
      ["expense", "transfer"],
      ["cat-groc", "cat-sal"],
    );
    expect(res.visibleCategories.map((c) => c.id)).toEqual(["cat-groc", "cat-rent"]);
    expect(res.pausedSelectedCategories.map((c) => c.id)).toEqual(["cat-sal"]);
    expect(res.effectiveCategoryIds).toEqual(["cat-groc"]);
    expect(res.emptyReason).toBeNull();
  });

  it("returns empty visible list, explanatory message, and pauses all selected categories when strictly transfer", () => {
    const res = filterLedgerCategories(all, ["transfer"], ["cat-groc", "cat-sal"]);
    expect(res.visibleCategories).toEqual([]);
    expect(res.pausedSelectedCategories.map((c) => c.id)).toEqual([
      "cat-groc",
      "cat-sal",
    ]);
    expect(res.effectiveCategoryIds).toEqual([]);
    expect(res.emptyReason).toBe("Transfers have no categories");
  });
});
