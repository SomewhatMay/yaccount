import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const DEMO_SAVE = resolve(
  process.cwd(),
  "public/demo-save/yaccount-demo-save.json",
);

async function importDemoSave(page: Page) {
  await page.goto("/settings");
  await page.locator('input[type="file"]').setInputFiles(DEMO_SAVE);

  const confirmation = page.getByRole("alertdialog");
  await expect(
    confirmation.getByRole("heading", {
      name: "Replace everything with this file?",
    }),
  ).toBeVisible();
  await confirmation.getByLabel("Type replace to continue").fill("replace");
  await confirmation
    .getByRole("button", { name: "Replace everything" })
    .click();
  await expect(page.getByText("Import complete")).toBeVisible();
}

async function openQuickAdd(page: Page) {
  const fab = page.getByRole("button", { name: "Log a transaction" });
  await expect(fab).toBeVisible();
  await fab.click();
  await expect(page.getByRole("heading", { name: "Add an entry" })).toBeVisible();
}

test.describe("Mobile UX polish — sheet focus & FAB clearance", () => {
  test("autofocuses Amount on desktop fine-pointer side sheet", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "Desktop fine-pointer check");

    await page.goto("/");
    await openQuickAdd(page);

    const sheet = page.locator('[data-slot="sheet-content"]');
    await expect(sheet).toHaveAttribute("data-side", "right");
    await expect(page.getByLabel("Amount")).toBeFocused();
  });

  test("focuses SheetTitle without outline and skips Amount autofocus on mobile portrait", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "Mobile touch check");

    await page.goto("/");
    await openQuickAdd(page);

    const sheet = page.locator('[data-slot="sheet-content"]');
    const title = page.getByRole("heading", { name: "Add an entry" });
    await expect(sheet).toHaveAttribute("data-side", "bottom");
    await expect(title).toBeFocused();
    await expect(page.getByLabel("Amount")).not.toBeFocused();

    const outlineStyle = await title.evaluate(
      (el) => getComputedStyle(el).outlineStyle,
    );
    expect(outlineStyle).toBe("none");
  });

  test("keeps side-sheet placement on wide touch viewport without autofocusing Amount", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "Wide touch viewport check");

    // Landscape phone / tablet width (>= 40rem) with coarse touch pointer.
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto("/");
    await openQuickAdd(page);

    const sheet = page.locator('[data-slot="sheet-content"]');
    await expect(sheet).toHaveAttribute("data-side", "right");
    await expect(page.getByLabel("Amount")).not.toBeFocused();
  });

  test("clears the floating FAB when scrolled to the bottom on mobile", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "Mobile scroll clearance check");

    await importDemoSave(page);

    await page.goto("/categories");
    await expect(
      page.getByRole("heading", { name: "Categories" }).first(),
    ).toBeVisible();
    // Wait for demo categories to render so the page genuinely overflows vertically.
    await expect(page.locator("main").getByText("Groceries").first()).toBeVisible();

    const fab = page.getByRole("button", { name: "Log a transaction" });
    await expect(fab).toBeVisible();

    const metrics = await page.evaluate(() => {
      const maxScroll =
        document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo(0, document.documentElement.scrollHeight);
      const scrollY = window.scrollY;
      const main = document.querySelector("main");
      const fabEl = document.querySelector('button[aria-label="Log a transaction"]');
      if (!main || !fabEl) return null;

      const mainStyle = getComputedStyle(main);
      const mainPaddingBottom = parseFloat(mainStyle.paddingBottom);
      const fabRect = fabEl.getBoundingClientRect();
      const fabOccupiedFromBottom = window.innerHeight - fabRect.top;

      // Bottom edge of the last visible content child inside <main>.
      const lastChild = main.lastElementChild;
      const lastChildBottom = lastChild
        ? lastChild.getBoundingClientRect().bottom
        : main.getBoundingClientRect().bottom - mainPaddingBottom;

      return {
        maxScroll,
        scrollY,
        mainPaddingBottom,
        fabOccupiedFromBottom,
        fabTop: fabRect.top,
        lastChildBottom,
      };
    });

    expect(metrics).not.toBeNull();
    // Page must genuinely overflow vertically and scroll to the bottom.
    expect(metrics!.maxScroll).toBeGreaterThan(0);
    expect(metrics!.scrollY).toBeGreaterThan(0);
    // Main bottom padding must exceed the vertical space occupied by the FAB + tab bar.
    expect(metrics!.mainPaddingBottom).toBeGreaterThan(metrics!.fabOccupiedFromBottom);
    // At maximum scroll, the last content element sits cleanly above the FAB.
    expect(metrics!.lastChildBottom).toBeLessThanOrEqual(metrics!.fabTop);
  });
});
