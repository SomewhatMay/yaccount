import { expect, test, type Page } from "@playwright/test";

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

    await page.goto("/categories");
    await expect(
      page.getByRole("heading", { name: "Categories" }).first(),
    ).toBeVisible();

    const fab = page.getByRole("button", { name: "Log a transaction" });
    await expect(fab).toBeVisible();

    const metrics = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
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
        mainPaddingBottom,
        fabOccupiedFromBottom,
        fabTop: fabRect.top,
        lastChildBottom,
      };
    });

    expect(metrics).not.toBeNull();
    // Main bottom padding must exceed the vertical space occupied by the FAB + tab bar.
    expect(metrics!.mainPaddingBottom).toBeGreaterThan(metrics!.fabOccupiedFromBottom);
    // At maximum scroll, the last content element sits cleanly above the FAB.
    expect(metrics!.lastChildBottom).toBeLessThanOrEqual(metrics!.fabTop);
  });
});
