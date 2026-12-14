# Scan-to-Entry — Implementation Handoff

**Status:** planned, not started. No code, no branch, no repo setup yet.
**Companion doc:** `yaccount-scan-research.md` (decisions and rejected alternatives — read it first).
**Date:** 2026-07-25 · rev. 6 — **ledger is CAD, no currency handling**; 10-issuer seed list
with verified/provisional tiers; receipts cut from v1; Shortcut is the primary channel;
spike gate at §0.

> **Framing (rev. 2, from research §9).** `src/core/scan/` is **the ingestion engine, not a
> scan feature.** Merchant normalization + field extraction is equally required by CSV/OFX
> statement import, which is *more* accurate and *more* complete than scanning. Design every
> module to take **text or a structured record**, not "a screenshot's text." Do not couple
> anything in `src/core/scan/` to the paste channel.

---

## 0. Gate — do the spike first ⚠️

**Do not build the feature until it has been measured.** The whole approach rests on an
unproven claim: that deterministic scoring extracts fields from notification text accurately
enough to be worth using. That is falsifiable in about a day.

**The spike:** a throwaway page — paste text in, render the extracted fields and their scores.
No integration, no QuickAdd wiring, no polish, no `src/features/` changes. Run it against
15–20 real notification fixtures.

| Outcome | Action |
|---|---|
| Amount accuracy **> 90%** on notifications | Proceed to §1 |
| Below 90% | **Stop. Report the failures and re-scope.** Do not continue on optimism. |

The corpus and the extractor modules survive either way, so nothing is wasted. Work on a
feature branch; nothing merges to `main` until the gate passes.

---

## 1. Scope

Turn a **screenshot of a bank / Apple Wallet transaction notification** into a prefilled
yaccount entry.

**In scope (this handoff):**
1. A fixture corpus, supplied by the user.
2. A pure parser in `src/core/scan/`.
3. Two input channels: **the iOS Shortcut (primary)** and **paste (fallback)**.
4. A prefilled review sheet with grounding (§3).

### ❌ Receipt photos are cut from v1

They were scope creep on my part — the original ask was notifications. They are a materially
harder problem for a reason that is **not parsing**: OCR quality on crumpled, faded thermal
paper. If OCR returns `TOTAL 9l.46`, no parser recovers. Different problem, different solution,
and carrying both is what made the accuracy story unconvincing.

Collect a few receipt fixtures anyway (§2) — they cost nothing to gather and they are the
starting corpus if receipts are revisited. **But nothing in v1 is gated on them, and no
acceptance bar covers them.**

**Not in scope yet:** Tesseract.js, cloud LLM, any ML model, receipt photos.

**Adjacent, and worth knowing about while building:** **CSV / OFX statement import**
(research §9) is planned as Phase 4 and **reuses this exact parser** — statement files hand
you a raw descriptor (`SQ *BLUE BOTTLE 8`) plus amount and date, so vendor normalization,
sign resolution and categorization are all shared. It is more accurate and more complete than
scanning, and now sits *ahead of* Tesseract in the roadmap. Keep `src/core/scan/` channel-agnostic.

**Non-negotiable:** the scanned entry flows through the **existing** `composeOp()` path.
The parser fills *form state*, never builds ops itself.

---

## 2. What the user provides — corpus spec

⚠️ **Privacy first.** These are real financial artifacts.
- **Screenshots and photos are never committed.** Keep them local; add the folder to `.gitignore`.
- Only the **extracted text** goes into fixtures, and it must be **redacted**: replace card
  last-4, account numbers, and auth codes with fixed dummies (`1234`, `AUTH0000`).
- Real vendors, amounts and dates are fine and *desirable* — they're the signal.

### Target counts

| Bucket | Count | Must include |
|---|---|---|
| **TD notifications** | **10–15** | **Required.** Purchase, refund, and transfer alerts; **both light and dark mode** |
| **CIBC notifications** | **10–15** | **Required.** Same spread |
| Apple Wallet / Apple Card | *0–5, if available* | Apple Pay confirmations |
| Other issuers (RBC, BMO, Scotia, Amex, Chase, WF, BoA) | *as available* | Not required — these ship as `provisional` templates (§3) |
| One **unknown** issuer | **1–2** | Any bank with no template row — proves the generic fallback path works |
| Deliberate edge cases | **5** | A refund/credit, a foreign-currency charge, a $0 amount, a very long merchant name, a transfer between own accounts |
| Receipt photos | *3–5, optional* | **Not gated in v1.** Collect only as a seed corpus if receipts are revisited later. |

For each artifact, capture the text **twice where possible**: once via **OS OCR → clipboard**
(the primary channel) and once via Tesseract later. Divergence between the two is itself
useful test data.

### Fixture format

`src/core/scan/fixtures/*.ts` — plain TS, no framework:

```ts
export const appleCard01: ScanFixture = {
  id: "apple-card-01",
  source: "apple-wallet",          // | "bank-notification" | "receipt-photo"
  channel: "os-ocr",               // | "tesseract"
  note: "dark mode",

  raw: `Apple Card
$6.75 at BLUE BOTTLE COFFEE
Today at 2:34 PM`,

  // Track A — what the parser must produce
  expect: {
    amount: -675,                  // signed cents; null if genuinely unextractable
    date: "2026-07-25",
    vendor: "Blue Bottle Coffee",
    currency: "USD",
  },

  // Track B — per-line labels. Costs little now, unlocks the learned model later.
  lines: [
    { text: "Apple Card",                    label: "ISSUER" },
    { text: "$6.75 at BLUE BOTTLE COFFEE",   label: "AMOUNT_AND_VENDOR" },
    { text: "Today at 2:34 PM",              label: "DATE" },
  ],
};
```

**Label set** (fixed — do not extend without updating the parser):
`VENDOR` · `TOTAL` · `SUBTOTAL` · `TAX` · `TIP` · `DATE` · `TIME` · `LINE_ITEM` ·
`ADDRESS` · `PHONE` · `REF_ID` · `CARD` · `ISSUER` · `NOISE`

Track B is optional per-fixture but **strongly encouraged** — it is the training set for the
learned-weights upgrade in §7, and it is free to record while labelling Track A anyway.

---

## 3. Architecture

```
raw text
  → normalize()        whitespace, currency glyphs, OCR confusions (numeric contexts only)
  → issuerMatch()      fixed-template fast path; also EXCLUDES the bank from vendor candidates
  → candidates()       per-field candidate spans, each with shape features
  → score()            weighted feature sum → winner + margin
  → ParsedDraft        fields + per-field confidence, raw text always preserved
  → prefill QuickAdd form state  → existing composeOp() → dispatch
```

### Core principle

> **Do not classify the signal. Eliminate the noise; the signal is the residue.**

Noise (addresses, phones, ref-IDs, card masks, timestamps) has rigid, recognizable shapes.
Vendor names don't. Identify vendors by **subtraction**, not description.

### Field strategies

**Amount.** Candidates require `\.\d{2}` — this alone eliminates ZIPs, phone fragments and
auth codes. Score by: positive keyword adjacency (`total`, `amount due`, `charged`,
`you spent`), negative keywords (`subtotal`, `tax`, `tip`, `change`, `cash tendered`),
currency symbol present, position. Then the decisive check —
**arithmetic consistency: `subtotal + tax + tip ≈ candidate`.** Self-validating, near-decisive
on receipts.

**Date.** Shape-matched across common formats plus `Today`/`Yesterday`. Filter to a sane
window (**−90d to +1d** relative to `today`). Kills expiry and "valid until" dates. Default
to today when nothing sane survives.

**Vendor.** Notifications (the v1 target): positional, via the issuer template
(`/(?:at|with|to)\s+(.+?)(?:\s+#\d+)?$/`), with the issuer name excluded.
Then apply the **processor-descriptor cleanup table** (`SQ *`, `TST*`, `PAYPAL *`,
`AMZN Mktp US*…` → clean name). ~20 rows, high polish for low effort — and this table is
reused verbatim by CSV/OFX import later.

*Deferred (receipts, not v1):* strip every line matching a noise shape, take the earliest
survivor, boost for caps/title-case, no digits, length 3–40. Keep the noise-shape predicates
in `features.ts` even though v1 doesn't need them — statement import will.

### Issuer templates — two tiers

The user can supply fixture data for **TD and CIBC only**, but wants **maximum coverage
anyway**. Support for the rest must not be held back for lack of data — and equally, an
untested pattern must not be trusted as if it were tested.

Encode the distinction in the data:

```ts
type IssuerTemplate = {
  id: string;                        // "td", "cibc", "amex", …
  label: string;                     // "TD"
  tier: "verified" | "provisional";  // ← drives the confidence cap
  match: RegExp;                     // identifies the issuer in the text
  patterns: RegExp[];                // one per alert type: purchase, refund, transfer…
  aliases: string[];                 // names EXCLUDED from vendor candidates
};
```

**The rule that makes broad coverage safe:**

| Tier | Meaning | Confidence cap |
|---|---|---|
| `verified` | Pattern is backed by ≥3 real fixtures in the corpus | **None** — may reach ≥0.95 and auto-fill |
| `provisional` | Written from public/documented formats, no fixture backing | **Capped at 0.94** — always lands in the *review-and-flag* band |

So a provisional issuer still extracts and still prefills the form — full functionality — but
**never fills silently**. The user glances and confirms. A wrong guess costs one tap; it can
never produce a silent bad entry. That is how we ship 10 issuers on 2 issuers' worth of data.

**Seed list:**

| Issuer | `id` | Tier at start | Note |
|---|---|---|---|
| TD | `td` | **verified** | Fixture data provided |
| CIBC | `cibc` | **verified** | Fixture data provided |
| RBC | `rbc` | provisional | |
| BMO | `bmo` | provisional | |
| Scotiabank | `scotia` | provisional | |
| Amex | `amex` | provisional | Operates in Canada — plausible for this user |
| Chase | `chase` | provisional | US-only for retail cards; low priority |
| Wells Fargo | `wellsfargo` | provisional | US-only; low priority |
| Bank of America | `bofa` | provisional | US-only; low priority |
| Goldman Sachs | `applecard` | provisional | **This is Apple Card**, and Apple Card is **not available in Canada**. Match on Apple Wallet wording, not a "Goldman Sachs" string. Lowest priority — likely dead weight, but harmless as one table row. |

**Priority note.** The user is on Canadian banks. Spend effort in this order:
**TD, CIBC** (verified, fixture-backed) → **RBC, BMO, Scotiabank, Amex** (plausible) →
the four US rows (leave them in; they cost one line each and cover a future US card, but do
not invest time refining patterns you cannot test and the user will likely never hit).

**Promoting `provisional` → `verified`** — the documented path for when the user adds data:
1. Drop ≥3 real fixtures for that issuer into `fixtures/`.
2. Confirm the existing pattern matches; adjust if not.
3. Flip `tier` to `"verified"`.
4. The §6 metrics table must still pass.

Keep this cheap — the user has said they will expand coverage over time, so adding an issuer
should be *a fixture plus a table row*, never a code change elsewhere.

**Fallback is always available.** If no issuer matches — an unknown bank, a reworded alert —
the generic candidate-scoring path still runs. Templates are a fast path, never a dependency.
Test this explicitly with a fixture from a bank that has no row.

**Direction/sign.** Verb detection: `charged|debited|purchase|spent` → outflow;
`refund|credited|deposit|received` → inflow. Feeds the **existing** unusual-sign confirm rule
in `compose.ts` — no new UX.

**Currency. The ledger is CAD. Decided — do not build currency handling.**

No currency setting, no FX, no conversion, no multi-currency. `src/core/money.ts`
`formatCents()` hardcodes `$` and that stays. Every amount is assumed CAD.

**Keep one small guard anyway** (~10 lines):

| Input | Behaviour |
|---|---|
| `$6.75`, `6.75` — bare | **Pass.** Assume CAD. The overwhelming majority of notifications. |
| `USD 25.00`, `US$25.00`, `€25.00` — **explicitly marked non-CAD** | **Flag for confirmation.** Fill the field but never auto-accept; let the user correct or cancel. |

Why this survives the simplification: a Canadian card gets USD-billed charges routinely —
travel, US online purchases, USD-priced subscriptions — and TD/CIBC alerts **do** mark those
explicitly. Importing `USD 25.00` as 2500 cents into a CAD ledger is off by roughly the
exchange rate, **silently**, and shows up months later as unexplained drift. The guard is a
regex and a confidence cap; it does not require knowing the rate or doing any conversion.

`CAD 25.00` (explicitly marked as CAD) passes normally.

**Notes.** The **full raw text always goes into `notes`, verbatim.** Nothing is discarded, so
transaction IDs / locations / auth codes are never lost and never need to be classified — only
not-mistaken-for-vendor, which the noise filters already handle.

### User flow — and why the Shortcut is primary

Counted honestly, the paste flow is **8 steps**:

```
screenshot → Photos → long-press text → Select All → Copy
           → open yaccount → tap Paste → review → Save
```

Manual entry today is: FAB → amount → vendor → category → Save. **Paste is not obviously
faster than typing.** It wins only when the text is *already* on the clipboard, or the entry
is awkward to type. Build it, but do not expect it to carry the feature.

The Shortcut flow is the one that actually beats manual entry — **4 taps, zero typing, no
detour through Photos:**

```
notification arrives → long-press → Share → "Add to yaccount"
                     → app opens prefilled → glance → Save
```

**This is the point of the feature.** Treat paste as the cross-platform fallback.

### The review sheet — grounding is what makes it trustworthy

Accuracy is not what earns trust; **provenance** is. Show where every value came from:

```
┌─────────────────────────────────┐
│  Amount    −$91.46         ●    │  ● ≥0.95  filled silently
│  Vendor    Safeway         ●    │  ◐ 0.65–0.95  guessed, flagged
│  Date      Jul 25, 2026    ●    │  ○ <0.65  left empty
│  Category  Groceries       ◐    │
├─────────────────────────────────┤
│  SAFEWAY          ← vendor      │  raw text, extracted spans
│  STORE #1234                    │  highlighted in place
│  SUBTOTAL   89.32               │
│  TOTAL      91.46 ← amount      │
│  07/25/26         ← date        │
├─────────────────────────────────┤
│         [ Save ]                │
└─────────────────────────────────┘
```

Two required properties:
- **Visible provenance.** A wrong pick is *visibly* wrong rather than silently wrong.
- **Tap-to-correct.** Tapping a different span in the raw text reassigns it to that field —
  faster than editing the input, and every correction is a free training example for §7.

### Confidence

Confidence = **score margin** between winner and runner-up, normalized to 0–1.

Starting calibration, taken from document-capture industry convention (research §9) rather
than invented — tune against the corpus, don't guess from scratch:

| Band | Behaviour |
|---|---|
| **≥ 0.95** | Fill silently |
| **0.65 – 0.95** | Fill, flag visually, and **place focus on the first such field** |
| **< 0.65** | Leave empty |

The parser doesn't need to be right; it needs to know when it isn't.

---

## 4. File layout

```
src/core/scan/                     ← pure. NO React/Next imports (ESLint-enforced).
  types.ts          ParsedDraft, FieldConfidence, ScanFixture, LineLabel
  normalize.ts
  features.ts       shape-feature extraction  ← the swappable seam (see §7)
  weights.ts        hand-tuned coefficients   ← replaced by fitted weights later
  score.ts          weighted sum + margin
  issuers.ts        issuer template table — DATA, not code
  amount.ts  date.ts  vendor.ts  currency.ts
  parse.ts          orchestrator
  categorize.ts     vendor → category_id. **Naive Bayes** over the user's own history
                    (research §9) — generalizes to unseen descriptors, trains in ms,
                    a few KB. NOT exact-match lookup.
  fixtures/         corpus (redacted text only)
  *.test.ts         colocated, per repo convention

src/features/scan/
  usePasteScan.ts   clipboard read → parse → form state
  (extend QuickAddSheet / useComposeFields with optional initial values)
```

`today` is **passed into** `src/core/` as a parameter, sourced from `src/features/clock.ts`.
Never call `toISOString().slice()` — see `HANDOFF.md`.

---

## 5. Build order (TDD — failing test first, per repo working style)

**Steps 1–4 are the §0 spike. Stop and report before step 5.**

1. **Land the corpus.** Fixtures only, no parser. Commit the redacted text.
2. `normalize.ts` + `types.ts`.
3. `amount.ts` — highest value, most testable. Include the arithmetic-consistency check.
4. `date.ts` + `issuers.ts` + `vendor.ts` (notification path only).
   → **GATE: report the §6 metrics table. Do not proceed if amount < 90%.**
5. `currency.ts` guard. **Must land before any UI**, so no path can coerce silently.
6. `parse.ts` orchestrator + confidence bands.
7. `categorize.ts` (Naive Bayes).
8. Review sheet with grounding + tap-to-correct (§3).
9. `?draft=` URL handler + the iOS Shortcut (**primary channel**).
10. `usePasteScan.ts` (fallback channel).
11. Playwright e2e.

Everything stays on a feature branch. One scoped change per commit; stop for user review
before each. Nothing merges to `main` until the gate has passed and the user has tested on
device (§10).

---

## 6. Acceptance criteria

Reported as a table in the PR. **Measured on TD + CIBC fixtures only** — they are the only
issuers with real data. Do not compute these over provisional issuers; there is nothing to
measure them against.

| Metric | Bar |
|---|---|
| **Amount** correct on TD/CIBC notifications | **> 90%** |
| **Date** correct on TD/CIBC notifications | **> 95%** |
| **Vendor** correct on TD/CIBC notifications | **> 80%** |
| Generic fallback extracts *something* usable on the unknown-issuer fixture | Qualitative — must not crash or return empty |
| No `provisional` issuer ever emits confidence ≥ 0.95 | **100%** — invariant test |
| **Straight-through rate** (all fields ≥ 0.95, no edit needed) | **> 70%** — industry norm for mature capture systems is 70–85%; don't target 99% |
| Explicitly-marked **non-CAD** amounts (`USD 25.00`, `€6.75`) never auto-accepted | **100%** — bare `$` and `CAD` must pass normally |
| Every extracted span is a verbatim substring of normalized input | **100%** — invariant test |
| Raw text preserved in `notes` | **100%** |

> **If amount accuracy on notifications is below 90%, stop and reconsider the approach.**
> This is deliberately falsifiable and should be known within a day of the corpus landing,
> not after a month of building.

Also required: unit tests colocated (`vitest`); one Playwright case in
`e2e/critical-flows.spec.ts` (paste known text → assert prefill → submit → assert ledger row),
passing in both `desktop` and `mobile` projects.

---

## 6b. Shadow mode (recommended before enabling the UI)

Standard document-capture practice (research §9): run the extractor **silently** against real
inputs, measure, *then* turn it on. Applies directly here at zero user-facing risk —
run `parse()` over the fixture corpus in CI and report the §6 table on every PR.

Once statement import (Phase 4) exists, the same harness can run against real imported
transactions, which is a far larger sample than the corpus.

---

## 7. Upgrade path — learned weights (later phase, do not build now)

`features.ts` / `weights.ts` exist specifically so this is a **constants swap, not a rewrite**.

When the corpus is large enough, fit a **logistic regression (or linear-chain CRF)** over the
same features offline, and ship the coefficients as **JSON (~2–5 KB)**. No ONNX, no runtime,
no download.

**Why not a fine-tuned transformer** — decided, see `yaccount-scan-research.md`:
LayoutLM fine-tuned on SROIE (626 training receipts, near-identical field set) scores
**31.5% accuracy / 28.9% F1** — except DATE at 90.4%. The shape-driven field works; semantic
fields collapse, at ~20× our realistic corpus size. Smallest credible browser NER model is
~94 MB. A linear model over hand-crafted features is ~2 KB, inspectable, and updates online
from user corrections with a single SGD step.

Public bootstrap available if the receipt half needs more data: **ICDAR SROIE**, 973 labelled
receipts, entities company/date/address/total.

---

## 8. Known hazards

- **PWA storage split.** yaccount has **no manifest today**. If one with `display: standalone`
  is ever added, a Shortcut's `Open URL` may land in Safari — a *different storage context* —
  and the user sees an empty ledger. **Verify on-device before adding a manifest.**
- **No `DB_VERSION` bump needed.** No new fields, no new op types. A scanned entry is an
  ordinary `transaction.create`. Older clients and Drive sync are unaffected.
- **`ContainerSchema` has no card last-4 field.** v1 does **not** infer the account — default
  to `defaultContainerIdAtom` as today.
- **No merchant→category mapping exists anywhere.** Greenfield; early scans leave
  `category_id` null until history accumulates.
- **Spec §8** defers "receipts and attachments." Nothing is stored here — image read, text
  extracted, image discarded. Materially different from receipt management, but it is a
  documented decision and warrants an **explicit spec amendment**, not quiet scope creep.
- **Live Text underperforms on very dark screenshots.** Hence dark-mode fixtures in the corpus.

---

## 9. Testing on a real iPhone from a feature branch

### ⚠️ The gotcha that will waste an afternoon

**`navigator.clipboard` requires a secure context.** Serving `next dev` over the LAN as
`http://192.168.x.x:3000` and opening it on the phone **will not work** — clipboard read
silently fails, and so does the entire paste channel. `localhost` is exempt; a LAN IP is not.
Every option below must therefore be **HTTPS**.

### ❌ Do not deploy the branch to GitHub Pages

`.github/workflows/pages.yml` uses `actions/deploy-pages@v4` against the `github-pages`
environment — **a single deployment target per repository.** Pointing it at a branch does not
create a preview; it **overwrites production**. There is no per-branch URL in this setup.

### ✅ Recommended, in order

| Option | Use it for | Notes |
|---|---|---|
| **`cloudflared tunnel --url http://localhost:3000`** | The build loop | Free HTTPS URL onto local `next dev`, with hot reload. No deploy, no merge. Best day-to-day choice. Random URL each run — use a *named* tunnel if a stable origin is needed. |
| **Cloudflare Pages / Netlify branch preview** | "Leave it on my phone for a few days" | Auto-builds every branch to a stable HTTPS URL. Free. Set build `npm run build`, output `out`. |
| Second repo with its own Pages site | Only if staying inside GitHub is a hard requirement | Push `out/` there. Clunkier than the above. |

### Two configuration notes

- **`basePath`.** `next.config.ts` only sets `/yaccount` when `YACCOUNT_GITHUB_PAGES=true`.
  Leave that flag **unset** for tunnels and preview hosts so the app serves from root.
- **Google OAuth will not work on a new origin** until it is added to the authorized
  JavaScript origins in Google Cloud Console. **This is fine for scan testing** — the parser,
  paste, Shortcut and QuickAdd paths need no auth, and IndexedDB works unauthenticated. Only
  Drive sync is affected. Don't chase it.

Merging to `main` should be the *last* step, after on-device verification — not the way to
get on-device verification.

---

## 10. Decisions — resolved, do not reopen

**1. Review timing → immediate. DECIDED.**
A scan opens the prefilled review sheet **right away**. It does **not** land in the Inbox as
`inbox_status: "pending"`. Entries are created as ordinary `approved` transactions through the
existing `composeOp()` path.
*Revisit only if batch scanning arrives* (e.g. sharing several screenshots at once via the
Shortcut) — at which point `inbox_status: "pending"` already exists and costs almost nothing.

**2. Issuer seed list → DECIDED, 10 issuers, two tiers.**
TD · CIBC · RBC · BMO · Scotiabank · Amex · Chase · Wells Fargo · Bank of America ·
Goldman Sachs (= Apple Card). Full table and the tier rule are in §3.

Fixture data exists for **TD and CIBC only**. The rest ship as `provisional` templates —
**fully functional, but capped below the auto-fill threshold** so they always land in the
review-and-flag band. Coverage is deliberately *not* limited by the missing data; only
*trust* is. The user will supply more fixtures over time, and §3 documents the
`provisional → verified` promotion path.

**3. Tech-spec §8 amendment → not required for v1. DEFERRED.**
`yaccount-tech-spec-v3.md` §8 declares out of scope: *"Receipts and attachments, bank-feed
integration, transaction splitting / multi-category tagging."*

v1 touches none of it — notification screenshots only, **nothing stored**, no bank connection.
No amendment needed, no blocker on merge.

It becomes live later, and the agent building those phases must raise it first:
- **Phase 4 (CSV/OFX import)** — a file import is not a *feed* (no live connection, no
  credentials), but it is adjacent. Add a clarifying line to §8 **before** building.
- **Phase 5 (receipt photos)** — genuinely brushes "receipts." Requires an explicit user
  decision before starting.

Per the spec's own convention (§9), such changes are made *by explicit decision*, never
silently.
