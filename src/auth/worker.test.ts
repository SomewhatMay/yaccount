import { describe, expect, it, vi } from "vitest";
import {
  DEVICE_TOKEN_KEY,
  captureDeviceTokenFromHash,
  createWorkerAuthProvider,
} from "./worker";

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
});
