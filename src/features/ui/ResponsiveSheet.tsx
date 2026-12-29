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
import { cn } from "@/lib/utils";
import {
  focusedScrollDelta,
  keyboardGeometry,
  nextBaseline,
  sheetViewportStyle,
  viewportTop,
} from "@/features/ui/sheet-viewport";

function useKeyboardInset(active: boolean): { inset: number; lift: number } {
  const [state, setState] = useState<{
    active: boolean;
    inset: number;
    lift: number;
  }>({ active, inset: 0, lift: 0 });
  const baseline = useRef(0);

  if (state.active !== active) {
    setState({ active, inset: 0, lift: 0 });
  }

  useEffect(() => {
    if (!active) {
      baseline.current = 0;
      return;
    }

    const visual = window.visualViewport;
    if (!visual) return;

    baseline.current = visual.height;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        baseline.current = nextBaseline(baseline.current, visual.height);
        setState({
          active: true,
          ...keyboardGeometry(baseline.current, visual.height, viewportTop(visual)),
        });
      });
    };

    visual.addEventListener("resize", update);
    visual.addEventListener("scroll", update);

    return () => {
      cancelAnimationFrame(frame);
      visual.removeEventListener("resize", update);
      visual.removeEventListener("scroll", update);
    };
  }, [active]);

  return active && state.active ? state : { inset: 0, lift: 0 };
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
  const { inset, lift } = useKeyboardInset(open && !sideways);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const revealFrameRef = useRef(0);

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
  }, [inset, lift, open, sideways, scheduleReveal]);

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
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={sideways ? "right" : "bottom"}
        style={sideways ? undefined : sheetViewportStyle(inset, lift)}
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
          "data-[side=bottom]:max-h-[min(88svh,calc(100svh_-_var(--kb,0px)))] data-[side=bottom]:rounded-t-2xl",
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
  );
}
