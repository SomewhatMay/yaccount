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
  /** Comma-separated allowed browser origins (e.g. "https://somewhatmay.github.io,http://localhost:3000"). */
  ALLOWED_ORIGINS?: string;
  RATE_LIMITER?: RateLimitBinding;
}
