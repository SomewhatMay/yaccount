import { describe, expect, it, vi } from "vitest";
import {
  isValidElement,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { ResponsiveSheet } from "@/features/ui/ResponsiveSheet";
import { SheetContent, SheetTitle } from "@/components/ui/sheet";

const SM_UP_QUERY = "(min-width: 40rem)";
const useMediaQueryMock = vi.fn((_query: string, fallback = false) => fallback);

vi.mock("@/features/ui/useMediaQuery", () => ({
  SM_UP: "(min-width: 40rem)",
  useMediaQuery: (query: string, fallback?: boolean) =>
    useMediaQueryMock(query, fallback),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();

  return {
    ...actual,
    useEffect: vi.fn(),
    useState: <T,>(initialValue: T) => [initialValue, vi.fn()],
    useRef: <T,>(initialValue: T) => ({ current: initialValue }),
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

function renderSheet(sideways: boolean) {
  useMediaQueryMock.mockReset();
  useMediaQueryMock.mockImplementation((query: string) =>
    query === SM_UP_QUERY ? sideways : false,
  );

  const tree = ResponsiveSheet({
    open: true,
    onOpenChange: vi.fn(),
    title: "Add an entry",
    children: "Body",
  });
  const title = findElementByType(tree, SheetTitle);
  const content = findElementByType(tree, SheetContent);
  const focusTitleMock = vi.fn();

  // Bind the mocked DOM node directly to the actual ref prop passed to SheetTitle.
  const titleRef = title?.props.ref as RefObject<{ focus: typeof focusTitleMock } | null>;
  if (titleRef && typeof titleRef === "object") {
    titleRef.current = { focus: focusTitleMock };
  }

  return { tree, title, content, focusTitleMock };
}

describe("ResponsiveSheet", () => {
  it("suppresses the focus outline on SheetTitle while keeping it programmatically focusable", () => {
    const { title } = renderSheet(false);

    expect(title).not.toBeNull();
    expect(title!.props.tabIndex).toBe(-1);
    expect(String(title!.props.className ?? "")).toContain("focus:outline-none");
  });

  it("focuses the sheet title node on mobile open to prevent iOS keyboard jump", () => {
    const { content, focusTitleMock } = renderSheet(false);

    expect(useMediaQueryMock).toHaveBeenCalledWith(SM_UP_QUERY, true);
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

  it("does not intercept open autofocus on desktop side sheets", () => {
    const { content, focusTitleMock } = renderSheet(true);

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
