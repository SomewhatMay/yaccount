import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { AmountInput } from "./AmountInput";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();

  return {
    ...actual,
    useMemo: <T,>(factory: () => T) => factory(),
    useRef: <T,>(initialValue: T) => ({ current: initialValue }),
    useState: <T,>(initialValue: T) => [initialValue, vi.fn()],
  };
});

interface InputElementProps {
  onKeyDown?: (event: { key: string; preventDefault: () => void }) => void;
  children?: ReactNode;
}

function findInputElement(node: ReactNode): ReactElement<InputElementProps> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findInputElement(child);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<InputElementProps>(node)) return null;
  if (typeof node.props.onKeyDown === "function") return node;
  return findInputElement(node.props.children);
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
});
