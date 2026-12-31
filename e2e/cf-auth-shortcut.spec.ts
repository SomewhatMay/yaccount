import { expect, test, type Page } from "@playwright/test";

const MOCK_WORKER_URL = "https://yaccount-auth.e2e.workers.dev";

async function openReady(page: Page, path: string, marker: string | RegExp) {
  await page.goto(path);
  await expect(
    page.getByText(marker, { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
}

test.describe("Cloudflare Auth & iOS Shortcut Bridge", () => {
  test("Settings opt-in Worker URL: rejects invalid http://example.com, saves valid URL, and disconnects cleanly", async ({
    page,
  }) => {
    await openReady(page, "/settings", "Settings");

    const panel = page.getByTestId("shortcut-panel");
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("heading", {
        name: "Self-Hosted Auth & Shortcut Worker (Optional)",
      }),
    ).toBeVisible();

    const urlInput = panel.getByLabel("Worker URL");
    await expect(urlInput).toHaveValue("");
    await expect(panel.getByRole("button", { name: "Disconnect" })).toBeHidden();

    // Reject insecure non-localhost http:// URL
    await urlInput.fill("http://example.com");
    await panel.getByRole("button", { name: "Save" }).click();
    await expect(panel.getByTestId("worker-url-error")).toBeVisible();
    expect(
      await page.evaluate(() => window.localStorage.getItem("yaccount.auth_worker_url")),
    ).toBeNull();

    // Accept local dev/E2E http://127.0.0.1 URL (strips trailing slash)
    await urlInput.fill("http://127.0.0.1:8787/");
    await panel.getByRole("button", { name: "Save" }).click();
    await expect(panel.getByTestId("worker-url-error")).toBeHidden();
    await expect(urlInput).toHaveValue("http://127.0.0.1:8787");
    await expect(panel.getByRole("button", { name: "Disconnect" })).toBeVisible();
    await expect(panel.getByText("Sign in with your Worker")).toBeVisible();
    expect(
      await page.evaluate(() => window.localStorage.getItem("yaccount.auth_worker_url")),
    ).toBe("http://127.0.0.1:8787");

    // Seed device token + shortcut meta hash to verify Disconnect clears all three
    await page.evaluate(() => {
      window.localStorage.setItem("yaccount.device_token", "stale-device-token");
      window.localStorage.setItem("yaccount.shortcut_meta_hash", "stale-hash");
    });

    // Reloading preserves the stored Worker URL cleanly
    await openReady(page, "/settings", "Settings");
    await expect(panel.getByLabel("Worker URL")).toHaveValue("http://127.0.0.1:8787");
    await expect(panel.getByRole("button", { name: "Disconnect" })).toBeVisible();

    // Disconnect clears URL, device token, and shortcut meta hash
    await panel.getByRole("button", { name: "Disconnect" }).click();
    await expect(panel.getByRole("button", { name: "Disconnect" })).toBeHidden();
    await expect(panel.getByLabel("Worker URL")).toHaveValue("");
    const cleared = await page.evaluate(() => ({
      workerUrl: window.localStorage.getItem("yaccount.auth_worker_url"),
      deviceToken: window.localStorage.getItem("yaccount.device_token"),
      metaHash: window.localStorage.getItem("yaccount.shortcut_meta_hash"),
    }));
    expect(cleared).toEqual({
      workerUrl: null,
      deviceToken: null,
      metaHash: null,
    });
  });

  test("Settings ShortcutPanel: 1-tap Generate, Copy, Regenerate, and Revoke via ConfirmDestructive", async ({
    page,
  }) => {
    let active = false;
    let createdAt: string | null = null;
    let rotateCount = 0;

    await page.addInitScript((workerUrl) => {
      (
        window as unknown as { __YACCOUNT_AUTH_WORKER_URL__: string }
      ).__YACCOUNT_AUTH_WORKER_URL__ = workerUrl;
      window.localStorage.setItem("yaccount.device_token", "e2e-pwa-device-token");
      window.localStorage.setItem("yaccount.auth", JSON.stringify({ granted: true }));
      // Stub clipboard so Copy button works cleanly in headless Chromium
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            (window as unknown as { __copiedText?: string }).__copiedText = text;
          },
        },
        configurable: true,
      });
    }, MOCK_WORKER_URL);

    await page.route(`${MOCK_WORKER_URL}/**`, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();
      const auth = req.headers()["authorization"];

      if (auth !== "Bearer e2e-pwa-device-token") {
        await route.fulfill({ status: 404, body: "" });
        return;
      }

      if (method === "GET" && url.pathname === "/shortcut/token/status") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ active, createdAt }),
        });
        return;
      }

      if (method === "POST" && url.pathname === "/shortcut/token/rotate") {
        rotateCount++;
        active = true;
        createdAt = "2026-07-15T12:00:00.000Z";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            token: `shortcut-token-v${rotateCount}-abcdef0123456789`,
            createdAt,
          }),
        });
        return;
      }

      if (method === "DELETE" && url.pathname === "/shortcut/token") {
        active = false;
        createdAt = null;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true }),
        });
        return;
      }

      if (method === "POST" && url.pathname === "/auth/token") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access_token: "ya29.mock", expires_in: 3600 }),
        });
        return;
      }

      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });

    await openReady(page, "/settings", "Settings");

    const panel = page.getByTestId("shortcut-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("shortcut-status-badge")).toHaveText("Not active");

    // 1-tap Generate
    await panel.getByRole("button", { name: "Generate token" }).click();
    await expect(panel.getByTestId("shortcut-status-badge")).toHaveText("Active");
    const revealed = panel.getByTestId("shortcut-revealed-token");
    await expect(revealed).toContainText("shortcut-token-v1-abcdef0123456789");

    // Copy token
    await revealed.getByRole("button", { name: "Copy token" }).click();
    const copied = await page.evaluate(
      () => (window as unknown as { __copiedText?: string }).__copiedText,
    );
    expect(copied).toBe("shortcut-token-v1-abcdef0123456789");

    // Regenerate token -> shows v2
    await panel.getByRole("button", { name: "Regenerate token" }).click();
    await expect(revealed).toContainText("shortcut-token-v2-abcdef0123456789");

    // Revoke via ConfirmDestructive
    await panel.getByRole("button", { name: "Revoke token" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox").fill("revoke");
    await dialog.getByRole("button", { name: "Revoke token" }).click();

    await expect(panel.getByTestId("shortcut-status-badge")).toHaveText("Not active");
    await expect(revealed).toBeHidden();
  });

  test("PUT /shortcut/meta sends strictly privacy-safe metadata with zero balances, amounts, or notes", async ({
    page,
  }) => {
    const capturedMetaBodies: string[] = [];

    await page.addInitScript((workerUrl) => {
      (
        window as unknown as { __YACCOUNT_AUTH_WORKER_URL__: string }
      ).__YACCOUNT_AUTH_WORKER_URL__ = workerUrl;
      window.localStorage.setItem("yaccount.device_token", "e2e-meta-token");
      window.localStorage.setItem("yaccount.auth", JSON.stringify({ granted: true }));
      window.localStorage.removeItem("yaccount.shortcut_meta_hash");
    }, MOCK_WORKER_URL);

    await page.route(`${MOCK_WORKER_URL}/**`, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === "POST" && url.pathname === "/auth/token") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access_token: "ya29.mock-drive", expires_in: 3600 }),
        });
        return;
      }
      if (req.method() === "PUT" && url.pathname === "/shortcut/meta") {
        capturedMetaBodies.push(req.postData() ?? "");
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });

    // Mock Google Drive API so runSync succeeds cleanly in isolation
    await page.route("https://www.googleapis.com/**", async (route) => {
      const req = route.request();
      const url = req.url();
      const method = req.method();
      if (method === "GET" && url.includes("drive/v3/files")) {
        if (url.includes("mimeType")) {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ files: [{ id: "folder-e2e", name: "yaccount" }] }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ files: [] }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: "file-e2e" }),
      });
    });

    // Create a category and an expense with a sensitive note and amount
    await openReady(page, "/categories", "Categories");
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByLabel("Name").fill("Coffee");
    await page.getByRole("radio", { name: "Expense" }).click();
    await page.getByRole("button", { name: "Create category" }).click();
    await expect(page.getByText("Coffee", { exact: true })).toBeVisible();

    // Open Quick Add and log an expense with a secret note
    const fab = page.getByRole("button", { name: "Log a transaction" });
    await fab.focus();
    await fab.press("Enter");
    await expect(page.getByRole("heading", { name: "Add an entry" })).toBeVisible();
    await page.getByLabel("Amount").fill("14.75");
    await page.getByLabel("Vendor").fill("Blue Bottle");
    await page.getByLabel("Notes").fill("SUPER_SECRET_NOTE_999");
    await page.getByRole("button", { name: "Log expense" }).click();

    // Wait for debounced sync + PUT /shortcut/meta carrying the Coffee category and vendor recall
    const findCoffeeMetaBody = () =>
      capturedMetaBodies.find((raw) => {
        try {
          const body = JSON.parse(raw) as {
            categories?: Array<{ name?: unknown }>;
            vendorRecall?: Record<string, unknown>;
          };
          return (
            Array.isArray(body.categories) &&
            body.categories.some((c) => c.name === "Coffee") &&
            Boolean(body.vendorRecall && "blue bottle" in body.vendorRecall)
          );
        } catch {
          return false;
        }
      });

    await expect.poll(findCoffeeMetaBody, { timeout: 10_000 }).toBeDefined();

    const coffeeRaw = findCoffeeMetaBody()!;
    expect(coffeeRaw).not.toContain("SUPER_SECRET_NOTE_999");
    expect(coffeeRaw).not.toContain("1475");
    expect(coffeeRaw).not.toContain("14.75");
    expect(coffeeRaw).not.toContain("balance");

    const parsed = JSON.parse(coffeeRaw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual([
      "categories",
      "containers",
      "vendorRecall",
    ]);
    const categories = parsed.categories as Array<Record<string, unknown>>;
    expect(categories.some((c) => c.name === "Coffee")).toBe(true);
    for (const c of categories) {
      expect(Object.keys(c).sort()).toEqual(["id", "name"]);
    }
    const containers = parsed.containers as Array<Record<string, unknown>>;
    for (const c of containers) {
      expect(Object.keys(c).sort()).toEqual(["id", "name"]);
    }
    const vendorRecall = parsed.vendorRecall as Record<string, Record<string, unknown>>;
    expect(Object.keys(vendorRecall["blue bottle"]!).sort()).toEqual([
      "categoryId",
      "containerId",
    ]);
  });

  test("InboxView displays Uncategorized for null-category Shortcut op and opens EditTransactionSheet on Approve", async ({
    page,
  }) => {
    await openReady(page, "/settings", "Settings");

    // Import a portable Yaccount export containing 1 expense category + 1 uncategorized pending Shortcut expense
    const exportOps = [
      {
        id: "op-cat-coffee",
        ts: "2026-07-15T10:00:00.000Z",
        type: "category.create",
        payload: {
          row: {
            id: "cat-coffee",
            name: "Coffee",
            type: "expense",
            icon: null,
            color: null,
            is_archived: false,
            excluded_from_stats: false,
          },
        },
      },
      {
        id: "op-shortcut-uncat",
        ts: "2026-07-15T11:00:00.000Z",
        type: "transaction.create",
        payload: {
          row: {
            id: "tx-shortcut-1",
            date: "2026-07-15",
            amount: -725,
            vendor_source: "Corner Roasters",
            category_id: null,
            container_id: "general",
            to_container_id: null,
            is_template: false,
            template_name: null,
            inbox_status: "pending",
            recurring_rule_id: null,
            recurring_occurrence_date: null,
            notes: null,
            reverses_id: null,
            entered_at: "2026-07-15T11:00:00.000Z",
            distribution_preset_id: null,
            distribution_parent_id: null,
            yearMonth: "2026-07",
          },
        },
      },
    ];
    const exportPayload = {
      format: "yaccount.export",
      version: 1,
      exportedAt: "2026-07-15T12:00:00.000Z",
      appDbVersion: 1,
      deviceId: null,
      opCount: exportOps.length,
      ops: exportOps,
    };

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: "shortcut-inbox.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(exportPayload)),
    });

    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox").fill("replace");
    await dialog.getByRole("button", { name: "Replace everything", exact: true }).click();
    await expect(dialog).toBeHidden();

    // Navigate to Inbox and verify "Uncategorized" label (not "Transfer")
    await openReady(page, "/inbox", "Inbox");
    await expect(page.getByText("Corner Roasters", { exact: true })).toBeVisible();
    await expect(page.getByText(/Uncategorized/)).toBeVisible();
    await expect(page.getByText(/Transfer/)).toBeHidden();

    // Tapping Approve on uncategorized non-transfer opens EditTransactionSheet
    await page.getByRole("button", { name: "Approve Corner Roasters" }).click();
    await expect(page.getByRole("heading", { name: "Edit transaction" })).toBeVisible();

    // Save assigns the category (Coffee) and approves the transaction
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("heading", { name: "Edit transaction" })).toBeHidden();
    await expect(page.getByText("Nothing to review")).toBeVisible();
  });
});
