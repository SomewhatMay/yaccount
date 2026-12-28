import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("iPhone PWA interaction layout", () => {
  it("opts the viewport into safe-area insets", () => {
    expect(read("../../app/layout.tsx")).toContain('viewportFit: "cover"');
  });

  it("adds bottom spacing only when the device reports a safe-area inset", () => {
    expect(read("../shell/BottomTabBar.tsx")).toContain(
      'paddingBottom: "env(safe-area-inset-bottom, 0px)"',
    );
    expect(read("../AppShell.tsx")).toContain(
      "calc(var(--mobile-tab-bar-height) + 5.5rem + env(safe-area-inset-bottom, 0px))",
    );

    const fab = read("../shell/QuickAddFab.tsx");
    expect(fab.match(/env\(safe-area-inset-bottom,\s*0px\)/g)).toHaveLength(2);
  });

  it("reserves enough mobile bottom scroll padding to clear the tab bar and floating FAB", () => {
    const shell = read("../AppShell.tsx");
    const fab = read("../shell/QuickAddFab.tsx");

    const fabSizeMatch = fab.match(/\bsize-(\d+(?:\.\d+)?)\b/);
    const fabBottomMatch = fab.match(
      /bottom-\[calc\(var\(--mobile-tab-bar-height\)_\+_(\d+(?:\.\d+)?)rem_\+_env\(safe-area-inset-bottom,0px\)\)\]/,
    );
    const mainPaddingMatch = shell.match(
      /calc\(var\(--mobile-tab-bar-height\)\s*\+\s*(\d+(?:\.\d+)?)rem\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\)/,
    );

    expect(fabSizeMatch).not.toBeNull();
    expect(fabBottomMatch).not.toBeNull();
    expect(mainPaddingMatch).not.toBeNull();

    // Tailwind spacing scale: 1 unit = 0.25rem.
    const fabHeightRem = Number(fabSizeMatch![1]) * 0.25;
    const fabBottomOffsetRem = Number(fabBottomMatch![1]);
    const mainBottomExtraRem = Number(mainPaddingMatch![1]);

    // Main content bottom padding (above --mobile-tab-bar-height + safe-area) must
    // exceed the FAB's bottom offset + height with at least 1rem breathing room.
    expect(mainBottomExtraRem).toBeGreaterThanOrEqual(
      fabBottomOffsetRem + fabHeightRem + 1,
    );
  });

  it("prevents selection and native touch gestures only on the FAB interaction", () => {
    const fab = read("../shell/QuickAddFab.tsx");

    expect(fab).toContain("select-none");
    expect(fab).toContain("[-webkit-user-select:none]");
    expect(fab).toContain("touch-none");
    expect(read("../../app/globals.css")).not.toContain("* { user-select: none");
  });

  it("contains bottom-sheet scrolling to the vertical axis", () => {
    const sheet = read("./ResponsiveSheet.tsx");

    expect(sheet).toContain("overflow-x-hidden");
    expect(sheet).toContain("overflow-y-auto");
    expect(sheet).toContain("touch-pan-y");
    expect(sheet).not.toContain("offsetTop");
    expect(sheet).not.toContain("innerHeight");
    expect(sheet).toContain("requestAnimationFrame");
    expect(sheet).toContain('"scroll"');
  });

  it("scopes the sheet transition to keyboard movement", () => {
    expect(read("../../components/ui/sheet.tsx")).not.toContain("transition ");
  });

  it("does not animate after Safari reports its final keyboard resize", () => {
    const sheet = read("../../components/ui/sheet.tsx");

    expect(sheet).not.toContain("transition-[translate]");
    expect(sheet).toContain("transition-none");
  });

  it("gives phone Search explicit focus and visual-viewport geometry", () => {
    const palette = read("../shell/CommandPalette.tsx");
    const command = read("../../components/ui/command.tsx");
    const layout = read("../../app/layout.tsx");

    expect(palette).toContain("useVisualViewportBox");
    expect(palette).toContain("autoFocus={!sideways}");
    expect(command).toContain("w-full text-base sm:text-sm");
    expect(command).toContain("--visual-viewport-top");
    expect(command).toContain("--visual-viewport-height");
    expect(command).toContain("env(safe-area-inset-top,0px)+2.75rem");
    expect(command).toContain("env(safe-area-inset-bottom,0px)-3.25rem");
    expect(command).toContain("max-h-none flex-1");
    expect(layout).not.toContain("maximumScale");
    expect(layout).not.toContain("userScalable");
  });

  it("waits for the FAB click before mounting quick-add", () => {
    const fab = read("../shell/QuickAddFab.tsx");

    expect(fab).toContain("pendingPointerQuickAdd");
    expect(fab).toContain("if (pendingPointerQuickAdd.current)");
  });

  it("shows pending feedback for tab navigation", () => {
    expect(read("../shell/BottomTabBar.tsx")).toContain("useLinkStatus");
  });

  it("skips layout work for off-screen dashboard widgets", () => {
    const widget = read("../reports/WidgetShell.tsx");

    expect(widget).toContain("content-visibility");
    expect(widget).toContain("contain-intrinsic-size");
  });

  it("routes every dropdown trigger through RowActions", () => {
    const featureRoot = new URL("../", import.meta.url);
    const directTriggerImports = readdirSync(featureRoot, {
      recursive: true,
      encoding: "utf8",
    })
      .filter(
        (path) =>
          /\.tsx?$/.test(path) &&
          path.replace(/\\/g, "/") !== "ui/RowActions.tsx" &&
          !path.endsWith(".test.ts"),
      )
      .filter((path) =>
        /import\s*\{[^}]*\bDropdownMenuTrigger\b[^}]*\}\s*from\s*["']@\/components\/ui\/dropdown-menu["']/s.test(
          readFileSync(new URL(path, featureRoot), "utf8"),
        ),
      )
      .sort();

    expect(directTriggerImports).toEqual([]);
  });
});
