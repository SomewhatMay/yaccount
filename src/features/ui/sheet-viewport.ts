const KEYBOARD_THRESHOLD = 60;

interface VerticalRect {
  top: number;
  bottom: number;
}

export function focusedScrollDelta(
  scrollport: VerticalRect,
  field: VerticalRect,
  padding: number,
): number {
  const visibleTop = scrollport.top + padding;
  const visibleBottom = scrollport.bottom - padding;
  if (field.bottom > visibleBottom) return Math.round(field.bottom - visibleBottom);
  if (field.top < visibleTop) return Math.round(field.top - visibleTop);
  return 0;
}

export function keyboardInset(base: number, height: number): number {
  const delta = Math.round(base - height);
  return delta > KEYBOARD_THRESHOLD ? delta : 0;
}

export function keyboardGeometry(
  base: number,
  height: number,
  viewportTop: number,
): { inset: number; lift: number } {
  const inset = keyboardInset(base, height);
  return {
    inset,
    lift: Math.max(0, Math.round(inset - viewportTop)),
  };
}

export function viewportTop(viewport: VisualViewport): number {
  return viewport.offsetTop;
}

export function fixedBottomHeight(
  probe: { getBoundingClientRect(): { bottom: number } } | null,
  fallback = 0,
): number {
  const bottom = probe?.getBoundingClientRect().bottom ?? 0;
  if (bottom > 0) return bottom;
  const docHeight =
    typeof document !== "undefined" ? (document.documentElement?.clientHeight ?? 0) : 0;
  return docHeight > 0 ? docHeight : fallback;
}

export interface SheetGeometryInput {
  baseline: number;
  visualHeight: number;
  viewportTop: number;
  baselineLayout: number;
  layoutHeight: number;
}

export interface SheetGeometry {
  inset: number;
  lift: number;
  occlusion: number;
  maxHeight: number | null;
}

export function resolvedSheetGeometry({
  baseline,
  visualHeight,
  viewportTop: vpTop,
  baselineLayout,
  layoutHeight,
}: SheetGeometryInput): SheetGeometry {
  const rawInset = keyboardInset(baseline, visualHeight);
  const layoutShrink = Math.max(0, Math.round(baselineLayout - layoutHeight));
  const inset = Math.max(0, rawInset - layoutShrink);
  const lift = Math.max(0, Math.round(inset - vpTop));
  const maxHeight =
    rawInset > 0 && layoutShrink > 0
      ? Math.min(Math.round(baseline * 0.88), Math.round(visualHeight))
      : null;
  // Safari can show the page through its keyboard chrome below the resized
  // fixed edge. Paint through that gap without moving or shrinking the sheet.
  const occlusion = lift + (rawInset > 0 ? layoutShrink : 0);
  return { inset, lift, occlusion, maxHeight };
}

export function nextBaseline(prev: number, height: number): number {
  return Math.max(prev, height);
}

export function sheetKeyboardStyle(
  inset: number,
  lift = inset,
): {
  translate: string;
  "--kb": string;
} {
  return {
    translate: `0 -${lift}px`,
    "--kb": `${inset}px`,
  };
}

export function sheetViewportStyle({
  inset,
  lift,
  occlusion,
  maxHeight,
}: SheetGeometry): ReturnType<typeof sheetKeyboardStyle> & {
  "--sheet-occlusion": string;
  "--sheet-max-h"?: string;
} {
  const style: ReturnType<typeof sheetKeyboardStyle> & {
    "--sheet-occlusion": string;
    "--sheet-max-h"?: string;
  } = {
    ...sheetKeyboardStyle(inset, lift),
    "--sheet-occlusion": `${occlusion}px`,
  };
  if (maxHeight !== null) {
    style["--sheet-max-h"] = `${maxHeight}px`;
  }
  return style;
}
