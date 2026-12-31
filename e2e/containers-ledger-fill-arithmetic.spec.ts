import { expect, test, type Page } from "@playwright/test";

async function openReady(page: Page, path: string, marker: string | RegExp) {
  await page.goto(path);
  await expect(
    page.getByText(marker, { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
}

async function createCategory(
  page: Page,
  name: string,
  direction: "Expense" | "Income" = "Expense",
) {
  await openReady(page, "/categories", "Categories");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByRole("heading", { name: "New category" })).toBeVisible();
  await page.getByLabel("Name").fill(name);
  await page.getByRole("radio", { name: direction }).click();
  await page.getByRole("button", { name: "Create category" }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}

async function openQuickAdd(page: Page) {
  const fab = page.getByRole("button", { name: "Log a transaction" });
  await fab.focus();
  await fab.press("Enter");
  await expect(page.getByRole("heading", { name: "Add an entry" })).toBeVisible();
}

async function chooseOption(page: Page, label: string, option: string) {
  const combobox = page.getByRole("combobox", { name: label });
  await combobox.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function createSpendDownGoal(
  page: Page,
  name: string,
  target: string,
  deadline = "2027-12-31",
) {
  await openReady(page, "/goals", "Goals");
  await page
    .getByRole("button", { name: /^New( goal)?$/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "New savings goal" })).toBeVisible();
  await page.getByLabel("Goal name").fill(name);
  await page.getByLabel(/^Target/).fill(target);
  await page.getByLabel("Deadline").fill(deadline);
  await page.getByRole("button", { name: "Create goal" }).click();
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
}

test.describe("Containers, ledger category filter, fill button, and arithmetic", () => {
  test("E2E-1: archived-goal containers sink to Archived goals in ContainersView and QuickAddSheet", async ({
    page,
  }) => {
    await createSpendDownGoal(page, "Alpha Trip", "100");

    // Fund the goal to completion via QuickAdd transfer.
    await openQuickAdd(page);
    await page.getByRole("radio", { name: "Transfer" }).click();
    await chooseOption(page, "To container", "Alpha Trip");
    await page.getByLabel("Amount").fill("100");
    await page.getByRole("button", { name: "Move money" }).click();
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeHidden();

    // Archive the completed goal on /goals.
    await openReady(page, "/goals", "Goals");
    await page.getByRole("button", { name: /Actions for Alpha Trip/i }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await expect(page.getByText("Goal archived")).toBeVisible();

    // On /containers, Alpha Trip is in the visible "Archived goals" section at the bottom of active containers.
    await openReady(page, "/containers", "Containers");
    const archivedGoalsSection = page.getByTestId("archived-goals-section");
    await expect(archivedGoalsSection).toBeVisible();
    await expect(archivedGoalsSection.getByText("Archived goals")).toBeVisible();
    await expect(archivedGoalsSection.getByText("Alpha Trip")).toBeVisible();

    // In QuickAddSheet container picker, Alpha Trip appears under "Archived goals" at the bottom.
    await openQuickAdd(page);
    await page.getByRole("combobox", { name: "Container" }).click();
    await expect(page.getByRole("listbox").getByText("Archived goals")).toBeVisible();
    const options = await page.getByRole("option").allTextContents();
    expect(options[options.length - 1]).toBe("Alpha Trip");
  });

  test("E2E-2: type-filtered ledger categories pause out-of-type selections and show transfer empty state", async ({
    page,
  }) => {
    await createCategory(page, "Groceries", "Expense");
    await createCategory(page, "Salary", "Income");

    // Log one expense and one income.
    await openQuickAdd(page);
    await page.getByLabel("Amount").fill("42");
    await page.getByLabel("Vendor").fill("Corner Market");
    await chooseOption(page, "Category", "Groceries");
    await page.getByRole("button", { name: "Log expense" }).click();
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeHidden();

    await openQuickAdd(page);
    await page.getByRole("radio", { name: "Income" }).click();
    await page.getByLabel("Amount").fill("2500");
    await page.getByLabel("Source").fill("Acme Corp");
    await chooseOption(page, "Category", "Salary");
    await page.getByRole("button", { name: "Log income" }).click();
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeHidden();

    await openReady(page, "/ledger", "Ledger");

    // Select Type = Income → only income categories appear.
    await page.getByRole("button", { name: /^Type/ }).click();
    await page.getByLabel("Income", { exact: true }).click();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: /^Category/ }).click();
    await expect(page.getByLabel("Salary", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Groceries", { exact: true })).toHaveCount(0);
    // Select Salary.
    await page.getByLabel("Salary", { exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Acme Corp")).toBeVisible();

    // Switch Type from Income → Expense: expense rows appear immediately (paused Salary doesn't zero out the list).
    await page.getByRole("button", { name: /^Type/ }).click();
    await page.getByLabel("Income", { exact: true }).click();
    await page.getByLabel("Expense", { exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Corner Market")).toBeVisible();

    // Opening Category shows Groceries active and Salary dimmed under "None under this category".
    await page.getByRole("button", { name: /^Category/ }).click();
    await expect(page.getByLabel("Groceries", { exact: true })).toBeVisible();
    await expect(page.getByText("None under this category")).toBeVisible();
    await expect(page.getByLabel("Salary", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");

    // Switch Type to Transfer only → "Transfers have no categories".
    await page.getByRole("button", { name: /^Type/ }).click();
    await page.getByLabel("Expense", { exact: true }).click();
    await page.getByLabel("Transfer", { exact: true }).click();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: /^Category/ }).click();
    await expect(page.getByText("Transfers have no categories")).toBeVisible();
  });

  test("E2E-3: Fill container button in QuickAddSheet and EditTransactionSheet", async ({
    page,
  }) => {
    await createCategory(page, "Gear", "Expense");
    await createSpendDownGoal(page, "Laptop Fund", "1000");

    // Contribute $600 to Laptop Fund.
    await openQuickAdd(page);
    await page.getByRole("radio", { name: "Transfer" }).click();
    await chooseOption(page, "To container", "Laptop Fund");
    await page.getByLabel("Amount").fill("600");
    await page.getByRole("button", { name: "Move money" }).click();
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeHidden();

    // Spend $200 out of Laptop Fund (balance = $400, goalBasis = $600 → $400 needed).
    await openQuickAdd(page);
    await page.getByLabel("Amount").fill("200");
    await page.getByLabel("Vendor").fill("Accessory Shop");
    await chooseOption(page, "Category", "Gear");
    await chooseOption(page, "Container", "Laptop Fund");
    await page.getByRole("button", { name: "Log expense" }).click();
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeHidden();

    // Open QuickAddSheet → Transfer → pick Laptop Fund as To → +$400.00 (Fill Remaining) appears.
    await openQuickAdd(page);
    await page.getByRole("radio", { name: "Transfer" }).click();
    await chooseOption(page, "To container", "Laptop Fund");
    const fillBtn = page.getByRole("button", {
      name: "+$400.00 (Fill Remaining) for Laptop Fund",
    });
    await expect(fillBtn).toBeVisible();
    await expect(fillBtn).toHaveText("+$400.00 (Fill Remaining)");
    await fillBtn.click();
    await expect(page.getByLabel("Amount")).toHaveValue("400.00");
    await page.getByRole("button", { name: "Move money" }).click();
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeHidden();

    // Create a second partially-filled goal and edit its $250 transfer:
    // excluding the edited transfer leaves $1,000 needed (not $750).
    await createSpendDownGoal(page, "Camera Fund", "1000");
    await openQuickAdd(page);
    await page.getByRole("radio", { name: "Transfer" }).click();
    await chooseOption(page, "To container", "Camera Fund");
    await page.getByLabel("Amount").fill("250");
    await page.getByLabel("Transfer label").fill("Camera deposit");
    await page.getByRole("button", { name: "Move money" }).click();
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeHidden();

    await openReady(page, "/ledger", "Ledger");
    await page.getByText("Camera deposit").click();
    await expect(page.getByRole("heading", { name: "Edit transfer" })).toBeVisible();
    const editFillBtn = page.getByRole("button", {
      name: "+$1,000.00 (Fill Remaining) for Camera Fund",
    });
    await expect(editFillBtn).toBeVisible();
    await expect(editFillBtn).toHaveText("+$1,000.00 (Fill Remaining)");
    await editFillBtn.click();
    await expect(page.getByLabel("Amount")).toHaveValue("1000.00");
  });

  test("E2E-4: arithmetic expressions, percentages, operator strip, and SignToggle flip", async ({
    page,
  }) => {
    await createCategory(page, "Dining", "Expense");

    // 1. Type `100 + 13%` → live preview `= $113.00`; first Enter evaluates in place without submitting; second Enter logs as `$113.00`.
    await openQuickAdd(page);
    await page.getByLabel("Vendor").fill("Taxed Dinner");
    await chooseOption(page, "Category", "Dining");
    const amount = page.getByLabel("Amount");
    await amount.fill("100 + 13%");
    await expect(page.getByTestId("amount-preview")).toHaveText("= $113.00");
    await amount.press("Enter");
    await expect(amount).toHaveValue("113.00");
    await expect(amount).toBeFocused();
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeVisible();
    await amount.press("Enter");
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeHidden();

    await openReady(page, "/ledger", "Ledger");
    await expect(page.getByText("Taxed Dinner")).toBeVisible();
    await expect(page.getByText("-$113.00").first()).toBeVisible();

    // 2. Tap operator strip buttons (`25` `×` `2` `=`) → commits `50.00`.
    await openQuickAdd(page);
    await amount.click();
    await amount.fill("25");
    await page.getByRole("button", { name: "Multiply" }).click();
    await amount.type("2");
    await expect(page.getByTestId("amount-preview")).toHaveText("= $50.00");
    await page.getByRole("button", { name: "Evaluate expression" }).click();
    await expect(amount).toHaveValue("50.00");

    // 3. `10 - 25` on Expense flips SignToggle from money out (−) to money in (+) with `15.00`.
    await amount.fill("10 - 25");
    await expect(page.getByTestId("amount-preview")).toHaveText("= -$15.00");
    await page.getByRole("button", { name: "Evaluate expression" }).click();
    await expect(amount).toHaveValue("15.00");
    await expect(
      page.getByRole("button", { name: "Money in — switch to money out" }),
    ).toBeVisible();
  });

  test("E2E-5: mobile sheet focus positioning and Tab order for AmountInput", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await createCategory(page, "Cafe", "Expense");

    async function expectInsideSheetBody(locator: ReturnType<Page["locator"]>) {
      const sheetBody = page.locator('[data-slot="sheet-body"]');
      await expect(sheetBody).toBeVisible();
      await expect(locator).toBeVisible();
      await expect
        .poll(async () => {
          const [bodyBox, targetBox] = await Promise.all([
            sheetBody.boundingBox(),
            locator.boundingBox(),
          ]);
          if (!bodyBox || !targetBox) return false;
          return (
            targetBox.y >= bodyBox.y - 1 &&
            targetBox.y + targetBox.height <= bodyBox.y + bodyBox.height + 1
          );
        })
        .toBe(true);
    }

    // 1. QuickAddSheet on mobile: focus Amount, verify full group fits, Tab skips operator strip, tap Vendor/Notes.
    await openQuickAdd(page);
    const quickAmount = page.getByLabel("Amount");
    const quickGroup = page.locator("[data-focus-reveal-group]").first();
    await quickAmount.click();
    await expect(
      page.getByRole("toolbar", { name: "Arithmetic operators" }),
    ).toBeVisible();
    await expectInsideSheetBody(quickGroup);

    await page.keyboard.press("Tab");
    const quickVendor = page.getByLabel("Vendor");
    await expect(quickVendor).toBeFocused();
    await expect(page.getByRole("toolbar", { name: "Arithmetic operators" })).toHaveCount(
      0,
    );
    await expectInsideSheetBody(quickVendor);

    const quickNotes = page.getByLabel("Notes");
    await quickNotes.click();
    await expect(quickNotes).toBeFocused();
    await expectInsideSheetBody(quickNotes);

    // Log a transaction so we can verify EditTransactionSheet as well.
    await quickAmount.fill("12.50");
    await quickVendor.fill("Morning Coffee");
    await chooseOption(page, "Category", "Cafe");
    await page.getByRole("button", { name: "Log expense" }).click();
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeHidden();

    // 2. EditTransactionSheet on mobile: repeat focus, Tab order, and Notes positioning checks.
    await openReady(page, "/ledger", "Ledger");
    await page.getByText("Morning Coffee").click();
    await expect(page.getByRole("heading", { name: "Edit transaction" })).toBeVisible();

    const editAmount = page.getByLabel("Amount");
    const editGroup = page.locator("[data-focus-reveal-group]").first();
    await editAmount.click();
    await expect(
      page.getByRole("toolbar", { name: "Arithmetic operators" }),
    ).toBeVisible();
    await expectInsideSheetBody(editGroup);

    await page.keyboard.press("Tab");
    await expect(page.getByRole("toolbar", { name: "Arithmetic operators" })).toHaveCount(
      0,
    );
    await expect(page.getByRole("combobox", { name: "Container" })).toBeFocused();

    const editNotes = page.getByLabel("Notes");
    await editNotes.click();
    await expect(editNotes).toBeFocused();
    await expectInsideSheetBody(editNotes);
  });

  test("E2E-6: resizes-content keeps QuickAddSheet controls reachable and paints below the sheet", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openReady(page, "/", "Dashboard");
    await openQuickAdd(page);

    const sheet = page.locator('[data-slot="sheet-content"][data-side="bottom"]');
    const sheetBody = page.locator('[data-slot="sheet-body"]');
    await expect(sheet).toBeVisible();

    const amount = page.getByLabel("Amount");
    await amount.click();
    await expect(amount).toBeFocused();

    // Simulate iOS 26 Safari / Android Chrome interactiveWidget="resizes-content":
    // both the layout viewport (position: fixed; bottom: 0) and visualViewport shrink 844 -> 440.
    await page.setViewportSize({ width: 390, height: 440 });

    await expect
      .poll(async () =>
        sheet.evaluate((node) => ({
          kb: node.style.getPropertyValue("--kb"),
          maxH: node.style.getPropertyValue("--sheet-max-h"),
          occlusion: getComputedStyle(node, "::after").height,
          matchesSheetSurface:
            getComputedStyle(node, "::after").backgroundColor ===
            getComputedStyle(node).backgroundColor,
          translate: node.style.translate,
        })),
      )
      .toEqual({
        kb: "0px",
        maxH: "440px",
        occlusion: "404px",
        matchesSheetSurface: true,
        translate: expect.stringMatching(/^0px(\s+0px)?$/),
      });

    // SheetContent uses full available height (not double-shrunk to <200px) and stays grounded at bottom.
    const sheetBox = await sheet.boundingBox();
    expect(sheetBox).not.toBeNull();
    expect(sheetBox!.height).toBeGreaterThanOrEqual(300);
    expect(sheetBox!.y + sheetBox!.height).toBeLessThanOrEqual(441);
    expect(sheetBox!.y + sheetBox!.height).toBeGreaterThanOrEqual(430);

    // Focus Notes and confirm it stays inside the scrollable sheet body and Log expense is reachable.
    const notes = page.getByLabel("Notes");
    await notes.scrollIntoViewIfNeeded();
    await notes.click();
    await expect(notes).toBeFocused();

    const logExpense = page.getByRole("button", { name: "Log expense" });
    await logExpense.scrollIntoViewIfNeeded();
    await expect(logExpense).toBeVisible();
    const [bodyBox, submitBox] = await Promise.all([
      sheetBody.boundingBox(),
      logExpense.boundingBox(),
    ]);
    expect(bodyBox).not.toBeNull();
    expect(submitBox).not.toBeNull();
    expect(submitBox!.y + submitBox!.height).toBeLessThanOrEqual(
      bodyBox!.y + bodyBox!.height + 2,
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => sheet.evaluate((node) => getComputedStyle(node, "::after").height))
      .toBe("0px");
  });

  test("E2E-7: standalone iOS matches the exposed canvas to the sheet and releases focus on keyboard dismissal", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => {
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = (query) =>
        matchMedia(query === "(display-mode: standalone)" ? "(min-width: 0px)" : query);
      Object.defineProperty(navigator, "platform", { value: "iPhone" });
    });
    await openReady(page, "/", "Dashboard");
    await openQuickAdd(page);

    const sheet = page.locator('[data-slot="sheet-content"][data-side="bottom"]');
    const amount = page.getByLabel("Amount");
    const html = page.locator("html");
    const body = page.locator("body");
    const canvasColor = await body.evaluate(
      (node) => getComputedStyle(node).backgroundColor,
    );
    expect(canvasColor).not.toBe("rgba(0, 0, 0, 0)");

    await expect(html).toHaveCSS("background-color", canvasColor);
    await expect(body).toHaveCSS("background-color", canvasColor);
    await expect(sheet).toHaveCSS("background-color", canvasColor);

    await amount.focus();
    await page.setViewportSize({ width: 390, height: 440 });
    await expect(html).toHaveCSS("background-color", canvasColor);
    await expect(body).toHaveCSS("background-color", canvasColor);
    await expect(sheet).toHaveCSS("background-color", canvasColor);
    await expect(amount).toBeFocused();

    // Resize without blurring first, as when iOS dismisses the keyboard
    // while the browser still has an active text input.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(html).toHaveCSS("background-color", canvasColor);
    await expect(body).toHaveCSS("background-color", canvasColor);
    await expect(sheet).toHaveCSS("background-color", canvasColor);
    await expect(amount).not.toBeFocused();
    await expect(sheet).toBeVisible();
  });
});
