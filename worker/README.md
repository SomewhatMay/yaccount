# Yaccount Auth & iOS Shortcut Bridge (`$0` Cloudflare Worker)

A zero-dependency TypeScript Cloudflare Worker running on the **$0/month Free Tier** (Workers Free + Workers KV Free + native Rate Limiting) that provides:

1. **Continuous Google Drive authentication** for the Yaccount PWA without Safari ITP / GIS popup re-login prompts (stores your AES-256-GCM encrypted Google refresh token in Workers KV and mints per-device `pwa_token`s).
2. **4-step iOS Shortcut expense logging** (`Amount → Vendor → Category → Container`) using an isolated, revocable `shortcut_token` that **never** receives Google access tokens and can only read privacy-safe metadata (`categories`, `containers`, `vendorRecall` — zero balances, amounts, history, or notes) and append `transaction.create` ops to `yaccount/ledger_shortcut.json` in Google Drive AppData.

---

## 1. Google Cloud OAuth Setup ("In Production")

> **Why "In Production"?** Google OAuth apps left in **Testing** mode expire refresh tokens after **7 days**. Publishing to **In Production** with only the non-sensitive `drive.appdata` scope keeps refresh tokens alive indefinitely without requiring full sensitive-scope verification for personal use.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select your Yaccount project (or create one).
2. Go to **APIs & Services → Library** and enable **Google Drive API**.
3. Go to **APIs & Services → OAuth consent screen**:
   - **User Type:** External.
   - **Scopes:** Add **only** `https://www.googleapis.com/auth/drive.appdata`.
   - Click **Publish App** → confirm moving to **In Production** (personal use with non-sensitive `drive.appdata` scope).
4. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - **Application type:** Web application.
   - **Authorized redirect URIs:** add:
     ```
     https://<your-worker-name>.<your-subdomain>.workers.dev/auth/callback
     ```
   - Save the **Client ID** and **Client Secret** for Step 2.

---

## 2. Cloudflare Workers `$0` Deploy Guide

Prerequisites: Node.js 20+ and a free Cloudflare account (`npx wrangler login`).

1. **Create the Workers KV namespace:**
   ```bash
   cd worker
   npx wrangler kv namespace create AUTH_KV
   ```
   Copy the returned `id` into `worker/wrangler.toml` under `[[kv_namespaces]]`.

2. **Generate a 256-bit (32-byte) base64 AES-GCM encryption key:**
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

3. **Set Worker secrets** (encrypted at rest in Cloudflare; never committed to git):
   ```bash
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put ENCRYPTION_KEY
   ```

4. **Check `ALLOWED_ORIGINS` (and optional `DEFAULT_TIMEZONE`)** in `worker/wrangler.toml` (`ALLOWED_ORIGINS` includes the official hosted PWA origin `https://somewhatmay.github.io` — replace it if self-hosting a fork; leaving it unset fails closed; set `DEFAULT_TIMEZONE` to your IANA timezone such as `America/Toronto` if you don't pass `tz` from your Shortcut, otherwise it defaults to `UTC`) and deploy:
   ```bash
   npx wrangler deploy
   ```
   Note your Worker URL, e.g. `https://yaccount-auth-bridge.<subdomain>.workers.dev`.

5. **Connect your Worker in Yaccount Settings (100% opt-in per user):**
   - Open Yaccount → **Settings → Self-Hosted Auth & Shortcut Worker (Optional)**.
   - Paste your deployed Worker URL (e.g. `https://yaccount-auth-bridge.<subdomain>.workers.dev`) and tap **Save**.
   - Sign in once in Yaccount — your device will stay signed in across reloads and Safari ITP cycles.
   - Public GitHub Pages builds never bake in a Worker URL; users stay on client-only Google Identity Services + DriveStore by default. (`NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL` is only for private forks or self-hosted builds that want a default Worker pre-configured.)

6. **Generate your Shortcut Token in Yaccount (zero CLI required):**
   - In Yaccount → **Settings → Self-Hosted Auth & Shortcut Worker (Optional)** → tap **Generate token**.
   - Copy the token (shown once) and your Worker endpoints.

---

## 3. 4-Step iOS Shortcut Setup Guide

Create a new Shortcut in the iOS **Shortcuts** app (e.g. **"Log Expense"**) with these actions:

1. **Ask for Input (Number)** — Prompt: `Amount` → store in variable `Amount`.
2. **Ask for Input (Text)** — Prompt: `Vendor` → store in variable `Vendor`.
3. **URL Encode** `Vendor` → **Get Contents of URL**:
   - URL: `https://<your-worker>.workers.dev/shortcut/suggest?vendor=<Encoded Vendor>`
   - Method: `GET`
   - Header: `Authorization: Bearer <your-shortcut-token>`
   - Note: The Worker returns `categories` and `containers` with the recalled match for `Vendor` **pinned at index #1**.
4. **Choose Category & Container**:
   - **Get Dictionary Value** `categories` from step 3 → **Choose from List** (Prompt: `Category`, optional — or pick the #1 pinned match) → extract `id` as `CategoryId`.
   - **Get Dictionary Value** `containers` from step 3 → **Choose from List** (Prompt: `Wallet` — #1 is pinned) → extract `id` as `ContainerId`.
5. **Get Contents of URL** (Log the expense):
   - URL: `https://<your-worker>.workers.dev/shortcut/expense`
   - Method: `POST`
   - Header: `Authorization: Bearer <your-shortcut-token>`
   - Header: `Content-Type: application/json`
   - Request Body (JSON):
     - `amount`: `Amount` (Number)
     - `vendor`: `Vendor` (Text)
     - `category_id`: `CategoryId` (Text — omit or leave blank to send to **Inbox** as Uncategorized)
     - `container_id`: `ContainerId` (Text — defaults to `general`)
     - `tz`: Optional IANA timezone string (e.g. `America/Toronto`) used to derive `date` when `date` is omitted; falls back to the Worker's `DEFAULT_TIMEZONE` env var, or `UTC` if unset.
6. **Show Notification**:
   - **Get Dictionary Value** `message` from step 5 (e.g. `Logged -$12.50 at Blue Bottle (Coffee · Visa)`).

---

## Endpoints Summary

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /auth/login?origin=...` | None (origin allowlist) | Starts Google OAuth Authorization Code flow |
| `GET /auth/callback` | CSRF `state` in KV | Stores encrypted refresh token, mints `pwa_token`, redirects with `#device_token=...` |
| `POST /auth/token` | `Bearer <pwa_token>` | Returns fresh `{ access_token, expires_in }` |
| `POST /auth/logout` | `Bearer <pwa_token>` | Revokes current device token |
| `GET /shortcut/token/status` | `Bearer <pwa_token>` | Returns `{ active, createdAt }` |
| `POST /shortcut/token/rotate` | `Bearer <pwa_token>` | Mints new `shortcut_token` (revokes prior immediately) |
| `DELETE /shortcut/token` | `Bearer <pwa_token>` | Revokes active `shortcut_token` |
| `PUT /shortcut/meta` | `Bearer <pwa_token>` | Stores privacy-safe `{ categories, containers, vendorRecall }` (16 KB max) |
| `GET /shortcut/suggest?vendor=...` | `Bearer <shortcut_token>` | Returns usage-ranked lists with recalled match pinned at index `0` |
| `POST /shortcut/expense` | `Bearer <shortcut_token>` | Appends `transaction.create` op to Drive `yaccount/ledger_shortcut.json` |
