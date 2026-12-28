import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { QuickAddSheet } from "@/features/shell/QuickAddSheet";
import { AmountInput } from "@/features/ui";
import { Input } from "@/components/ui/input";

const SM_UP_QUERY = "(min-width: 40rem)";
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";

const mediaMatches = new Map<string, boolean>();
const useMediaQuerySpy = vi.fn(
  (query: string, fallback = false) => mediaMatches.get(query) ?? fallback,
);

vi.mock("@/features/ui/useMediaQuery", () => ({
  SM_UP: "(min-width: 40rem)",
  FINE_POINTER: "(hover: hover) and (pointer: fine)",
  useMediaQuery: (query: string, fallback?: boolean) =>
    useMediaQuerySpy(query, fallback),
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

function renderAmountControls({
  sideways,
  finePointer,
}: {
  sideways: boolean;
  finePointer: boolean;
}) {
  mediaMatches.clear();
  mediaMatches.set(SM_UP_QUERY, sideways);
  mediaMatches.set(FINE_POINTER_QUERY, finePointer);
  useMediaQuerySpy.mockClear();

  const sheetTree = QuickAddSheet();
  const formElement = sheetTree.props.children as ReactElement<Record<string, unknown>>;
  const formComponent = formElement.type as (props: Record<string, unknown>) => ReactNode;
  const formTree = formComponent(formElement.props);
  const amountInput = findElementByType(formTree, AmountInput);
  const renderedAmountTree = amountInput
    ? AmountInput(amountInput.props as unknown as Parameters<typeof AmountInput>[0])
    : null;
  const input = findElementByType(renderedAmountTree, Input);

  return { amountInput, input };
}

describe("QuickAddSheet amount autofocus", () => {
  it("autofocuses the amount input on wide fine-pointer desktop", () => {
    const { amountInput, input } = renderAmountControls({
      sideways: true,
      finePointer: true,
    });

    expect(useMediaQuerySpy).toHaveBeenCalledWith(SM_UP_QUERY, true);
    expect(useMediaQuerySpy).toHaveBeenCalledWith(FINE_POINTER_QUERY, false);
    expect(amountInput).not.toBeNull();
    expect(amountInput!.props.autoFocus).toBe(true);
    expect(input).not.toBeNull();
    expect(input!.props.autoFocus).toBe(true);
  });

  it("does not autofocus the amount input on wide touch devices (iPad / landscape iPhone)", () => {
    const { amountInput, input } = renderAmountControls({
      sideways: true,
      finePointer: false,
    });

    expect(amountInput).not.toBeNull();
    expect(amountInput!.props.autoFocus).toBe(false);
    expect(input).not.toBeNull();
    expect(input!.props.autoFocus).toBe(false);
  });

  it("does not autofocus the amount input on mobile portrait so iOS avoids keyboard jump", () => {
    const { amountInput, input } = renderAmountControls({
      sideways: false,
      finePointer: false,
    });

    expect(amountInput).not.toBeNull();
    expect(amountInput!.props.autoFocus).toBe(false);
    expect(input).not.toBeNull();
    expect(input!.props.autoFocus).toBe(false);
  });

  it("does not autofocus the amount input in a narrow bottom-sheet desktop window", () => {
    const { amountInput, input } = renderAmountControls({
      sideways: false,
      finePointer: true,
    });

    expect(amountInput).not.toBeNull();
    expect(amountInput!.props.autoFocus).toBe(false);
    expect(input).not.toBeNull();
    expect(input!.props.autoFocus).toBe(false);
  });
});
