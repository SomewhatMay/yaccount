import type { Category } from "../model";
import type { TransactionKind } from "./filter";

export interface LedgerCategoryFilterResult {
  visibleCategories: Category[];
  pausedSelectedCategories: Category[];
  effectiveCategoryIds: string[];
  emptyReason: string | null;
}

/**
 * Derive which categories are visible in the LedgerView Category facet given
 * the active Type selection, and pause (rather than clear) any already-selected
 * categories that belong to another type.
 */
export function filterLedgerCategories(
  categories: readonly Category[],
  selectedKinds: readonly TransactionKind[],
  selectedCategoryIds: readonly string[],
): LedgerCategoryFilterResult {
  const hasExpense = selectedKinds.includes("expense");
  const hasIncome = selectedKinds.includes("income");
  const hasTransfer = selectedKinds.includes("transfer");

  // None selected, or both expense and income selected → all categories active.
  if (selectedKinds.length === 0 || (hasExpense && hasIncome)) {
    return {
      visibleCategories: [...categories],
      pausedSelectedCategories: [],
      effectiveCategoryIds: [...selectedCategoryIds],
      emptyReason: null,
    };
  }

  const selectedSet = new Set(selectedCategoryIds);

  // Strictly transfer → no categories apply; pause all selected categories.
  if (hasTransfer && !hasExpense && !hasIncome) {
    return {
      visibleCategories: [],
      pausedSelectedCategories: categories.filter((c) => selectedSet.has(c.id)),
      effectiveCategoryIds: [],
      emptyReason: "Transfers have no categories",
    };
  }

  const allowedType = hasIncome ? "income" : "expense";
  const visibleCategories: Category[] = [];
  const pausedSelectedCategories: Category[] = [];
  const pausedIds = new Set<string>();

  for (const category of categories) {
    if (category.type === allowedType) {
      visibleCategories.push(category);
    } else if (selectedSet.has(category.id)) {
      pausedSelectedCategories.push(category);
      pausedIds.add(category.id);
    }
  }

  return {
    visibleCategories,
    pausedSelectedCategories,
    effectiveCategoryIds: selectedCategoryIds.filter((id) => !pausedIds.has(id)),
    emptyReason: null,
  };
}
