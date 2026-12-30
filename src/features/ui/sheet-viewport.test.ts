import { describe, expect, it } from "vitest";
import {
  fixedBottomHeight,
  keyboardGeometry,
  keyboardInset,
  nextBaseline,
  focusedScrollDelta,
  resolvedSheetGeometry,
  sheetKeyboardStyle,
  sheetViewportStyle,
} from "@/features/ui/sheet-viewport";

describe("iOS bottom-sheet keyboard inset", () => {
  it("separates keyboard height from the recorded Safari viewport pan", () => {
    expect(keyboardGeometry(616, 352, 196.66)).toEqual({
      inset: 264,
      lift: 67,
    });
  });

  it("rounds real keyboard movement and ignores non-keyboard deltas", () => {
    expect(keyboardInset(800, 800)).toBe(0);
    expect(keyboardInset(800, 797)).toBe(0);
    expect(keyboardInset(800, 500)).toBe(300);

    const fractional = keyboardInset(800, 652.6666);
    expect(fractional).toBe(147);
    expect(Number.isInteger(fractional)).toBe(true);

    expect(keyboardInset(600, 700)).toBe(0);
  });

  it("turns the recorded iPhone samples into one keyboard transition", () => {
    const outputs = [616, 352].map((height) => keyboardInset(616, height));
    const transitions = outputs
      .slice(1)
      .filter((value, index) => value !== outputs[index]);

    expect(new Set(outputs).size).toBe(2);
    expect(transitions).toHaveLength(1);
  });

  it("recovers a baseline captured while the keyboard was already open", () => {
    const shrunken = nextBaseline(0, 352);
    expect(shrunken).toBe(352);
    expect(keyboardInset(shrunken, 352)).toBe(0);

    const recovered = nextBaseline(shrunken, 616);
    expect(recovered).toBe(616);
    expect(keyboardInset(recovered, 616)).toBe(0);
    expect(nextBaseline(recovered, 352)).toBe(616);
  });

  it("moves the sheet with a separate translate property", () => {
    const style = sheetKeyboardStyle(264);

    expect(style).toEqual({ translate: "0 -264px", "--kb": "264px" });
    expect(style).not.toHaveProperty("transform");
    expect(style).not.toHaveProperty("bottom");
  });

  it("extends the sheet surface through the recorded Safari obstruction", () => {
    expect(
      sheetViewportStyle({ inset: 264, lift: 67, occlusion: 67, maxHeight: null }),
    ).toEqual({
      translate: "0 -67px",
      "--kb": "264px",
      "--sheet-occlusion": "67px",
    });
  });

  it("scrolls only enough to reveal a focused field inside its scrollport", () => {
    const scrollport = { top: 100, bottom: 400 };

    expect(focusedScrollDelta(scrollport, { top: 360, bottom: 450 }, 16)).toBe(66);
    expect(focusedScrollDelta(scrollport, { top: 70, bottom: 120 }, 16)).toBe(-46);
    expect(focusedScrollDelta(scrollport, { top: 150, bottom: 350 }, 16)).toBe(0);
  });

  it("avoids double-lifting and double-shrinking under resizes-content", () => {
    expect(
      resolvedSheetGeometry({
        baseline: 750,
        visualHeight: 440,
        viewportTop: 0,
        baselineLayout: 750,
        layoutHeight: 440,
      }),
    ).toEqual({
      inset: 0,
      lift: 0,
      occlusion: 310,
      maxHeight: 440,
    });
  });

  it("handles partial resizes-content where layout shrinks less than visual viewport", () => {
    expect(
      resolvedSheetGeometry({
        baseline: 750,
        visualHeight: 450,
        viewportTop: 0,
        baselineLayout: 750,
        layoutHeight: 550,
      }),
    ).toEqual({
      inset: 100,
      lift: 100,
      occlusion: 300,
      maxHeight: 450,
    });
  });

  it("preserves resizes-visual Safari pan geometry with maxHeight null", () => {
    expect(
      resolvedSheetGeometry({
        baseline: 616,
        visualHeight: 352,
        viewportTop: 196.66,
        baselineLayout: 844,
        layoutHeight: 844,
      }),
    ).toEqual({
      inset: 264,
      lift: 67,
      occlusion: 67,
      maxHeight: null,
    });
  });

  it("preserves resizes-visual standalone PWA geometry with maxHeight null", () => {
    expect(
      resolvedSheetGeometry({
        baseline: 812,
        visualHeight: 500,
        viewportTop: 0,
        baselineLayout: 812,
        layoutHeight: 812,
      }),
    ).toEqual({
      inset: 312,
      lift: 312,
      occlusion: 312,
      maxHeight: null,
    });
  });

  it("does not paint below the sheet for a small viewport resize without a keyboard", () => {
    const geometry = resolvedSheetGeometry({
      baseline: 750,
      visualHeight: 720,
      viewportTop: 0,
      baselineLayout: 750,
      layoutHeight: 720,
    });
    expect(geometry).toEqual({ inset: 0, lift: 0, occlusion: 0, maxHeight: null });
  });

  it("emits --sheet-max-h only when maxHeight is provided", () => {
    expect(
      sheetViewportStyle({ inset: 0, lift: 0, occlusion: 310, maxHeight: 440 }),
    ).toEqual({
      translate: "0 -0px",
      "--kb": "0px",
      "--sheet-occlusion": "310px",
      "--sheet-max-h": "440px",
    });

    const withoutMax = sheetViewportStyle({
      inset: 264,
      lift: 67,
      occlusion: 67,
      maxHeight: null,
    });
    expect(withoutMax).toEqual({
      translate: "0 -67px",
      "--kb": "264px",
      "--sheet-occlusion": "67px",
    });
    expect(withoutMax).not.toHaveProperty("--sheet-max-h");
  });

  it("reads fixed bottom height from the probe and falls back safely in jsdom", () => {
    const probe = { getBoundingClientRect: () => ({ bottom: 750 }) };
    expect(fixedBottomHeight(probe)).toBe(750);

    const zeroProbe = { getBoundingClientRect: () => ({ bottom: 0 }) };
    expect(fixedBottomHeight(zeroProbe, 616)).toBe(616);
    expect(fixedBottomHeight(null, 500)).toBe(500);
  });
});
