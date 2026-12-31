import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { ResponsiveSheet } from "./ResponsiveSheet";

const effects: Array<() => void | (() => void)> = [];
const cleanups: Array<() => void> = [];
let mockedSideways = false;
const refValues: Array<{ current: unknown }> = [];
const stateSetters: Array<ReturnType<typeof vi.fn>> = [];
let stateValues: unknown[] = [];
let stateIndex = 0;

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
    useState: <T,>(initialValue: T) => {
      const idx = stateIndex++;
      if (!(idx in stateValues)) {
        stateValues[idx] = initialValue;
      }
      const setter = vi.fn((next: T | ((prev: T) => T)) => {
        stateValues[idx] =
          typeof next === "function"
            ? (next as (prev: T) => T)(stateValues[idx] as T)
            : next;
      });
      stateSetters[idx] = setter;
      return [stateValues[idx] as T, setter];
    },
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

interface SheetElementProps {
  "data-slot"?: string;
  "data-keyboard-open"?: string;
  side?: string;
  style?: Record<string, string>;
  ref?: { current: unknown };
  onFocusCapture?: () => void;
  onTransitionEnd?: () => void;
  children?: ReactNode;
}

interface ReactPortalNode {
  $$typeof: symbol;
  containerInfo: unknown;
  children: ReactNode;
}

function isReactPortal(node: unknown): node is ReactPortalNode {
  return (
    typeof node === "object" &&
    node !== null &&
    "$$typeof" in node &&
    (node as { $$typeof: unknown }).$$typeof === Symbol.for("react.portal")
  );
}

function findDirectByDataSlot(
  node: ReactNode,
  slot: string,
): ReactElement<SheetElementProps> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findDirectByDataSlot(child, slot);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<SheetElementProps>(node)) return null;
  if (node.props["data-slot"] === slot) return node;
  return findDirectByDataSlot(node.props.children, slot);
}

function findPortalByDataSlot(
  node: ReactNode,
  slot: string,
): { portal: ReactPortalNode; element: ReactElement<SheetElementProps> } | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findPortalByDataSlot(child, slot);
      if (found) return found;
    }
    return null;
  }
  if (isReactPortal(node)) {
    const element = findDirectByDataSlot(node.children, slot);
    if (element) return { portal: node, element };
    return null;
  }
  if (!isValidElement<SheetElementProps>(node)) return null;
  return findPortalByDataSlot(node.props.children, slot);
}

function findByDataSlot(
  node: ReactNode,
  slot: string,
): ReactElement<SheetElementProps> | null {
  return (
    findDirectByDataSlot(node, slot) ?? findPortalByDataSlot(node, slot)?.element ?? null
  );
}

function findSheetContent(node: ReactNode): ReactElement<SheetElementProps> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findSheetContent(child);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<SheetElementProps>(node)) return null;
  if (node.props.side === "bottom" || node.props.side === "right") return node;
  return findSheetContent(node.props.children);
}

function findSheetBody(node: ReactNode): ReactElement<SheetElementProps> | null {
  return findByDataSlot(node, "sheet-body");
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
    stateSetters.length = 0;
    stateValues = [];
    stateIndex = 0;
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
    vi.stubGlobal("document", {
      activeElement: null,
      body: { nodeType: 1 },
      documentElement: { dataset: {} as Record<string, string | undefined> },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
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

  function renderSheetTree(open = true) {
    stateIndex = 0;
    effects.length = 0;
    return ResponsiveSheet({
      open,
      onOpenChange: vi.fn(),
      title: "Add an entry",
      children: null,
    });
  }

  function renderSheet(open = true) {
    const tree = renderSheetTree(open);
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

  function flushCleanups() {
    const pending = cleanups.splice(0, cleanups.length);
    for (const cleanup of pending) cleanup();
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

  it("paints below the resized fixed edge without lifting the sheet under resizes-content", () => {
    const visualListeners = new Map<string, Set<() => void>>();
    const windowListeners = new Map<string, Set<() => void>>();
    const fakeVisual = {
      height: 750,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, cb: () => void) => {
        if (!visualListeners.has(type)) visualListeners.set(type, new Set());
        visualListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        visualListeners.get(type)?.delete(cb);
      }),
    };
    const fakeWindow = {
      visualViewport: fakeVisual,
      addEventListener: vi.fn((type: string, cb: () => void) => {
        if (!windowListeners.has(type)) windowListeners.set(type, new Set());
        windowListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        windowListeners.get(type)?.delete(cb);
      }),
    };
    vi.stubGlobal("window", fakeWindow);

    const tree = renderSheetTree(true);
    const anchorEl = findByDataSlot(tree, "sheet-fixed-anchor");
    expect(anchorEl).not.toBeNull();
    const fakeAnchor = new FakeHTMLElement({ top: 750, bottom: 750 });
    anchorEl!.props.ref!.current = fakeAnchor;

    runEffects();
    expect(fakeWindow.addEventListener).toHaveBeenCalledWith(
      "resize",
      expect.any(Function),
    );

    // Simulate iOS 26 Safari resizes-content keyboard opening:
    // both visualViewport.height and position:fixed bottom:0 shrink 750 -> 440.
    fakeVisual.height = 440;
    fakeAnchor.setRect({ top: 440, bottom: 440 });
    for (const cb of visualListeners.get("resize") ?? []) cb();
    for (const cb of windowListeners.get("resize") ?? []) cb();
    flushAnimationFrames();

    const rerendered = renderSheetTree(true);
    const sheetContent = findSheetContent(rerendered);
    expect(sheetContent?.props.style).toEqual({
      translate: "0 -0px",
      "--kb": "0px",
      "--sheet-occlusion": "310px",
      "--sheet-max-h": "440px",
    });
  });

  it("preserves resizes-visual Safari pan lift and occlusion when fixed anchor stays put", () => {
    const visualListeners = new Map<string, Set<() => void>>();
    const fakeVisual = {
      height: 616,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, cb: () => void) => {
        if (!visualListeners.has(type)) visualListeners.set(type, new Set());
        visualListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        visualListeners.get(type)?.delete(cb);
      }),
    };
    vi.stubGlobal("window", {
      visualViewport: fakeVisual,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const tree = renderSheetTree(true);
    const anchorEl = findByDataSlot(tree, "sheet-fixed-anchor");
    expect(anchorEl).not.toBeNull();
    const fakeAnchor = new FakeHTMLElement({ top: 844, bottom: 844 });
    anchorEl!.props.ref!.current = fakeAnchor;

    runEffects();

    // Recorded iPhone resizes-visual trace: visualViewport shrinks & pans, fixed bottom stays at 844.
    fakeVisual.height = 352;
    fakeVisual.offsetTop = 196.66;
    for (const cb of visualListeners.get("resize") ?? []) cb();
    flushAnimationFrames();

    const rerendered = renderSheetTree(true);
    const sheetContent = findSheetContent(rerendered);
    expect(sheetContent?.props.style).toEqual({
      translate: "0 -67px",
      "--kb": "264px",
      "--sheet-occlusion": "67px",
    });
  });

  it("portals [data-slot=sheet-fixed-anchor] directly to document.body when open and not sideways", () => {
    const tree = renderSheetTree(true);

    // Must NOT be rendered inline in the caller's DOM tree (avoids content-visibility/transform traps).
    expect(findDirectByDataSlot(tree, "sheet-fixed-anchor")).toBeNull();

    // Must be portaled directly to document.body.
    const portaled = findPortalByDataSlot(tree, "sheet-fixed-anchor");
    expect(portaled).not.toBeNull();
    expect(portaled?.portal.containerInfo).toBe(globalThis.document.body);

    // Must not render when closed or sideways.
    expect(findByDataSlot(renderSheetTree(false), "sheet-fixed-anchor")).toBeNull();
    mockedSideways = true;
    expect(findByDataSlot(renderSheetTree(true), "sheet-fixed-anchor")).toBeNull();
  });

  it("toggles documentElement.dataset.sheetKeyboardOpen on mobile keyboard open and close", () => {
    const visualListeners = new Map<string, Set<() => void>>();
    const windowListeners = new Map<string, Set<() => void>>();
    const fakeVisual = {
      height: 750,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, cb: () => void) => {
        if (!visualListeners.has(type)) visualListeners.set(type, new Set());
        visualListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        visualListeners.get(type)?.delete(cb);
      }),
    };
    vi.stubGlobal("window", {
      visualViewport: fakeVisual,
      addEventListener: vi.fn((type: string, cb: () => void) => {
        if (!windowListeners.has(type)) windowListeners.set(type, new Set());
        windowListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        windowListeners.get(type)?.delete(cb);
      }),
    });

    const tree = renderSheetTree(true);
    const anchorEl = findByDataSlot(tree, "sheet-fixed-anchor");
    const fakeAnchor = new FakeHTMLElement({ top: 750, bottom: 750 });
    anchorEl!.props.ref!.current = fakeAnchor;
    runEffects();

    expect("sheetKeyboardOpen" in document.documentElement.dataset).toBe(false);

    // Keyboard opens (resizes-content): works even without standaloneIOS.
    fakeVisual.height = 440;
    fakeAnchor.setRect({ top: 440, bottom: 440 });
    for (const cb of visualListeners.get("resize") ?? []) cb();
    for (const cb of windowListeners.get("resize") ?? []) cb();
    flushAnimationFrames();

    const openTree = renderSheetTree(true);
    const openAnchor = findByDataSlot(openTree, "sheet-fixed-anchor");
    openAnchor!.props.ref!.current = fakeAnchor;
    runEffects();

    expect(document.documentElement.dataset.sheetKeyboardOpen).toBe("");
    expect(openAnchor?.props["data-keyboard-open"]).toBe("");

    // Keyboard closes: dataset attribute and anchor marker are removed.
    fakeVisual.height = 750;
    fakeAnchor.setRect({ top: 750, bottom: 750 });
    for (const cb of visualListeners.get("resize") ?? []) cb();
    for (const cb of windowListeners.get("resize") ?? []) cb();
    flushAnimationFrames();

    flushCleanups();
    const closedKbTree = renderSheetTree(true);
    const closedKbAnchor = findByDataSlot(closedKbTree, "sheet-fixed-anchor");
    closedKbAnchor!.props.ref!.current = fakeAnchor;
    runEffects();

    expect("sheetKeyboardOpen" in document.documentElement.dataset).toBe(false);
    expect(closedKbAnchor?.props["data-keyboard-open"]).toBeUndefined();
  });

  it("clears documentElement.dataset.sheetKeyboardOpen when the sheet closes", () => {
    const visualListeners = new Map<string, Set<() => void>>();
    const fakeVisual = {
      height: 616,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, cb: () => void) => {
        if (!visualListeners.has(type)) visualListeners.set(type, new Set());
        visualListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        visualListeners.get(type)?.delete(cb);
      }),
    };
    vi.stubGlobal("window", {
      visualViewport: fakeVisual,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const tree = renderSheetTree(true);
    const anchorEl = findByDataSlot(tree, "sheet-fixed-anchor");
    anchorEl!.props.ref!.current = new FakeHTMLElement({ top: 844, bottom: 844 });
    runEffects();

    fakeVisual.height = 352;
    fakeVisual.offsetTop = 196.66;
    for (const cb of visualListeners.get("resize") ?? []) cb();
    flushAnimationFrames();

    renderSheetTree(true);
    runEffects();
    expect(document.documentElement.dataset.sheetKeyboardOpen).toBe("");

    flushCleanups();
    renderSheetTree(false);
    runEffects();
    expect("sheetKeyboardOpen" in document.documentElement.dataset).toBe(false);
  });

  it("never sets documentElement.dataset.sheetKeyboardOpen on desktop sideways sheets", () => {
    mockedSideways = true;
    const visualListeners = new Map<string, Set<() => void>>();
    const fakeVisual = {
      height: 750,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, cb: () => void) => {
        if (!visualListeners.has(type)) visualListeners.set(type, new Set());
        visualListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        visualListeners.get(type)?.delete(cb);
      }),
    };
    vi.stubGlobal("window", {
      visualViewport: fakeVisual,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    renderSheetTree(true);
    runEffects();

    fakeVisual.height = 440;
    for (const cb of visualListeners.get("resize") ?? []) cb();
    flushAnimationFrames();

    renderSheetTree(true);
    runEffects();
    expect("sheetKeyboardOpen" in document.documentElement.dataset).toBe(false);
  });
});
