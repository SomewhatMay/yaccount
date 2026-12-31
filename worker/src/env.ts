/**
 * Minimal Cloudflare Workers binding types so `worker/` compiles and unit-tests
 * with zero external runtime or type-package dependencies.
 */

export interface KVPutOptions {
  expirationTtl?: number;
}

export interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: KVPutOptions): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface RateLimitBinding {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  AUTH_KV: KVNamespace;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** Base64-encoded 32-byte (256-bit) AES-GCM key for encrypting Google refresh tokens. */
  ENCRYPTION_KEY: string;
  /** Comma-separated allowed browser origins (e.g. "https://somewhatmay.github.io,http://localhost:3000"). Unset fails closed. */
  ALLOWED_ORIGINS?: string;
  /** Optional fallback return path for OAuth callbacks when `return_path` is omitted (defaults to "/"). */
  DEFAULT_RETURN_PATH?: string;
  /** Optional default IANA timezone for shortcut expenses when `tz` is omitted (defaults to "UTC"). */
  DEFAULT_TIMEZONE?: string;
  RATE_LIMITER?: RateLimitBinding;
}
