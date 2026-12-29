import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { AmountInput } from "./AmountInput";

let mockedFocused = false;

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();

  return {
    ...actual,
    useMemo: <T,>(factory: () => T) => factory(),
    useRef: <T,>(initialValue: T) => ({ current: initialValue }),
    useState: <T,>(initialValue: T) => [
      typeof initialValue === "boolean" ? (mockedFocused as T) : initialValue,
      vi.fn(),
    ],
  };
});

afterEach(() => {
  mockedFocused = false;
});

interface AnyElementProps {
  onKeyDown?: (event: { key: string; preventDefault: () => void }) => void;
  className?: string;
  role?: string;
  hidden?: boolean;
  tabIndex?: number;
  "data-testid"?: string;
  "data-focus-reveal-group"?: string | boolean;
  children?: ReactNode;
}

function collectElements(node: ReactNode, out: ReactElement<AnyElementProps>[] = []) {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
    return out;
  }
  if (!isValidElement<AnyElementProps>(node)) return out;
  out.push(node);
  collectElements(node.props.children, out);
  return out;
}

function findInputElement(node: ReactNode): ReactElement<AnyElementProps> | null {
  return (
    collectElements(node).find((el) => typeof el.props.onKeyDown === "function") ?? null
  );
}

describe("AmountInput", () => {
  it("evaluates arithmetic on Enter and prevents form submission", () => {
    const onValueChange = vi.fn();
    const tree = AmountInput({ value: "100 + 13%", onValueChange });
    const input = findInputElement(tree);
    expect(input).not.toBeNull();

    const preventDefault = vi.fn();
    input!.props.onKeyDown!({ key: "Enter", preventDefault });

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onValueChange).toHaveBeenCalledWith("113.00");
  });

  it("allows Enter to submit normally when value is already a plain number", () => {
    const onValueChange = vi.fn();
    const tree = AmountInput({ value: "113.00", onValueChange });
    const input = findInputElement(tree);
    expect(input).not.toBeNull();

    const preventDefault = vi.fn();
    input!.props.onKeyDown!({ key: "Enter", preventDefault });

    expect(preventDefault).not.toHaveBeenCalled();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("flips sign and prevents form submission on Enter for negative signed expressions", () => {
    const onValueChange = vi.fn();
    const onNegativeResult = vi.fn();
    const tree = AmountInput({
      value: "10 - 25",
      onValueChange,
      onNegativeResult,
    });
    const input = findInputElement(tree);
    expect(input).not.toBeNull();

    const preventDefault = vi.fn();
    input!.props.onKeyDown!({ key: "Enter", preventDefault });

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onNegativeResult).toHaveBeenCalledOnce();
    expect(onValueChange).toHaveBeenCalledWith("15.00");
  });

  it("does not prevent Enter when an arithmetic expression is malformed", () => {
    const onValueChange = vi.fn();
    const tree = AmountInput({ value: "100 +", onValueChange });
    const input = findInputElement(tree);
    expect(input).not.toBeNull();

    const preventDefault = vi.fn();
    input!.props.onKeyDown!({ key: "Enter", preventDefault });

    expect(preventDefault).not.toHaveBeenCalled();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("still evaluates and prevents default on '=' key", () => {
    const onValueChange = vi.fn();
    const tree = AmountInput({ value: "25 * 2", onValueChange });
    const input = findInputElement(tree);
    expect(input).not.toBeNull();

    const preventDefault = vi.fn();
    input!.props.onKeyDown!({ key: "=", preventDefault });

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onValueChange).toHaveBeenCalledWith("50.00");
  });

  it("marks its outer wrapper with data-focus-reveal-group", () => {
    const tree = AmountInput({ value: "10", onValueChange: vi.fn() });
    expect(isValidElement<AnyElementProps>(tree)).toBe(true);
    expect(tree.props["data-focus-reveal-group"]).not.toBeUndefined();
  });

  it("keeps the operator strip and preview mounted with hidden when unfocused/plain so blur never triggers FocusScope removedNodes", () => {
    mockedFocused = false;
    const tree = AmountInput({ value: "10", onValueChange: vi.fn() });
    const elements = collectElements(tree);

    const toolbar = elements.find((el) => el.props.role === "toolbar");
    expect(toolbar).toBeDefined();
    expect(toolbar!.props.hidden).toBe(true);
    expect(toolbar!.props.className?.split(/\s+/)).toContain("hidden");
    expect(toolbar!.props.className?.split(/\s+/)).not.toContain("flex");

    const preview = elements.find((el) => el.props["data-testid"] === "amount-preview");
    expect(preview).toBeDefined();
    expect(preview!.props.hidden).toBe(true);
    expect(preview!.props.className?.split(/\s+/)).toContain("hidden");

    expect(elements.some((el) => el.props.className?.includes("grid-rows-[0fr]"))).toBe(
      false,
    );
    expect(
      elements.some((el) =>
        el.props.className?.includes("transition-[grid-template-rows,opacity]"),
      ),
    ).toBe(false);
  });

  it("shows the operator strip synchronously with tabIndex=-1 on all buttons when focused without height animation", () => {
    mockedFocused = true;
    const tree = AmountInput({ value: "10 + 5", onValueChange: vi.fn() });
    const elements = collectElements(tree);

    const toolbar = elements.find((el) => el.props.role === "toolbar");
    expect(toolbar).toBeDefined();
    expect(toolbar!.props.hidden).toBe(false);
    expect(toolbar!.props.className?.split(/\s+/)).toContain("flex");
    expect(toolbar!.props.className?.split(/\s+/)).not.toContain("hidden");

    const preview = elements.find((el) => el.props["data-testid"] === "amount-preview");
    expect(preview).toBeDefined();
    expect(preview!.props.hidden).toBe(false);
    expect(preview!.props.className?.split(/\s+/)).not.toContain("hidden");

    const buttons = collectElements(toolbar!).filter((el) => el.type === "button");
    expect(buttons).toHaveLength(8);
    for (const button of buttons) {
      expect(button.props.tabIndex).toBe(-1);
    }

    expect(
      elements.some((el) =>
        el.props.className?.includes("transition-[grid-template-rows,opacity]"),
      ),
    ).toBe(false);
  });
});
