import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { ResponsiveSheet } from "./ResponsiveSheet";

const effects: Array<() => void | (() => void)> = [];
const cleanups: Array<() => void> = [];
let mockedSideways = false;
const refValues: Array<{ current: unknown }> = [];

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();

  return {
    ...actual,
    useCallback: <T,>(callback: T) => callback,
    useEffect: (effect: () => void | (() => void)) => {
      effects.push(effect);
    },
    useRef: <T,>(initialValue: T) => {
      const ref = { current: initialValue };
      refValues.push(ref as { current: unknown });
      return ref;
    },
    useState: <T,>(initialValue: T) => [initialValue, vi.fn()],
  };
});

vi.mock("@/features/ui/useMediaQuery", () => ({
  SM_UP: "(min-width: 640px)",
  useMediaQuery: () => mockedSideways,
}));

interface FakeRect {
  top: number;
  bottom: number;
}

class FakeHTMLElement {
  scrollTop = 0;
  children: FakeHTMLElement[] = [];
  private rect: FakeRect;
  private parentGroup: FakeHTMLElement | null;
  private descendants: Set<FakeHTMLElement>;

  constructor(
    rect: FakeRect,
    opts?: {
      parentGroup?: FakeHTMLElement | null;
      descendants?: FakeHTMLElement[];
      children?: FakeHTMLElement[];
    },
  ) {
    this.rect = rect;
    this.parentGroup = opts?.parentGroup ?? null;
    this.descendants = new Set(opts?.descendants ?? []);
    this.children = opts?.children ?? [];
  }

  setRect(rect: FakeRect) {
    this.rect = rect;
  }

  getBoundingClientRect() {
    return this.rect;
  }

  contains(node: unknown): boolean {
    return node === this || this.descendants.has(node as FakeHTMLElement);
  }

  closest(selector: string): FakeHTMLElement | null {
    if (selector === "[data-focus-reveal-group]") {
      return this.parentGroup;
    }
    return null;
  }
}

interface SheetBodyProps {
  "data-slot"?: string;
  ref?: { current: unknown };
  onFocusCapture?: () => void;
  onTransitionEnd?: () => void;
  children?: ReactNode;
}

function findSheetBody(node: ReactNode): ReactElement<SheetBodyProps> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findSheetBody(child);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<SheetBodyProps>(node)) return null;
  if (node.props["data-slot"] === "sheet-body") return node;
  return findSheetBody(node.props.children);
}

describe("ResponsiveSheet focus positioning", () => {
  let nextFrameId = 1;
  let scheduledFrames: Map<number, FrameRequestCallback>;
  let cancelFrameSpy: ReturnType<typeof vi.fn>;
  let observedElements: FakeHTMLElement[];
  let resizeCallbacks: Array<() => void>;
  let disconnectedCount: number;

  function flushAnimationFrames() {
    const entries = [...scheduledFrames.entries()];
    scheduledFrames.clear();
    for (const [, cb] of entries) {
      cb(16);
    }
  }

  beforeEach(() => {
    effects.length = 0;
    cleanups.length = 0;
    refValues.length = 0;
    mockedSideways = false;
    nextFrameId = 1;
    scheduledFrames = new Map();
    cancelFrameSpy = vi.fn((id: number) => {
      scheduledFrames.delete(id);
    });
    observedElements = [];
    resizeCallbacks = [];
    disconnectedCount = 0;

    vi.stubGlobal("HTMLElement", FakeHTMLElement);
    vi.stubGlobal("window", { visualViewport: undefined });
    vi.stubGlobal("document", { activeElement: null });
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((cb: FrameRequestCallback) => {
        const id = nextFrameId++;
        scheduledFrames.set(id, cb);
        return id;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", cancelFrameSpy);
    vi.stubGlobal(
      "ResizeObserver",
      class FakeResizeObserver {
        private cb: () => void;
        constructor(cb: () => void) {
          this.cb = cb;
          resizeCallbacks.push(cb);
        }
        observe(el: FakeHTMLElement) {
          observedElements.push(el);
        }
        disconnect() {
          disconnectedCount++;
        }
      },
    );
  });

  afterEach(() => {
    for (const cleanup of cleanups) cleanup();
    vi.unstubAllGlobals();
  });

  function renderSheet(open = true) {
    const tree = ResponsiveSheet({
      open,
      onOpenChange: vi.fn(),
      title: "Add an entry",
      children: null,
    });
    const bodyEl = findSheetBody(tree);
    expect(bodyEl).not.toBeNull();
    return bodyEl!;
  }

  function runEffects() {
    for (const effect of effects) {
      const cleanup = effect();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    }
  }

  it("reveals the full [data-focus-reveal-group] ancestor when focusing an input inside it", () => {
    const bodyEl = renderSheet(true);
    const group = new FakeHTMLElement({ top: 320, bottom: 430 });
    const input = new FakeHTMLElement({ top: 320, bottom: 370 }, { parentGroup: group });
    const body = new FakeHTMLElement(
      { top: 100, bottom: 400 },
      { descendants: [group, input] },
    );

    bodyEl.props.ref!.current = body;
    (globalThis.document as { activeElement: unknown }).activeElement = input;

    bodyEl.props.onFocusCapture?.();
    flushAnimationFrames();

    // Scrollport bottom is 400 with 16px padding => visibleBottom = 384.
    // Input bottom (370) already fits, but the full group bottom (430) needs +46px scroll.
    expect(body.scrollTop).toBe(46);
  });

  it("falls back to measuring the focused element directly when no reveal group exists", () => {
    const bodyEl = renderSheet(true);
    const input = new FakeHTMLElement({ top: 360, bottom: 420 });
    const body = new FakeHTMLElement({ top: 100, bottom: 400 }, { descendants: [input] });

    bodyEl.props.ref!.current = body;
    (globalThis.document as { activeElement: unknown }).activeElement = input;

    bodyEl.props.onFocusCapture?.();
    flushAnimationFrames();

    expect(body.scrollTop).toBe(36);
  });

  it("coalesces ResizeObserver and onTransitionEnd re-reveals into a single rAF while focused", () => {
    const bodyEl = renderSheet(true);
    const formChild = new FakeHTMLElement({ top: 100, bottom: 500 });
    const group = new FakeHTMLElement({ top: 310, bottom: 370 });
    const input = new FakeHTMLElement({ top: 310, bottom: 350 }, { parentGroup: group });
    const body = new FakeHTMLElement(
      { top: 100, bottom: 400 },
      { descendants: [formChild, group, input], children: [formChild] },
    );

    bodyEl.props.ref!.current = body;
    runEffects();
    flushAnimationFrames();

    expect(observedElements).toHaveLength(1);
    expect(observedElements[0]).toBe(formChild);
    expect(resizeCallbacks.length).toBeGreaterThan(0);

    // Focus the input and simulate the group expanding (e.g. live preview / operator strip)
    (globalThis.document as { activeElement: unknown }).activeElement = input;
    group.setRect({ top: 310, bottom: 440 });

    // Both ResizeObserver and onTransitionEnd fire in the same tick
    resizeCallbacks[0]();
    bodyEl.props.onTransitionEnd?.();

    expect(scheduledFrames.size).toBe(1);
    expect(cancelFrameSpy).toHaveBeenCalled();

    flushAnimationFrames();
    expect(body.scrollTop).toBe(56);
  });

  it("does not re-reveal on resize or transitionEnd when no descendant inside sheet body is focused", () => {
    const bodyEl = renderSheet(true);
    const formChild = new FakeHTMLElement({ top: 100, bottom: 500 });
    const outsideInput = new FakeHTMLElement({ top: 310, bottom: 450 });
    const body = new FakeHTMLElement(
      { top: 100, bottom: 400 },
      { descendants: [formChild], children: [formChild] },
    );

    bodyEl.props.ref!.current = body;
    runEffects();
    flushAnimationFrames();

    (globalThis.document as { activeElement: unknown }).activeElement = outsideInput;

    resizeCallbacks[0]?.();
    bodyEl.props.onTransitionEnd?.();

    expect(scheduledFrames.size).toBe(0);
    expect(body.scrollTop).toBe(0);
  });
});
