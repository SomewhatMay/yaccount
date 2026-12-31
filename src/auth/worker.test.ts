import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEVICE_TOKEN_KEY,
  WORKER_URL_STORAGE_KEY,
  captureDeviceTokenFromHash,
  clearStoredWorkerUrl,
  createWorkerAuthProvider,
  getStoredWorkerUrl,
  getWorkerUrl,
  setStoredWorkerUrl,
  validateWorkerUrl,
} from "./worker";
import { getAuthProvider, resetAuthProvider } from "./web";

function createFakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("auth/worker", () => {
  it("captures #device_token from URL hash, persists to localStorage, and strips fragment via replaceState", () => {
    const storage = createFakeStorage();
    const replaceState = vi.fn();
    const loc = {
      origin: "https://somewhatmay.github.io",
      pathname: "/yaccount/",
      search: "",
      hash: "#device_token=abc123token",
      assign: vi.fn(),
    };

    const captured = captureDeviceTokenFromHash({
      storage,
      location: loc,
      history: { replaceState },
    });

    expect(captured).toBe("abc123token");
    expect(storage.getItem(DEVICE_TOKEN_KEY)).toBe("abc123token");
    expect(replaceState).toHaveBeenCalledWith(null, "", "/yaccount/");
  });

  it("renews access token silently via POST /auth/token and caches it in TokenManager", async () => {
    const storage = createFakeStorage();
    storage.setItem(DEVICE_TOKEN_KEY, "my-pwa-token");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ access_token: "ya29.worker-token", expires_in: 3600 }),
          { status: 200 },
        ),
      );
    const now = 1_700_000_000_000;
    const provider = createWorkerAuthProvider("https://worker.example.dev", {
      storage,
      fetch: fetchMock,
      now: () => now,
      location: {
        origin: "https://somewhatmay.github.io",
        pathname: "/yaccount/",
        search: "",
        hash: "",
        assign: vi.fn(),
      },
      history: { replaceState: vi.fn() },
    });

    expect(await provider.restoreSession()).toBe(true);
    expect(provider.isConnected()).toBe(true);

    const token1 = await provider.getAccessTokenSilent();
    const token2 = await provider.getAccessTokenSilent();
    expect(token1).toBe("ya29.worker-token");
    expect(token2).toBe("ya29.worker-token");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://worker.example.dev/auth/token",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer my-pwa-token",
        }),
      }),
    );
  });

  it("clears device token and calls POST /auth/logout on signOut", async () => {
    const storage = createFakeStorage();
    storage.setItem(DEVICE_TOKEN_KEY, "logout-token");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const provider = createWorkerAuthProvider("https://worker.example.dev", {
      storage,
      fetch: fetchMock,
      location: {
        origin: "https://somewhatmay.github.io",
        pathname: "/yaccount/",
        search: "",
        hash: "",
        assign: vi.fn(),
      },
      history: { replaceState: vi.fn() },
    });

    await provider.restoreSession();
    expect(provider.isConnected()).toBe(true);

    provider.signOut();

    expect(provider.isConnected()).toBe(false);
    expect(storage.getItem(DEVICE_TOKEN_KEY)).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://worker.example.dev/auth/logout",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer logout-token",
        }),
      }),
    );
  });

  it("redirects to GET /auth/login when signing in interactively without a stored device token", async () => {
    const storage = createFakeStorage();
    const assign = vi.fn();
    const provider = createWorkerAuthProvider("https://worker.example.dev", {
      storage,
      fetch: vi.fn(),
      location: {
        origin: "https://somewhatmay.github.io",
        pathname: "/yaccount/",
        search: "",
        hash: "",
        assign,
      },
      history: { replaceState: vi.fn() },
    });

    await expect(provider.signIn()).rejects.toThrow(/redirect/i);
    expect(assign).toHaveBeenCalledWith(
      "https://worker.example.dev/auth/login?origin=https%3A%2F%2Fsomewhatmay.github.io&return_path=%2Fyaccount%2F",
    );
  });

  describe("validateWorkerUrl", () => {
    it("accepts https origins, trims whitespace, strips trailing slashes, and preserves non-root paths", () => {
      expect(validateWorkerUrl("https://yaccount-bridge.my-sub.workers.dev")).toBe(
        "https://yaccount-bridge.my-sub.workers.dev",
      );
      expect(validateWorkerUrl("  https://worker.example.dev///  ")).toBe(
        "https://worker.example.dev",
      );
      expect(validateWorkerUrl("https://example.com/yaccount-worker/")).toBe(
        "https://example.com/yaccount-worker",
      );
    });

    it("allows http://localhost and http://127.0.0.1 (with or without port) for local dev/E2E", () => {
      expect(validateWorkerUrl("http://localhost")).toBe("http://localhost");
      expect(validateWorkerUrl("http://localhost:8787/")).toBe("http://localhost:8787");
      expect(validateWorkerUrl("http://127.0.0.1")).toBe("http://127.0.0.1");
      expect(validateWorkerUrl("http://127.0.0.1:8787/bridge/")).toBe(
        "http://127.0.0.1:8787/bridge",
      );
    });

    it("rejects non-localhost http, credentials, query strings, hashes, and invalid schemes", () => {
      expect(validateWorkerUrl("")).toBeNull();
      expect(validateWorkerUrl("   ")).toBeNull();
      expect(validateWorkerUrl("not-a-url")).toBeNull();
      expect(validateWorkerUrl("http://example.com")).toBeNull();
      expect(validateWorkerUrl("http://127.0.0.2:8787")).toBeNull();
      expect(validateWorkerUrl("http://localhost.evil.com")).toBeNull();
      expect(validateWorkerUrl("https://user:pass@worker.example.dev")).toBeNull();
      expect(validateWorkerUrl("https://user@worker.example.dev")).toBeNull();
      expect(validateWorkerUrl("https://worker.example.dev?foo=bar")).toBeNull();
      expect(validateWorkerUrl("https://worker.example.dev?")).toBeNull();
      expect(validateWorkerUrl("https://worker.example.dev#frag")).toBeNull();
      expect(validateWorkerUrl("https://worker.example.dev#")).toBeNull();
      expect(validateWorkerUrl("javascript:alert(1)")).toBeNull();
      expect(validateWorkerUrl("ftp://worker.example.dev")).toBeNull();
    });
  });

  describe("stored Worker URL & precedence", () => {
    const origEnv = process.env.NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL;
    const origClientId = process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    const origGlobal = (globalThis as { __YACCOUNT_AUTH_WORKER_URL__?: unknown })
      .__YACCOUNT_AUTH_WORKER_URL__;

    afterEach(() => {
      if (origEnv === undefined) {
        delete process.env.NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL;
      } else {
        process.env.NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL = origEnv;
      }
      if (origClientId === undefined) {
        delete process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID;
      } else {
        process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID = origClientId;
      }
      if (origGlobal === undefined) {
        delete (globalThis as { __YACCOUNT_AUTH_WORKER_URL__?: unknown })
          .__YACCOUNT_AUTH_WORKER_URL__;
      } else {
        (
          globalThis as { __YACCOUNT_AUTH_WORKER_URL__?: unknown }
        ).__YACCOUNT_AUTH_WORKER_URL__ = origGlobal;
      }
      resetAuthProvider();
    });

    it("stores, reads, validates, and clears WORKER_URL_STORAGE_KEY", () => {
      expect(WORKER_URL_STORAGE_KEY).toBe("yaccount.auth_worker_url");
      const storage = createFakeStorage();

      expect(getStoredWorkerUrl(storage)).toBeNull();
      expect(setStoredWorkerUrl("https://my-worker.example.dev/", storage)).toBe(
        "https://my-worker.example.dev",
      );
      expect(storage.getItem(WORKER_URL_STORAGE_KEY)).toBe(
        "https://my-worker.example.dev",
      );
      expect(getStoredWorkerUrl(storage)).toBe("https://my-worker.example.dev");

      expect(() => setStoredWorkerUrl("http://example.com", storage)).toThrow();

      // Corrupted value in storage is ignored
      storage.setItem(WORKER_URL_STORAGE_KEY, "http://evil.example.com");
      expect(getStoredWorkerUrl(storage)).toBeNull();

      clearStoredWorkerUrl(storage);
      expect(storage.getItem(WORKER_URL_STORAGE_KEY)).toBeNull();
    });

    it("resolves getWorkerUrl in order: stored > globalThis hook > env var", () => {
      const storage = createFakeStorage();
      delete process.env.NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL;
      delete (globalThis as { __YACCOUNT_AUTH_WORKER_URL__?: unknown })
        .__YACCOUNT_AUTH_WORKER_URL__;

      expect(getWorkerUrl(storage)).toBe("");

      process.env.NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL = "https://env.example.dev/";
      expect(getWorkerUrl(storage)).toBe("https://env.example.dev");

      (
        globalThis as { __YACCOUNT_AUTH_WORKER_URL__?: unknown }
      ).__YACCOUNT_AUTH_WORKER_URL__ = "https://global.example.dev/";
      expect(getWorkerUrl(storage)).toBe("https://global.example.dev");

      setStoredWorkerUrl("https://stored.example.dev/", storage);
      expect(getWorkerUrl(storage)).toBe("https://stored.example.dev");

      clearStoredWorkerUrl(storage);
      expect(getWorkerUrl(storage)).toBe("https://global.example.dev");
    });

    it("resetAuthProvider resets the provider singleton so switching between GIS and Worker takes effect immediately", () => {
      delete process.env.NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL;
      delete (globalThis as { __YACCOUNT_AUTH_WORKER_URL__?: unknown })
        .__YACCOUNT_AUTH_WORKER_URL__;
      process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID = "test-gis-client-id";

      resetAuthProvider();
      const gisProvider = getAuthProvider();
      expect(getAuthProvider()).toBe(gisProvider);

      (
        globalThis as { __YACCOUNT_AUTH_WORKER_URL__?: unknown }
      ).__YACCOUNT_AUTH_WORKER_URL__ = "https://switched-worker.example.dev";

      // Still cached until resetAuthProvider() is called
      expect(getAuthProvider()).toBe(gisProvider);

      resetAuthProvider();
      const workerProvider = getAuthProvider();
      expect(workerProvider).not.toBe(gisProvider);

      // Switching back to GIS after clearing Worker URL
      delete (globalThis as { __YACCOUNT_AUTH_WORKER_URL__?: unknown })
        .__YACCOUNT_AUTH_WORKER_URL__;
      resetAuthProvider();
      const restoredGisProvider = getAuthProvider();
      expect(restoredGisProvider).not.toBe(workerProvider);
    });
  });
});
