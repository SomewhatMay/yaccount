/**
 * Cloudflare Worker-backed authentication for Yaccount.
 *
 * Implements the existing `RequestToken` / `AuthProvider` seam without modifying
 * `TokenManager`, `drivestore`, or `checkpointer.ts`:
 * - `silent: true` -> `POST ${WORKER_URL}/auth/token` with `Authorization: Bearer <pwa_token>`
 * - `silent: false` -> redirects to `GET ${WORKER_URL}/auth/login?origin=...&return_path=...`
 * - Captures `#device_token=<pwa_token>` on load into `localStorage["yaccount.device_token"]`
 *   and strips the fragment via `history.replaceState`.
 */

import {
  TokenManager,
  type AuthProvider,
  type PersistedAuth,
  type RequestToken,
  type TokenResponse,
  type TokenStore,
} from "./AuthProvider";

export const DEVICE_TOKEN_KEY = "yaccount.device_token";
export const WORKER_URL_STORAGE_KEY = "yaccount.auth_worker_url";
const AUTH_STORE_KEY = "yaccount.auth";

export interface BrowserLocationLike {
  origin: string;
  pathname: string;
  search: string;
  hash: string;
  assign(url: string): void;
}

export interface BrowserHistoryLike {
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

export interface WorkerAuthDeps {
  storage?: Storage;
  fetch?: typeof fetch;
  now?: () => number;
  location?: BrowserLocationLike;
  history?: BrowserHistoryLike;
}

function defaultStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function defaultLocation(): BrowserLocationLike | null {
  return typeof window !== "undefined" ? window.location : null;
}

function defaultHistory(): BrowserHistoryLike | null {
  return typeof window !== "undefined" ? window.history : null;
}

/**
 * Validate and normalize a user-supplied Cloudflare Worker base URL.
 *
 * - Trims whitespace and strips trailing slashes.
 * - Rejects credentials (`username`/`password`), query strings, and hashes.
 * - Allows `https:` origins OR `http://localhost(:port)?` / `http://127.0.0.1(:port)?`
 *   for local development and E2E testing.
 * - Returns the normalized origin (or origin + non-root path without trailing
 *   slash), or `null` when invalid.
 */
export function validateWorkerUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("?") || trimmed.includes("#")) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return null;
  }

  const isHttps = parsed.protocol === "https:" && Boolean(parsed.hostname);
  const isLocalHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");

  if (!isHttps && !isLocalHttp) return null;

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return normalizedPath ? `${parsed.origin}${normalizedPath}` : parsed.origin;
}

export function getStoredWorkerUrl(
  storage: Storage | null = defaultStorage(),
): string | null {
  try {
    const raw = storage?.getItem(WORKER_URL_STORAGE_KEY);
    return raw ? validateWorkerUrl(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredWorkerUrl(
  url: string,
  storage: Storage | null = defaultStorage(),
): string {
  const normalized = validateWorkerUrl(url);
  if (!normalized) {
    throw new Error("auth/worker: invalid Worker URL");
  }
  try {
    storage?.setItem(WORKER_URL_STORAGE_KEY, normalized);
  } catch {
    /* ignore storage failures */
  }
  return normalized;
}

export function clearStoredWorkerUrl(storage: Storage | null = defaultStorage()): void {
  try {
    storage?.removeItem(WORKER_URL_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Returns the configured Worker base URL (without trailing slash), or `""` when
 * unconfigured (preserving the client-only GIS fallback in `web.ts`).
 *
 * Precedence:
 * 1. User-configured opt-in URL in `localStorage["yaccount.auth_worker_url"]`
 * 2. Test hook `globalThis.__YACCOUNT_AUTH_WORKER_URL__`
 * 3. Build-time `NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL` (private forks/self-hosted builds)
 */
export function getWorkerUrl(storage: Storage | null = defaultStorage()): string {
  const fromStorage = getStoredWorkerUrl(storage);
  if (fromStorage) return fromStorage;

  const fromGlobal = (globalThis as { __YACCOUNT_AUTH_WORKER_URL__?: unknown })
    .__YACCOUNT_AUTH_WORKER_URL__;
  if (typeof fromGlobal === "string" && fromGlobal.trim()) {
    return fromGlobal.trim().replace(/\/+$/, "");
  }

  const fromEnv = process.env.NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");

  return "";
}

export function getStoredDeviceToken(
  storage: Storage | null = defaultStorage(),
): string | null {
  try {
    const token = storage?.getItem(DEVICE_TOKEN_KEY)?.trim();
    return token ? token : null;
  } catch {
    return null;
  }
}

export function clearStoredDeviceToken(storage: Storage | null = defaultStorage()): void {
  try {
    storage?.removeItem(DEVICE_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Captures `#device_token=<pwa_token>` from the current URL fragment (set by
 * `GET /auth/callback`), persists it to `localStorage["yaccount.device_token"]`,
 * and strips the fragment via `history.replaceState` so it never lingers in the
 * address bar or browser history.
 */
export function captureDeviceTokenFromHash(
  deps: {
    storage?: Storage | null;
    location?: BrowserLocationLike | null;
    history?: BrowserHistoryLike | null;
  } = {},
): string | null {
  const storage = deps.storage ?? defaultStorage();
  const loc = deps.location ?? defaultLocation();
  const hist = deps.history ?? defaultHistory();
  if (!loc || !loc.hash) return null;

  const rawHash = loc.hash.startsWith("#") ? loc.hash.slice(1) : loc.hash;
  const params = new URLSearchParams(rawHash);
  const token = params.get("device_token")?.trim();
  if (!token) return null;

  try {
    storage?.setItem(DEVICE_TOKEN_KEY, token);
  } catch {
    /* ignore storage failures */
  }

  try {
    params.delete("device_token");
    const remaining = params.toString();
    const cleanUrl = `${loc.pathname}${loc.search}${remaining ? `#${remaining}` : ""}`;
    hist?.replaceState(null, "", cleanUrl);
  } catch {
    /* ignore history failures */
  }

  return token;
}

function makeWorkerTokenStore(storage: Storage | null): TokenStore {
  return {
    read(): PersistedAuth | null {
      try {
        const raw = storage?.getItem(AUTH_STORE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PersistedAuth>;
          if (typeof parsed.granted === "boolean") {
            return {
              granted: parsed.granted || Boolean(getStoredDeviceToken(storage)),
              access_token: parsed.access_token,
              expiresAtMs: parsed.expiresAtMs,
            };
          }
        }
        if (getStoredDeviceToken(storage)) {
          return { granted: true };
        }
        return null;
      } catch {
        return getStoredDeviceToken(storage) ? { granted: true } : null;
      }
    },
    write(state: PersistedAuth): void {
      try {
        storage?.setItem(AUTH_STORE_KEY, JSON.stringify(state));
      } catch {
        /* ignore */
      }
    },
    clear(): void {
      try {
        storage?.removeItem(AUTH_STORE_KEY);
      } catch {
        /* ignore */
      }
    },
  };
}

function makeWorkerRequester(workerUrl: string, deps: WorkerAuthDeps): RequestToken {
  const baseUrl = workerUrl.replace(/\/+$/, "");
  const storage = deps.storage ?? defaultStorage();
  const fetchImpl = deps.fetch ?? fetch;
  const loc = deps.location ?? defaultLocation();
  const hist = deps.history ?? defaultHistory();

  async function fetchFreshToken(pwaToken: string): Promise<TokenResponse> {
    const res = await fetchImpl(`${baseUrl}/auth/token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${pwaToken}` },
    });
    if (!res.ok) {
      if (res.status === 404 || res.status === 401) {
        clearStoredDeviceToken(storage);
      }
      return {
        access_token: "",
        expires_in: 0,
        error: `auth/worker: token refresh failed (${res.status})`,
      };
    }
    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    return {
      access_token: data.access_token ?? "",
      expires_in: data.expires_in ?? 0,
      error: data.error,
    };
  }

  return async ({ silent }) => {
    captureDeviceTokenFromHash({ storage, location: loc, history: hist });
    const pwaToken = getStoredDeviceToken(storage);

    if (pwaToken) {
      const res = await fetchFreshToken(pwaToken);
      if (res.access_token && !res.error) return res;
      if (silent) return res;
    }

    if (silent) {
      return {
        access_token: "",
        expires_in: 0,
        error: "auth/worker: no device token stored",
      };
    }

    if (!loc) {
      return {
        access_token: "",
        expires_in: 0,
        error: "auth/worker: interactive login requires a browser window",
      };
    }

    const loginUrl =
      `${baseUrl}/auth/login?origin=${encodeURIComponent(loc.origin)}` +
      `&return_path=${encodeURIComponent(loc.pathname)}`;
    loc.assign(loginUrl);
    return {
      access_token: "",
      expires_in: 0,
      error: "auth/worker: redirecting to Google OAuth",
    };
  };
}

/**
 * Construct a Worker-backed `AuthProvider` wrapping the unchanged `TokenManager`.
 */
export function createWorkerAuthProvider(
  workerUrl: string,
  deps: WorkerAuthDeps = {},
): AuthProvider {
  const baseUrl = workerUrl.replace(/\/+$/, "");
  if (!baseUrl) {
    throw new Error("auth/worker: missing Worker URL");
  }
  const storage = deps.storage ?? defaultStorage();
  const fetchImpl = deps.fetch ?? fetch;
  const loc = deps.location ?? defaultLocation();
  const hist = deps.history ?? defaultHistory();
  const store = makeWorkerTokenStore(storage);

  // Capture any #device_token=... fragment immediately on provider construction.
  captureDeviceTokenFromHash({ storage, location: loc, history: hist });

  const manager = new TokenManager(
    makeWorkerRequester(baseUrl, deps),
    deps.now ?? (() => Date.now()),
    60_000,
    store,
  );

  return {
    signIn: () => manager.signIn(),
    async restoreSession(): Promise<boolean> {
      captureDeviceTokenFromHash({ storage, location: loc, history: hist });
      return manager.restoreSession();
    },
    signOut(): void {
      const token = getStoredDeviceToken(storage);
      clearStoredDeviceToken(storage);
      manager.signOut();
      if (token) {
        void fetchImpl(`${baseUrl}/auth/logout`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => {
          /* best-effort remote revocation */
        });
      }
    },
    isSignedIn: () => manager.isSignedIn(),
    isConnected: () => manager.isConnected(),
    getAccessToken: () => manager.getAccessToken(),
    getAccessTokenSilent: () => manager.getAccessTokenSilent(),
  };
}

// ── Worker Shortcut Management API Helpers (authenticated with `pwa_token`) ──

export interface ShortcutTokenStatus {
  active: boolean;
  createdAt: string | null;
}

export interface ShortcutTokenRotateResult {
  token: string;
  createdAt: string;
}

function workerAuthHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export async function getShortcutTokenStatus(
  workerUrl = getWorkerUrl(),
  fetchImpl: typeof fetch = fetch,
): Promise<ShortcutTokenStatus> {
  const token = getStoredDeviceToken();
  if (!workerUrl || !token) {
    throw new Error("Not connected to auth worker");
  }
  const res = await fetchImpl(`${workerUrl}/shortcut/token/status`, {
    method: "GET",
    headers: workerAuthHeaders(token),
  });
  if (!res.ok) throw new Error(`Failed to fetch shortcut status (${res.status})`);
  return (await res.json()) as ShortcutTokenStatus;
}

export async function rotateShortcutToken(
  workerUrl = getWorkerUrl(),
  fetchImpl: typeof fetch = fetch,
): Promise<ShortcutTokenRotateResult> {
  const token = getStoredDeviceToken();
  if (!workerUrl || !token) {
    throw new Error("Not connected to auth worker");
  }
  const res = await fetchImpl(`${workerUrl}/shortcut/token/rotate`, {
    method: "POST",
    headers: workerAuthHeaders(token),
  });
  if (!res.ok) throw new Error(`Failed to rotate shortcut token (${res.status})`);
  return (await res.json()) as ShortcutTokenRotateResult;
}

export async function revokeShortcutToken(
  workerUrl = getWorkerUrl(),
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const token = getStoredDeviceToken();
  if (!workerUrl || !token) {
    throw new Error("Not connected to auth worker");
  }
  const res = await fetchImpl(`${workerUrl}/shortcut/token`, {
    method: "DELETE",
    headers: workerAuthHeaders(token),
  });
  if (!res.ok) throw new Error(`Failed to revoke shortcut token (${res.status})`);
}

export async function putShortcutMeta(
  meta: unknown,
  workerUrl = getWorkerUrl(),
  fetchImpl: typeof fetch = fetch,
  deviceToken = getStoredDeviceToken(),
): Promise<void> {
  if (!workerUrl || !deviceToken) {
    throw new Error("Not connected to auth worker");
  }
  const res = await fetchImpl(`${workerUrl}/shortcut/meta`, {
    method: "PUT",
    headers: {
      ...workerAuthHeaders(deviceToken),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(meta),
  });
  if (!res.ok) throw new Error(`Failed to sync shortcut metadata (${res.status})`);
}
