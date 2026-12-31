/**
 * Yaccount $0 Cloudflare Worker:
 * 1. Continuous Google OAuth token bridge (`GET /auth/login`, `GET /auth/callback`,
 *    `POST /auth/token`, `POST /auth/logout`) using AES-256-GCM encrypted refresh
 *    token in Workers KV + per-device 256-bit `pwa_token`.
 * 2. Isolated iOS Shortcut bridge (`GET /shortcut/suggest`, `POST /shortcut/expense`)
 *    plus PWA-authenticated token/metadata management (`GET /shortcut/token/status`,
 *    `POST /shortcut/token/rotate`, `DELETE /shortcut/token`, `PUT /shortcut/meta`).
 */

import {
  decryptAesGcm,
  encryptAesGcm,
  randomTokenHex,
  sha256Hex,
  timingSafeEqualHex,
} from "./crypto";
import { appendShortcutOp } from "./drive";
import type { Env } from "./env";
import {
  buildSuggestResponse,
  MAX_BODY_BYTES,
  validateAndBuildExpenseOp,
  validateShortcutMeta,
  type ShortcutMeta,
} from "./shortcut";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const OAUTH_STATE_TTL_SECONDS = 600; // 10 minutes

const KV_REFRESH_TOKEN = "google:refresh_token";
const KV_SHORTCUT_ACTIVE = "shortcut:active";
const KV_SHORTCUT_META = "shortcut:meta";

interface ShortcutActiveRecord {
  hash: string;
  createdAt: string;
}

interface OAuthStateRecord {
  origin: string;
  returnPath: string;
}

export interface HandlerDeps {
  fetch?: typeof fetch;
  now?: () => Date;
}

function allowedOrigins(env: Env): Set<string> {
  const raw = env.ALLOWED_ORIGINS ?? "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().replace(/\/+$/, ""))
      .filter(Boolean),
  );
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin");
  if (!origin) return {};
  if (!allowedOrigins(env).has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function silent404(request: Request, env: Env): Response {
  return new Response(null, { status: 404, headers: corsHeaders(request, env) });
}

function jsonResponse(
  body: unknown,
  status: number,
  request: Request,
  env: Env,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request, env),
    },
  });
}

function extractBearer(request: Request): string | null {
  const auth = request.headers.get("Authorization");
  if (!auth) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  return match?.[1] ?? null;
}

async function verifyPwaToken(request: Request, env: Env): Promise<string | null> {
  const token = extractBearer(request);
  if (!token) return null;
  const hash = await sha256Hex(token);
  const record = await env.AUTH_KV.get(`device:${hash}`);
  if (!record) return null;
  return hash;
}

async function verifyShortcutToken(request: Request, env: Env): Promise<boolean> {
  const token = extractBearer(request);
  if (!token) return false;
  const raw = await env.AUTH_KV.get(KV_SHORTCUT_ACTIVE);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as Partial<ShortcutActiveRecord>;
    if (typeof parsed.hash !== "string" || parsed.hash.length !== 64) return false;
    const candidateHash = await sha256Hex(token);
    return timingSafeEqualHex(candidateHash, parsed.hash);
  } catch {
    return false;
  }
}

async function readBoundedJson(
  request: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null && Number(contentLength) > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: "Payload too large" };
  }
  const text = await request.text();
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: "Payload too large" };
  }
  try {
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON body" };
  }
}

async function refreshGoogleAccessToken(
  env: Env,
  fetchImpl: typeof fetch,
): Promise<{ access_token: string; expires_in: number }> {
  const encrypted = await env.AUTH_KV.get(KV_REFRESH_TOKEN);
  if (!encrypted) {
    throw new Error("No Google refresh token stored");
  }
  const refreshToken = await decryptAesGcm(encrypted, env.ENCRYPTION_KEY);
  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(`Google token refresh failed (${res.status})`);
  }
  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!data.access_token || typeof data.expires_in !== "number") {
    throw new Error("Invalid Google token response");
  }
  return { access_token: data.access_token, expires_in: data.expires_in };
}

function isSafeReturnPath(value: string): boolean {
  return value.startsWith("/") && !value.startsWith("//") && !value.includes("://");
}

function defaultReturnPath(env: Env): string {
  const configured = env.DEFAULT_RETURN_PATH?.trim();
  return configured && isSafeReturnPath(configured) ? configured : "/";
}

function sanitizeReturnPath(raw: string | null, env: Env): string {
  if (!raw || !isSafeReturnPath(raw)) {
    return defaultReturnPath(env);
  }
  return raw;
}

export async function handleRequest(
  request: Request,
  env: Env,
  deps: HandlerDeps = {},
): Promise<Response> {
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? (() => new Date());
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  // CORS preflight
  if (method === "OPTIONS") {
    const headers = corsHeaders(request, env);
    if (!headers["Access-Control-Allow-Origin"]) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, { status: 204, headers });
  }

  // Native Cloudflare Rate Limiting
  if (env.RATE_LIMITER) {
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const { success } = await env.RATE_LIMITER.limit({ key: `${ip}:${path}` });
    if (!success) {
      return jsonResponse({ error: "Too many requests" }, 429, request, env);
    }
  }

  // ── 1. OAuth Authorization Code Flow ───────────────────────────────────────
  if (method === "GET" && path === "/auth/login") {
    const origin = url.searchParams.get("origin")?.replace(/\/+$/, "") ?? "";
    if (!allowedOrigins(env).has(origin)) {
      return silent404(request, env);
    }
    const returnPath = sanitizeReturnPath(url.searchParams.get("return_path"), env);
    const state = randomTokenHex(24);
    const stateRecord: OAuthStateRecord = { origin, returnPath };
    await env.AUTH_KV.put(`oauth:state:${state}`, JSON.stringify(stateRecord), {
      expirationTtl: OAUTH_STATE_TTL_SECONDS,
    });

    const redirectUri = `${url.origin}/auth/callback`;
    const authUrl = new URL(GOOGLE_AUTH_URL);
    authUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", DRIVE_APPDATA_SCOPE);
    authUrl.searchParams.set("access_type", "offline");
    authUrl.searchParams.set("prompt", "consent");
    authUrl.searchParams.set("state", state);

    return Response.redirect(authUrl.toString(), 302);
  }

  if (method === "GET" && path === "/auth/callback") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state) return silent404(request, env);

    const stateKey = `oauth:state:${state}`;
    const rawState = await env.AUTH_KV.get(stateKey);
    if (!rawState) return silent404(request, env);
    await env.AUTH_KV.delete(stateKey);

    let stateRecord: OAuthStateRecord;
    try {
      stateRecord = JSON.parse(rawState) as OAuthStateRecord;
    } catch {
      return silent404(request, env);
    }

    const redirectUri = `${url.origin}/auth/callback`;
    const tokenRes = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }).toString(),
    });
    if (!tokenRes.ok) {
      return jsonResponse({ error: "OAuth code exchange failed" }, 502, request, env);
    }
    const tokenData = (await tokenRes.json()) as {
      refresh_token?: string;
      access_token?: string;
    };

    if (tokenData.refresh_token) {
      const encrypted = await encryptAesGcm(tokenData.refresh_token, env.ENCRYPTION_KEY);
      await env.AUTH_KV.put(KV_REFRESH_TOKEN, encrypted);
    } else {
      const existing = await env.AUTH_KV.get(KV_REFRESH_TOKEN);
      if (!existing) {
        return jsonResponse(
          { error: "Google did not return a refresh token" },
          502,
          request,
          env,
        );
      }
    }

    const pwaToken = randomTokenHex(32);
    const pwaHash = await sha256Hex(pwaToken);
    await env.AUTH_KV.put(
      `device:${pwaHash}`,
      JSON.stringify({ createdAt: now().toISOString() }),
    );

    const target = `${stateRecord.origin}${stateRecord.returnPath}#device_token=${pwaToken}`;
    return Response.redirect(target, 302);
  }

  // ── 2. PWA-Authenticated Endpoints (`pwa_token`) ───────────────────────────
  if (method === "POST" && path === "/auth/token") {
    const pwaHash = await verifyPwaToken(request, env);
    if (!pwaHash) return silent404(request, env);
    try {
      const token = await refreshGoogleAccessToken(env, fetchImpl);
      return jsonResponse(token, 200, request, env);
    } catch {
      return jsonResponse({ error: "Failed to refresh token" }, 502, request, env);
    }
  }

  if (method === "POST" && path === "/auth/logout") {
    const pwaHash = await verifyPwaToken(request, env);
    if (!pwaHash) return silent404(request, env);
    await env.AUTH_KV.delete(`device:${pwaHash}`);
    return jsonResponse({ ok: true }, 200, request, env);
  }

  if (method === "GET" && path === "/shortcut/token/status") {
    const pwaHash = await verifyPwaToken(request, env);
    if (!pwaHash) return silent404(request, env);
    const raw = await env.AUTH_KV.get(KV_SHORTCUT_ACTIVE);
    if (!raw) {
      return jsonResponse({ active: false, createdAt: null }, 200, request, env);
    }
    try {
      const parsed = JSON.parse(raw) as Partial<ShortcutActiveRecord>;
      return jsonResponse(
        { active: true, createdAt: parsed.createdAt ?? null },
        200,
        request,
        env,
      );
    } catch {
      return jsonResponse({ active: false, createdAt: null }, 200, request, env);
    }
  }

  if (method === "POST" && path === "/shortcut/token/rotate") {
    const pwaHash = await verifyPwaToken(request, env);
    if (!pwaHash) return silent404(request, env);
    const token = randomTokenHex(32);
    const hash = await sha256Hex(token);
    const createdAt = now().toISOString();
    const record: ShortcutActiveRecord = { hash, createdAt };
    await env.AUTH_KV.put(KV_SHORTCUT_ACTIVE, JSON.stringify(record));
    return jsonResponse({ token, createdAt }, 200, request, env);
  }

  if (method === "DELETE" && path === "/shortcut/token") {
    const pwaHash = await verifyPwaToken(request, env);
    if (!pwaHash) return silent404(request, env);
    await env.AUTH_KV.delete(KV_SHORTCUT_ACTIVE);
    return jsonResponse({ ok: true }, 200, request, env);
  }

  if (method === "PUT" && path === "/shortcut/meta") {
    const pwaHash = await verifyPwaToken(request, env);
    if (!pwaHash) return silent404(request, env);
    const body = await readBoundedJson(request);
    if (!body.ok) {
      return jsonResponse({ error: body.error }, body.status, request, env);
    }
    const validated = validateShortcutMeta(body.data);
    if (!validated.ok) {
      return jsonResponse({ error: validated.error }, 400, request, env);
    }
    await env.AUTH_KV.put(KV_SHORTCUT_META, JSON.stringify(validated.meta));
    return jsonResponse({ ok: true }, 200, request, env);
  }

  // ── 3. Shortcut-Authenticated Endpoints (`shortcut_token`) ─────────────────
  if (method === "GET" && path === "/shortcut/suggest") {
    if (!(await verifyShortcutToken(request, env))) {
      return silent404(request, env);
    }
    const rawMeta = await env.AUTH_KV.get(KV_SHORTCUT_META);
    let meta: ShortcutMeta = { categories: [], containers: [], vendorRecall: {} };
    if (rawMeta) {
      try {
        const parsed = validateShortcutMeta(JSON.parse(rawMeta));
        if (parsed.ok) meta = parsed.meta;
      } catch {
        // Fall back to empty metadata
      }
    }
    const vendor = url.searchParams.get("vendor") ?? "";
    const response = buildSuggestResponse(meta, vendor);
    return jsonResponse(response, 200, request, env);
  }

  if (method === "POST" && path === "/shortcut/expense") {
    if (!(await verifyShortcutToken(request, env))) {
      return silent404(request, env);
    }
    const body = await readBoundedJson(request);
    if (!body.ok) {
      return jsonResponse({ error: body.error }, body.status, request, env);
    }

    const rawMeta = await env.AUTH_KV.get(KV_SHORTCUT_META);
    let meta: ShortcutMeta | null = null;
    if (rawMeta) {
      try {
        const parsed = validateShortcutMeta(JSON.parse(rawMeta));
        if (parsed.ok) meta = parsed.meta;
      } catch {
        meta = null;
      }
    }

    const built = validateAndBuildExpenseOp(body.data, meta, now(), env.DEFAULT_TIMEZONE);
    if (!built.ok) {
      return jsonResponse({ error: built.error }, 400, request, env);
    }

    try {
      const { access_token } = await refreshGoogleAccessToken(env, fetchImpl);
      await appendShortcutOp(access_token, built.op, fetchImpl);
    } catch {
      return jsonResponse({ error: "Failed to log expense to Drive" }, 502, request, env);
    }

    return jsonResponse(
      { ok: true, id: built.op.payload.row.id, message: built.message },
      200,
      request,
      env,
    );
  }

  return silent404(request, env);
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};

export default worker;
