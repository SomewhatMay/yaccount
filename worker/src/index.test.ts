import { describe, expect, it } from "vitest";
import { handleRequest } from "./index";
import type { Env, KVNamespace } from "./env";
import { encryptAesGcm, sha256Hex } from "./crypto";

function createMemoryKV(): KVNamespace & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}

function makeBase64Key(byte = 9): string {
  const b = new Uint8Array(32);
  b.fill(byte);
  return btoa(String.fromCharCode(...b));
}

function makeEnv(
  overrides: Partial<Omit<Env, "AUTH_KV">> = {},
): Env & { AUTH_KV: ReturnType<typeof createMemoryKV> } {
  const AUTH_KV = createMemoryKV();
  return {
    AUTH_KV,
    GOOGLE_CLIENT_ID: "google-client-id",
    GOOGLE_CLIENT_SECRET: "google-client-secret",
    ENCRYPTION_KEY: makeBase64Key(),
    ALLOWED_ORIGINS: "https://somewhatmay.github.io,http://localhost:3000",
    ...overrides,
  };
}

describe("worker/index HTTP routes & security", () => {
  it("returns silent 404 with empty body on unknown routes and missing/invalid auth", async () => {
    const env = makeEnv();

    const unknown = await handleRequest(new Request("https://worker.test/nope"), env);
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toBe("");

    const noAuth = await handleRequest(
      new Request("https://worker.test/auth/token", { method: "POST" }),
      env,
    );
    expect(noAuth.status).toBe(404);
    expect(await noAuth.text()).toBe("");

    const badAuth = await handleRequest(
      new Request("https://worker.test/shortcut/suggest?vendor=Coffee", {
        headers: { Authorization: "Bearer wrong-token" },
      }),
      env,
    );
    expect(badAuth.status).toBe(404);
    expect(await badAuth.text()).toBe("");
  });

  it("enforces strict token isolation: shortcut_token rejected on /auth/* and pwa_token rejected on /shortcut/expense", async () => {
    const env = makeEnv();
    const pwaToken = "pwa-secret-token";
    const shortcutToken = "shortcut-secret-token";

    await env.AUTH_KV.put(
      `device:${await sha256Hex(pwaToken)}`,
      JSON.stringify({ createdAt: "2026-07-15T00:00:00Z" }),
    );
    await env.AUTH_KV.put(
      "shortcut:active",
      JSON.stringify({
        hash: await sha256Hex(shortcutToken),
        createdAt: "2026-07-15T00:00:00Z",
      }),
    );

    const shortcutOnAuth = await handleRequest(
      new Request("https://worker.test/auth/token", {
        method: "POST",
        headers: { Authorization: `Bearer ${shortcutToken}` },
      }),
      env,
    );
    expect(shortcutOnAuth.status).toBe(404);
    expect(await shortcutOnAuth.text()).toBe("");

    const pwaOnExpense = await handleRequest(
      new Request("https://worker.test/shortcut/expense", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${pwaToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ amount: 5, vendor: "Coffee" }),
      }),
      env,
    );
    expect(pwaOnExpense.status).toBe(404);
    expect(await pwaOnExpense.text()).toBe("");
  });

  it("completes OAuth login -> callback -> /auth/token -> /auth/logout lifecycle", async () => {
    const env = makeEnv();
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({
            access_token: "ya29.fresh-access",
            expires_in: 3600,
            refresh_token: "1//0g-refresh-from-google",
          }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    };

    // 1. Login redirects to Google with CSRF state
    const loginRes = await handleRequest(
      new Request(
        "https://worker.test/auth/login?origin=https%3A%2F%2Fsomewhatmay.github.io&return_path=%2Fyaccount%2F",
      ),
      env,
      { fetch: mockFetch },
    );
    expect(loginRes.status).toBe(302);
    const googleUrl = new URL(loginRes.headers.get("Location")!);
    expect(googleUrl.origin).toBe("https://accounts.google.com");
    expect(googleUrl.searchParams.get("access_type")).toBe("offline");
    expect(googleUrl.searchParams.get("prompt")).toBe("consent");
    expect(googleUrl.searchParams.get("scope")).toBe(
      "https://www.googleapis.com/auth/drive.appdata",
    );
    const state = googleUrl.searchParams.get("state")!;
    expect(state).toBeTruthy();

    // 2. Callback exchanges code, encrypts refresh token, redirects with #device_token=...
    const cbRes = await handleRequest(
      new Request(`https://worker.test/auth/callback?code=auth-code&state=${state}`),
      env,
      { fetch: mockFetch },
    );
    expect(cbRes.status).toBe(302);
    const redirectLocation = cbRes.headers.get("Location")!;
    expect(redirectLocation).toMatch(
      /^https:\/\/somewhatmay\.github\.io\/yaccount\/#device_token=[0-9a-f]{64}$/,
    );
    const pwaToken = redirectLocation.split("#device_token=")[1]!;

    // Refresh token in KV must be encrypted (not plaintext)
    const storedRefresh = env.AUTH_KV.store.get("google:refresh_token")!;
    expect(storedRefresh).toBeTruthy();
    expect(storedRefresh).not.toContain("1//0g-refresh-from-google");

    // 3. POST /auth/token returns fresh access_token
    const tokenRes = await handleRequest(
      new Request("https://worker.test/auth/token", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${pwaToken}`,
          Origin: "https://somewhatmay.github.io",
        },
      }),
      env,
      { fetch: mockFetch },
    );
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://somewhatmay.github.io",
    );
    expect(await tokenRes.json()).toEqual({
      access_token: "ya29.fresh-access",
      expires_in: 3600,
    });

    // 4. POST /auth/logout revokes device token
    const logoutRes = await handleRequest(
      new Request("https://worker.test/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${pwaToken}` },
      }),
      env,
      { fetch: mockFetch },
    );
    expect(logoutRes.status).toBe(200);

    const afterLogout = await handleRequest(
      new Request("https://worker.test/auth/token", {
        method: "POST",
        headers: { Authorization: `Bearer ${pwaToken}` },
      }),
      env,
      { fetch: mockFetch },
    );
    expect(afterLogout.status).toBe(404);
  });

  it("rotates and revokes shortcut tokens, immediately invalidating prior tokens", async () => {
    const env = makeEnv();
    const pwaToken = "pwa-token-1";
    await env.AUTH_KV.put(
      `device:${await sha256Hex(pwaToken)}`,
      JSON.stringify({ createdAt: "2026-07-15T00:00:00Z" }),
    );

    // Status initially inactive
    const s0 = await handleRequest(
      new Request("https://worker.test/shortcut/token/status", {
        headers: { Authorization: `Bearer ${pwaToken}` },
      }),
      env,
    );
    expect(await s0.json()).toEqual({ active: false, createdAt: null });

    // Rotate 1
    const r1 = await handleRequest(
      new Request("https://worker.test/shortcut/token/rotate", {
        method: "POST",
        headers: { Authorization: `Bearer ${pwaToken}` },
      }),
      env,
    );
    const { token: token1 } = (await r1.json()) as { token: string; createdAt: string };
    expect(token1).toMatch(/^[0-9a-f]{64}$/);

    // Token 1 works on /shortcut/suggest
    const ok1 = await handleRequest(
      new Request("https://worker.test/shortcut/suggest?vendor=Cafe", {
        headers: { Authorization: `Bearer ${token1}` },
      }),
      env,
    );
    expect(ok1.status).toBe(200);

    // Rotate 2 -> invalidates token 1 immediately
    const r2 = await handleRequest(
      new Request("https://worker.test/shortcut/token/rotate", {
        method: "POST",
        headers: { Authorization: `Bearer ${pwaToken}` },
      }),
      env,
    );
    const { token: token2 } = (await r2.json()) as { token: string };
    expect(token2).not.toBe(token1);

    const stale = await handleRequest(
      new Request("https://worker.test/shortcut/suggest?vendor=Cafe", {
        headers: { Authorization: `Bearer ${token1}` },
      }),
      env,
    );
    expect(stale.status).toBe(404);

    // Delete revokes token 2
    const del = await handleRequest(
      new Request("https://worker.test/shortcut/token", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${pwaToken}` },
      }),
      env,
    );
    expect(del.status).toBe(200);

    const revoked = await handleRequest(
      new Request("https://worker.test/shortcut/suggest?vendor=Cafe", {
        headers: { Authorization: `Bearer ${token2}` },
      }),
      env,
    );
    expect(revoked.status).toBe(404);
  });

  it("enforces PUT /shortcut/meta privacy allowlist & 16 KB cap, and serves GET /shortcut/suggest & POST /shortcut/expense", async () => {
    const env = makeEnv();
    const pwaToken = "pwa-token-2";
    const shortcutToken = "shortcut-token-2";
    await env.AUTH_KV.put(
      `device:${await sha256Hex(pwaToken)}`,
      JSON.stringify({ createdAt: "2026-07-15T00:00:00Z" }),
    );
    await env.AUTH_KV.put(
      "shortcut:active",
      JSON.stringify({
        hash: await sha256Hex(shortcutToken),
        createdAt: "2026-07-15T00:00:00Z",
      }),
    );
    await env.AUTH_KV.put(
      "google:refresh_token",
      await encryptAesGcm("1//0g-saved-refresh", env.ENCRYPTION_KEY),
    );

    // Reject extra field (balance)
    const badMeta = await handleRequest(
      new Request("https://worker.test/shortcut/meta", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${pwaToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          categories: [{ id: "cat-1", name: "Coffee" }],
          containers: [{ id: "general", name: "General", balance: 9999 }],
          vendorRecall: {},
        }),
      }),
      env,
    );
    expect(badMeta.status).toBe(400);

    // Reject > 16 KB payload
    const oversized = await handleRequest(
      new Request("https://worker.test/shortcut/meta", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${pwaToken}`,
          "Content-Type": "application/json",
        },
        body: "x".repeat(17 * 1024),
      }),
      env,
    );
    expect(oversized.status).toBe(413);

    // Accept valid meta
    const goodMeta = await handleRequest(
      new Request("https://worker.test/shortcut/meta", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${pwaToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          categories: [
            { id: "cat-food", name: "Food" },
            { id: "cat-coffee", name: "Coffee" },
          ],
          containers: [
            { id: "general", name: "General" },
            { id: "visa", name: "Visa" },
          ],
          vendorRecall: {
            "blue bottle": { categoryId: "cat-coffee", containerId: "visa" },
          },
        }),
      }),
      env,
    );
    expect(goodMeta.status).toBe(200);

    // Suggest pins Coffee & Visa at index 0
    const suggest = await handleRequest(
      new Request("https://worker.test/shortcut/suggest?vendor=Blue%20Bottle", {
        headers: { Authorization: `Bearer ${shortcutToken}` },
      }),
      env,
    );
    expect(suggest.status).toBe(200);
    const suggestJson = (await suggest.json()) as {
      categories: { id: string }[];
      containers: { id: string }[];
      suggestedCategoryId: string | null;
      suggestedContainerId: string | null;
    };
    expect(suggestJson.categories[0]?.id).toBe("cat-coffee");
    expect(suggestJson.containers[0]?.id).toBe("visa");
    expect(suggestJson.suggestedCategoryId).toBe("cat-coffee");
    expect(suggestJson.suggestedContainerId).toBe("visa");

    // Expense appends to Drive and never exposes Google access token
    let writtenDriveBody = "";
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({
            access_token: "ya29.secret-internal-token",
            expires_in: 3600,
          }),
          { status: 200 },
        );
      }
      if (method === "GET" && url.includes("mimeType")) {
        return new Response(
          JSON.stringify({ files: [{ id: "folder-1", name: "yaccount" }] }),
          { status: 200 },
        );
      }
      if (
        method === "GET" &&
        url.startsWith("https://www.googleapis.com/drive/v3/files?")
      ) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (method === "POST" && url.includes("uploadType=multipart")) {
        writtenDriveBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ id: "file-shortcut" }), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    };

    const expenseRes = await handleRequest(
      new Request("https://worker.test/shortcut/expense", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${shortcutToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: 12.5,
          vendor: "Blue Bottle",
          category_id: "cat-coffee",
          container_id: "visa",
        }),
      }),
      env,
      { fetch: mockFetch, now: () => new Date("2026-07-15T16:00:00.000Z") },
    );
    expect(expenseRes.status).toBe(200);
    const expenseText = await expenseRes.text();
    expect(expenseText).not.toContain("ya29.secret-internal-token");
    const expenseJson = JSON.parse(expenseText) as {
      ok: boolean;
      id: string;
      message: string;
    };
    expect(expenseJson.ok).toBe(true);
    expect(expenseJson.id).toBeTruthy();
    expect(expenseJson.message).toContain("-$12.50");
    expect(expenseJson.message).toContain("Blue Bottle");
    expect(writtenDriveBody).toContain("ledger_shortcut.json");
    expect(writtenDriveBody).toContain('"type":"transaction.create"');
  });

  it("fails closed when ALLOWED_ORIGINS is unset", async () => {
    const env = makeEnv({ ALLOWED_ORIGINS: undefined });

    const loginRes = await handleRequest(
      new Request(
        "https://worker.test/auth/login?origin=https%3A%2F%2Fsomewhatmay.github.io",
      ),
      env,
    );
    expect(loginRes.status).toBe(404);
    expect(await loginRes.text()).toBe("");

    const preflightRes = await handleRequest(
      new Request("https://worker.test/auth/token", {
        method: "OPTIONS",
        headers: { Origin: "https://somewhatmay.github.io" },
      }),
      env,
    );
    expect(preflightRes.status).toBe(403);
    expect(preflightRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("defaults OAuth return_path to '/' unless DEFAULT_RETURN_PATH is configured", async () => {
    const mockFetch: typeof fetch = async (input) => {
      if (String(input) === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({
            access_token: "ya29.fresh",
            expires_in: 3600,
            refresh_token: "1//0g-refresh",
          }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    };

    // Unset DEFAULT_RETURN_PATH -> "/" even for https://somewhatmay.github.io
    const envDefault = makeEnv();
    const loginDefault = await handleRequest(
      new Request(
        "https://worker.test/auth/login?origin=https%3A%2F%2Fsomewhatmay.github.io",
      ),
      envDefault,
      { fetch: mockFetch },
    );
    const stateDefault = new URL(loginDefault.headers.get("Location")!).searchParams.get(
      "state",
    )!;
    const cbDefault = await handleRequest(
      new Request(`https://worker.test/auth/callback?code=c1&state=${stateDefault}`),
      envDefault,
      { fetch: mockFetch },
    );
    expect(cbDefault.status).toBe(302);
    expect(cbDefault.headers.get("Location")).toMatch(
      /^https:\/\/somewhatmay\.github\.io\/#device_token=[0-9a-f]{64}$/,
    );

    // Configured DEFAULT_RETURN_PATH -> uses env.DEFAULT_RETURN_PATH
    const envCustom = makeEnv({ DEFAULT_RETURN_PATH: "/yaccount/" });
    const loginCustom = await handleRequest(
      new Request(
        "https://worker.test/auth/login?origin=https%3A%2F%2Fsomewhatmay.github.io",
      ),
      envCustom,
      { fetch: mockFetch },
    );
    const stateCustom = new URL(loginCustom.headers.get("Location")!).searchParams.get(
      "state",
    )!;
    const cbCustom = await handleRequest(
      new Request(`https://worker.test/auth/callback?code=c2&state=${stateCustom}`),
      envCustom,
      { fetch: mockFetch },
    );
    expect(cbCustom.status).toBe(302);
    expect(cbCustom.headers.get("Location")).toMatch(
      /^https:\/\/somewhatmay\.github\.io\/yaccount\/#device_token=[0-9a-f]{64}$/,
    );
  });
});
