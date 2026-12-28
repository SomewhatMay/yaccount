import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { ResponsiveSheet } from "@/features/ui/ResponsiveSheet";
import { SheetContent, SheetTitle } from "@/components/ui/sheet";

const useMediaQueryMock = vi.fn(() => false);
const focusTitleMock = vi.fn();

vi.mock("@/features/ui/useMediaQuery", () => ({
  SM_UP: "(min-width: 40rem)",
  useMediaQuery: () => useMediaQueryMock(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  let refIndex = 0;

  return {
    ...actual,
    useEffect: vi.fn(),
    useState: <T,>(initialValue: T) => [initialValue, vi.fn()],
    useRef: <T,>(initialValue: T) => {
      // Order inside ResponsiveSheet:
      // 0: baseline (inside useKeyboardInset)
      // 1: titleRef
      // 2: bodyRef
      const idx = refIndex++;
      if (idx === 1) {
        return { current: { focus: focusTitleMock } };
      }
      return { current: initialValue };
    },
    __resetRefIndex: () => {
      refIndex = 0;
    },
  };
});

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

async function renderSheet(sideways: boolean) {
  useMediaQueryMock.mockReturnValue(sideways);
  focusTitleMock.mockReset();
  const reactMod = (await import("react")) as unknown as {
    __resetRefIndex: () => void;
  };
  reactMod.__resetRefIndex();

  return ResponsiveSheet({
    open: true,
    onOpenChange: vi.fn(),
    title: "Add an entry",
    children: "Body",
  });
}

describe("ResponsiveSheet", () => {
  it("suppresses the focus outline on SheetTitle while keeping it programmatically focusable", async () => {
    const tree = await renderSheet(false);
    const title = findElementByType(tree, SheetTitle);

    expect(title).not.toBeNull();
    expect(title!.props.tabIndex).toBe(-1);
    expect(String(title!.props.className ?? "")).toContain("focus:outline-none");
  });

  it("focuses the sheet title on mobile open to prevent iOS keyboard jump", async () => {
    const tree = await renderSheet(false);
    const content = findElementByType(tree, SheetContent);

    expect(content).not.toBeNull();
    expect(content!.props.side).toBe("bottom");

    const preventDefault = vi.fn();
    const onOpenAutoFocus = content!.props.onOpenAutoFocus as (event: {
      preventDefault: () => void;
    }) => void;
    onOpenAutoFocus({ preventDefault });

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(focusTitleMock).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("does not intercept open autofocus on desktop side sheets", async () => {
    const tree = await renderSheet(true);
    const content = findElementByType(tree, SheetContent);

    expect(content).not.toBeNull();
    expect(content!.props.side).toBe("right");

    const preventDefault = vi.fn();
    const onOpenAutoFocus = content!.props.onOpenAutoFocus as (event: {
      preventDefault: () => void;
    }) => void;
    onOpenAutoFocus({ preventDefault });

    expect(preventDefault).not.toHaveBeenCalled();
    expect(focusTitleMock).not.toHaveBeenCalled();
  });
});
