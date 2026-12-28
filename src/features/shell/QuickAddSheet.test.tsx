import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { QuickAddSheet } from "@/features/shell/QuickAddSheet";
import { AmountInput } from "@/features/ui";

const useMediaQueryMock = vi.fn(() => true);

vi.mock("@/features/ui/useMediaQuery", () => ({
  SM_UP: "(min-width: 40rem)",
  useMediaQuery: () => useMediaQueryMock(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();

  return {
    ...actual,
    useMemo: <T,>(factory: () => T) => factory(),
    useRef: <T,>(initialValue: T) => ({ current: initialValue }),
    useState: <T,>(initialValue: T) => [initialValue, vi.fn()],
  };
});

vi.mock("jotai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("jotai")>();

  return {
    ...actual,
    useAtom: () => ["expense", vi.fn()],
    useAtomValue: () => [],
    useSetAtom: () => vi.fn(),
  };
});

vi.mock("@/features/ledger/useComposeFields", () => ({
  useComposeFields: () => ({
    kind: "expense",
    setKind: vi.fn(),
    amountStr: "",
    onAmountChange: vi.fn(),
    sign: "-",
    setSign: vi.fn(),
    vendor: "",
    setVendor: vi.fn(),
    recallVendor: vi.fn(),
    vendorSources: [],
    categoryId: "",
    setCategoryId: vi.fn(),
    categoriesOfKind: [],
    canDistribute: false,
    distributionId: null,
    setDistribute: vi.fn(),
    setDistributionId: vi.fn(),
    distributionPreset: null,
    distributionPreview: null,
    usablePresets: [],
    containerId: "",
    setPickedContainerId: vi.fn(),
    activeContainers: [],
    toContainerId: "",
    setToContainerId: vi.fn(),
    when: "2026-12-28T00:00",
    setWhen: vi.fn(),
    notes: "",
    setNotes: vi.fn(),
    warn: null,
    error: null,
    submit: vi.fn(),
  }),
}));

function findElementByType(
  node: ReactNode,
  targetType: unknown,
): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementByType(child, targetType);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return null;
  if (node.type === targetType) return node;
  return findElementByType(node.props.children as ReactNode, targetType);
}

function renderAmountInput(sideways: boolean) {
  useMediaQueryMock.mockReturnValue(sideways);
  const sheetTree = QuickAddSheet();
  const formElement = sheetTree.props.children as ReactElement<Record<string, unknown>>;
  const formComponent = formElement.type as (props: Record<string, unknown>) => ReactNode;
  const formTree = formComponent(formElement.props);
  return findElementByType(formTree, AmountInput);
}

describe("QuickAddSheet amount autofocus", () => {
  it("autofocuses the amount input on desktop", () => {
    const amountInput = renderAmountInput(true);

    expect(amountInput).not.toBeNull();
    expect(amountInput!.props.autoFocus).toBe(true);
  });

  it("does not autofocus the amount input on mobile so iOS avoids keyboard jump", () => {
    const amountInput = renderAmountInput(false);

    expect(amountInput).not.toBeNull();
    expect(amountInput!.props.autoFocus).toBe(false);
  });
});
