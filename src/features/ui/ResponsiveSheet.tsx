"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { SM_UP, useMediaQuery } from "@/features/ui/useMediaQuery";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import {
  fixedBottomHeight,
  focusedScrollDelta,
  nextBaseline,
  resolvedSheetGeometry,
  sheetViewportStyle,
  viewportTop,
  type SheetGeometry,
} from "@/features/ui/sheet-viewport";

const CLOSED_GEOMETRY: SheetGeometry = {
  inset: 0,
  lift: 0,
  occlusion: 0,
  maxHeight: null,
};

let openSheetKeyboardCount = 0;

function useKeyboardInset(
  active: boolean,
  fixedAnchorRef: React.RefObject<HTMLDivElement | null>,
): SheetGeometry {
  const [state, setState] = useState<SheetGeometry & { active: boolean }>({
    active,
    ...CLOSED_GEOMETRY,
  });
  const baselineVisual = useRef(0);
  const baselineLayout = useRef(0);

  if (state.active !== active) {
    setState({ active, ...CLOSED_GEOMETRY });
  }

  useEffect(() => {
    if (!active) {
      baselineVisual.current = 0;
      baselineLayout.current = 0;
      return;
    }

    const visual = window.visualViewport;
    if (!visual) return;

    baselineVisual.current = visual.height;
    baselineLayout.current = fixedBottomHeight(fixedAnchorRef.current);
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        baselineVisual.current = nextBaseline(baselineVisual.current, visual.height);
        const layoutHeight = fixedBottomHeight(
          fixedAnchorRef.current,
          baselineLayout.current,
        );
        baselineLayout.current = nextBaseline(baselineLayout.current, layoutHeight);
        const next = resolvedSheetGeometry({
          baseline: baselineVisual.current,
          visualHeight: visual.height,
          viewportTop: viewportTop(visual),
          baselineLayout: baselineLayout.current,
          layoutHeight,
        });
        setState((prev) =>
          prev.active &&
          prev.inset === next.inset &&
          prev.lift === next.lift &&
          prev.occlusion === next.occlusion &&
          prev.maxHeight === next.maxHeight
            ? prev
            : { active: true, ...next },
        );
      });
    };

    visual.addEventListener("resize", update);
    visual.addEventListener("scroll", update);
    window.addEventListener("resize", update);

    return () => {
      cancelAnimationFrame(frame);
      visual.removeEventListener("resize", update);
      visual.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [active, fixedAnchorRef]);

  return active && state.active ? state : CLOSED_GEOMETRY;
}

/**
 * Editing opens a Sheet, never a mode-swap (§12.4) — but which edge it comes
 * from is a matter of where your hand is. On a phone it rises from the bottom,
 * under the thumb; from `sm` up it slides in from the right, beside the list you
 * were reading. Same component, same content, one rule.
 */
export function ResponsiveSheet({
  open,
  onOpenChange,
  title,
  description,
  className,
  bodyClassName,
  scrollHeader = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  scrollHeader?: boolean;
  children: React.ReactNode;
}) {
  // Prerender assumes the wider layout; the client corrects it on hydration.
  const sideways = useMediaQuery(SM_UP, true);
  const standalone = useMediaQuery("(display-mode: standalone)");
  const isStandalone =
    standalone ||
    (typeof navigator !== "undefined" &&
      (navigator as Navigator & { standalone?: boolean }).standalone === true);
  const standaloneIOS =
    isStandalone &&
    typeof navigator !== "undefined" &&
    (/^(iPhone|iPad|iPod)$/.test(navigator.platform) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
  const fixedAnchorRef = useRef<HTMLDivElement>(null);
  const geometry = useKeyboardInset(open && !sideways, fixedAnchorRef);
  const { inset, lift, maxHeight } = geometry;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const revealFrameRef = useRef(0);
  const mobileKeyboardOpen = open && !sideways && (inset > 0 || maxHeight !== null);
  const standaloneKeyboardOpen = standaloneIOS && mobileKeyboardOpen;
  const wasStandaloneKeyboardOpen = useRef(false);

  useEffect(() => {
    const root = typeof document !== "undefined" ? document.documentElement : null;
    if (!mobileKeyboardOpen || !root) return;
    openSheetKeyboardCount += 1;
    root.dataset.sheetKeyboardOpen = "";
    return () => {
      openSheetKeyboardCount = Math.max(0, openSheetKeyboardCount - 1);
      if (openSheetKeyboardCount === 0) {
        delete root.dataset.sheetKeyboardOpen;
      }
    };
  }, [mobileKeyboardOpen]);

  useEffect(() => {
    const dismissed = wasStandaloneKeyboardOpen.current && !standaloneKeyboardOpen;
    wasStandaloneKeyboardOpen.current = standaloneKeyboardOpen;
    if (!dismissed || !open || sideways) return;

    const body = bodyRef.current;
    const focused = document.activeElement;
    if (
      !body ||
      !(focused instanceof HTMLElement) ||
      !body.contains(focused) ||
      !focused.matches("input, textarea, [contenteditable='true']")
    ) {
      return;
    }

    // iOS can restore the viewport while the input still owns its native toolbar.
    // Give a keyboard swap or a new focus gesture time to cancel the blur.
    const timer = window.setTimeout(() => {
      if (document.activeElement === focused) focused.blur();
    }, 150);
    const cancel = () => window.clearTimeout(timer);
    document.addEventListener("focusin", cancel, { once: true });
    body.addEventListener("pointerdown", cancel, { once: true });

    return () => {
      cancel();
      document.removeEventListener("focusin", cancel);
      body.removeEventListener("pointerdown", cancel);
    };
  }, [open, sideways, standaloneKeyboardOpen]);

  const hasFocusedDescendant = useCallback((): boolean => {
    const body = bodyRef.current;
    const focused = document.activeElement;
    return Boolean(body && focused instanceof HTMLElement && body.contains(focused));
  }, []);

  const scheduleReveal = useCallback(() => {
    cancelAnimationFrame(revealFrameRef.current);
    revealFrameRef.current = requestAnimationFrame(() => {
      revealFrameRef.current = 0;
      const body = bodyRef.current;
      const focused = document.activeElement;
      if (!body || !(focused instanceof HTMLElement) || !body.contains(focused)) return;
      const group = focused.closest("[data-focus-reveal-group]");
      const target = group && body.contains(group) ? group : focused;
      const delta = focusedScrollDelta(
        body.getBoundingClientRect(),
        target.getBoundingClientRect(),
        16,
      );
      if (delta) body.scrollTop += delta;
    });
  }, []);

  useEffect(() => {
    if (!open || sideways) return;
    scheduleReveal();
    return () => {
      cancelAnimationFrame(revealFrameRef.current);
      revealFrameRef.current = 0;
    };
  }, [inset, lift, maxHeight, open, sideways, scheduleReveal]);

  useEffect(() => {
    if (!open || sideways) return;
    const body = bodyRef.current;
    if (!body || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (hasFocusedDescendant()) {
        scheduleReveal();
      }
    });
    for (const child of Array.from(body.children)) {
      observer.observe(child);
    }

    return () => {
      observer.disconnect();
      cancelAnimationFrame(revealFrameRef.current);
      revealFrameRef.current = 0;
    };
  }, [open, sideways, hasFocusedDescendant, scheduleReveal]);
  const header = (
    <SheetHeader>
      <SheetTitle ref={titleRef} tabIndex={-1} className="font-display text-xl">
        {title}
      </SheetTitle>
      {description ? (
        <SheetDescription>{description}</SheetDescription>
      ) : (
        <SheetDescription className="sr-only">{title}</SheetDescription>
      )}
    </SheetHeader>
  );

  return (
    <>
      {open &&
        !sideways &&
        typeof document !== "undefined" &&
        document.body &&
        createPortal(
          <div
            ref={fixedAnchorRef}
            aria-hidden="true"
            data-slot="sheet-fixed-anchor"
            data-keyboard-open={mobileKeyboardOpen ? "" : undefined}
            className="pointer-events-none fixed inset-x-0 bottom-0 h-0"
          />,
          document.body,
        )}
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side={sideways ? "right" : "bottom"}
          style={sideways ? undefined : sheetViewportStyle(geometry)}
          onOpenAutoFocus={(event) => {
            if (!sideways) {
              event.preventDefault();
              titleRef.current?.focus({ preventScroll: true });
            }
          }}
          className={cn(
            "after:bg-popover max-w-full min-w-0 touch-pan-y gap-0 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[var(--sheet-occlusion,0px)] after:content-['']",
            // A bottom sheet stops short of the top edge so the screen behind it
            // stays visible — you are editing a row, not leaving the ledger.
            "data-[side=bottom]:max-h-[min(88svh,calc(100svh_-_var(--kb,0px)),var(--sheet-max-h,100svh))] data-[side=bottom]:rounded-t-2xl",
            "sm:max-w-md",
            className,
          )}
        >
          {!scrollHeader && header}
          <div
            ref={bodyRef}
            data-slot="sheet-body"
            onFocusCapture={() => scheduleReveal()}
            onTransitionEnd={() => {
              if (open && !sideways && hasFocusedDescendant()) {
                scheduleReveal();
              }
            }}
            className={cn(
              "min-h-0 flex-1 [scroll-padding-bottom:calc(1rem+env(safe-area-inset-bottom,0px))] overflow-x-hidden overflow-y-auto overscroll-contain",
              scrollHeader && "space-y-4",
              bodyClassName,
            )}
          >
            {scrollHeader && header}
            {children}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
