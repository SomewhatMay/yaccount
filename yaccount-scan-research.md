# Scan-to-Entry — Research & Recommendation

Status: **proposal, for decision.** Nothing implemented.
Date: 2026-07-25 · rev. 5 — ledger is CAD; receipts cut from v1; Shortcut is the primary
channel; spike gate added
Implementation handoff: `yaccount-scan-handoff.md`

---

## 1. The question

Can yaccount turn a screenshot of a bank/Apple Wallet transaction notification — or a
receipt photo — into a prefilled ledger entry, given: no backend, static export on GitHub
Pages, web-first, and must run smoothly on an iPhone 11?

**Yes.** And the best version of it ships **zero new kilobytes** and **zero new
dependencies**.

---

## 2. Headline finding

> **Every modern OS now ships high-quality OCR that writes to the clipboard.
> The best OCR strategy is to not ship OCR.**

| Platform | Built-in OCR | Reaches clipboard |
|---|---|---|
| iOS 15+ (iPhone XR/XS and later) | Live Text — works on screenshots | ✅ |
| macOS Monterey+ | Live Text | ✅ |
| Windows 11 | Snipping Tool → *Text actions* | ✅ |
| Android | Google Lens / Pixel Recents / Samsung | ✅ |

The iPhone 11 is comfortably inside the Live Text support window. Accuracy is materially
**better** than anything we could download, latency is zero, and the cost is zero.

This reframes the whole feature. The scarce resource was never OCR — it's **parsing**.
Extracting `{amount, date, vendor}` from text and mapping it onto yaccount's schema is
where all the work and all the value is.

---

## 3. Two tasks, opposite requirements

Scan-to-entry looks like one job. It is two, and conflating them is the main design trap.

| | **A — Extraction** | **B — Classification** |
|---|---|---|
| Job | Pull `amount`, `date`, `vendor` from text | Choose `category_id` |
| Answer is | **Literally in the input** | **Not in the input** — needs world knowledge |
| Failure mode | **Silent ledger corruption** | Mildly wrong bucket |
| Verifiable | Yes — assert output is a substring | No |
| Right tool | **Deterministic scoring** | Learned mapping / small model |

Span extraction is **correct by construction** — every value can be asserted to be a
verbatim substring of the source. That is a correctness property, not a cost optimisation,
and it matches the spec's ethos that reversibility and auditability are "the spine."

> **Correction (rev. 2).** An earlier draft argued this on *hallucination risk* — that a
> model might emit `$6.75` where the source said `$6.15`. That argument is weaker than it
> looked: you can validate the output is a substring and reject otherwise, and WebLLM
> supports schema-constrained decoding. A **validated** model output is not meaningfully
> more dangerous than a validated regex output. The real reasons to avoid a model on the
> money path are in §8, and they are about data, platform and marginal value — not safety.

**Decision: deterministic for A. Learned-from-history for B. No model on the money path.**

---

## 4. Recommended architecture

```
CHANNEL (how text arrives)              ENGINE (the product)
┌───────────────────────────────┐      ┌──────────────────────────────┐
│ 1. Paste text   — OS OCR  0 MB│      │ normalize                    │
│ 2. iOS Shortcut — Vision  0 MB│ ───▶ │ issuer template match        │
│ 3. Image + Tesseract    ~5 MB │      │ candidate extract + score    │
│ 4. BYO-key vision LLM     0 MB│      │ categorize from history      │
└───────────────────────────────┘      │ → prefilled QuickAdd form    │
   ship 1 → then 2 → maybe 3           └──────────────────────────────┘
```

**Channel 1 — Paste text.** Primary. User copies text from the screenshot using their OS,
taps Paste in yaccount. Works on every target platform. 0 MB.

**Channel 2 — iOS Shortcut.** Delivers the exact UX originally described. A distributed
Shortcut registered as an Action Extension for images:
`[Receive Images] → [Extract Text from Image] → [URL Encode] → [Open URL]`
pointing at `…/yaccount/?draft=<encoded>`. Uses Apple's native Vision OCR. 0 MB, no
backend, no models. One-time install friction, but Channel 1 works with no setup so nobody
is blocked.

**Channel 3 — Tesseract.js.** Deferred, not rejected. Cross-platform floor for users who
won't use OS OCR, and the only path that yields **bounding boxes** — which matter for
paper receipts, where column geometry (aligning `TOTAL` with the right-hand amount) is most
of the signal. Build only if Channels 1–2 prove insufficient.

**Channel 4 — BYO-key cloud vision LLM.** Opt-in escape hatch for genuinely novel layouts.
Explicitly off the default path: the image leaves the device, which contradicts local-first.

---

## 5. Why these tools, and what was discarded

### Chosen

| Choice | Why |
|---|---|
| **OS-native OCR via clipboard** | Free, zero bytes, best-in-class accuracy, universal, no maintenance |
| **iOS Shortcuts** | Only viable route to a share-sheet UX on iOS; native Vision quality; 0 MB |
| **Deterministic parser (own code)** | Input is templated machine-rendered text; regex + proximity scoring gets ~95%; verifiable; no download |
| **Vendor→category from existing history** | Training data already in IndexedDB; 0 MB; personalises immediately |
| **Tesseract.js** *(if needed)* | Best-in-class for clean printed text; smallest per-language footprint; built-in IndexedDB asset caching |

### Discarded

| Rejected | Reason |
|---|---|
| **Web Share Target API** | **Not implemented in WebKit** ([bug 194593](https://bugs.webkit.org/show_bug.cgi?id=194593), open since 2019). Would require building PWA manifest + service worker from scratch for Android-only benefit. This is why Channel 2 exists. |
| **Shape Detection API (`TextDetector`)** | Chrome-only behind an experimental flag; broken in Safari since iOS 18; WICG says text detection is not stable enough to standardise |
| **PaddleOCR / RapidOCR (ONNX)** | Better on scene text and CJK, but our input is *rendered screen text* — the easiest OCR case. Extra weight buys nothing. |
| **TrOCR / Donut / LayoutLM** | Hundreds of MB pre-quantization. Non-starter on A13. |
| **Gemma 3 270M in-browser** | Five independent reasons, see §8. Briefly: it is **text-only** (multimodality starts at 4B) so it does not solve the vision half at all; browser-ready ONNX `q4f16` is **273 MB** + 20 MB tokenizer; the fine-tuning data needed to make it useful *is the parser*; the non-WebGPU fallback is single-threaded WASM, i.e. unusable; and it **cannot be hosted on GitHub Pages** at any scale. |
| **EmbeddingGemma 300M** | 175 MB (`q4f16`). Same category error. |
| **Fine-tuned transformer NER** (DistilBERT / bert-base-NER / MobileBERT / DeBERTa-v3-xsmall) | 94–242 MB, and the accuracy evidence is against it at our data scale — see §8. |
| **WebLLM / MediaPipe LLM Web** | WebGPU-dependent; model sizes prohibitive; A13 + Safari's ~1.5 GB tab ceiling is uncomfortable |
| **Chrome Prompt API (Gemini Nano)** | Apple has announced nothing for WebKit; Mozilla non-committal. Desktop-Chrome-only. Useless for the iPhone 11 target. Use opportunistically if `window.ai` exists; never depend on it. |
| **Hosted OCR (Veryfi, Google Vision, Textract)** | Requires a backend or an exposed key; contradicts local-first |
| **Storing receipt images** | Spec §8 lists receipts/attachments as out of scope; would bloat Drive sync |

### Deferred (not rejected)

- **`model2vec` static embeddings** (`potion-base-8M`, ~30 MB fp32 / ~8 MB quantized). A
  *lookup table*, not a transformer — no forward pass, microseconds on an A13. The right
  tool for **cold-start vendor→category on unseen merchants**, and only that.
  **It cannot do field segmentation.** It maps a string to one vector; it has no sequence
  model, no context, no positional awareness. It answers *"is this like 'coffee shop'?"*,
  never *"which of these 14 lines is the vendor?"* — and because it is bag-of-tokens, it
  discards **character shape**, which is precisely the signal separating a transaction ID
  from a phone number from a total. Scope it to task B (§3) or not at all.
  Worth it only once the free history-based mapping is measured and found wanting.
- **Fine-tuned Gemma 3 270M.** Google markets it precisely for entity extraction on-device,
  and the instinct is aligned with where the industry is heading. It is the right idea on
  the **wrong platform**. If the deferred **M10 Capacitor native packaging** ever lands, a
  125 MB INT4 GGUF through a native runtime becomes reasonable — and we would also get
  Apple's Vision framework directly, collapsing the OCR problem entirely. Revisit then.

---

## 6. Fit with the existing codebase

This lands unusually cleanly. Verified against the current source:

- **`composeOp()`** (`src/features/ledger/compose.ts`) is already a pure `Draft → Op`
  function carrying the soft-sign confirm rule. The parser fills **form state**, not ops —
  submission flows through the existing path unchanged, so validation, dispatch, toast and
  row-flash all come free. The docs explicitly warn against a second copy of this logic.
- **`useComposeFields`** (`src/features/ledger/useComposeFields.ts`) needs only an optional
  set of initial values.
- **`ResponsiveSheet`** + the `quickAddAtom` pattern give the review UI with no new modal
  infrastructure.
- **`inbox_status: "pending"`** already exists on `TransactionSchema`, with pending rows
  excluded from all derivations, a `/inbox` route and `pendingCountAtom`.
  **Decided: not used in v1** — a scan opens the review sheet immediately and creates an
  ordinary `approved` transaction. The seam stays available, making **batch** scanning nearly
  free if it is ever wanted.
- **No DB migration.** No new fields, no new op types — a scanned entry is an ordinary
  `transaction.create`. Older clients and Drive sync need no changes at all.
- **Layer boundaries respected:** parser lives in `src/core/` (no React/Next imports),
  takes `today` as a parameter per convention (`src/features/clock.ts` supplies it).

### Two model gaps (both avoidable in v1)

- `ContainerSchema` has **no card last-4 field**, so "which account?" can't be inferred on
  first sight. *v1: skip it* — default to `defaultContainerIdAtom` as today.
- **No merchant→category mapping exists anywhere.** Greenfield. First few scans leave
  `category_id` null until history accumulates.

---

## 7. The parser — where the real work is

### Core principle

> **Do not classify the signal. Eliminate the noise; the signal is the residue.**

Noise is far more *regular* than signal. Transaction IDs, addresses, phone numbers, card
masks and timestamps all have rigid, recognizable shapes. Vendor names don't — which is
exactly why you identify them by **subtraction** rather than description. That asymmetry is
what makes the problem tractable without a model.

Worked example, messy receipt OCR — every line has a shape except one:

```
BLUE BOTTLE COFFEE          ← survives every filter        → VENDOR
1234 Main St                ← street pattern
San Francisco, CA 94102     ← city/state/ZIP pattern
(415) 555-0123              ← phone pattern
Order #A7F3-2291            ← ref-ID keyword + pattern
Server: Maria               ← role keyword
07/25/2026  2:34 PM         ← date + time                  → DATE
Latte              5.50     ← line item (text + money, same line)
Croissant          4.25     ← line item
Subtotal           9.75     ← negative keyword
Tax                0.85     ← negative keyword
Tip                2.00     ← negative keyword
TOTAL             12.60     ← positive keyword             → AMOUNT
VISA ****1234               ← card mask
Auth: 004521                ← ref-ID keyword
Thank you!                  ← pleasantry
```

Requiring `\.\d{2}` on amount candidates alone eliminates `1234`, `94102`, `0123` and
`004521`. Of the six survivors, `TOTAL` is a positive keyword while `subtotal`/`tax`/`tip`
are negatives — and then the decisive check: **`9.75 + 0.85 + 2.00 == 12.60`.**
Self-validating arithmetic, not a guess.

**Notification screenshots are far easier than this.** They are fixed strings with slots.
~20 templates cover ~95% of what anyone sees, and any one person only ever sees 2–4 of them
— because they have 2–4 cards.

**The `notes` field dissolves the rest.** The full raw text is preserved verbatim, always.
Transaction IDs, store locations and auth codes are never lost, so they never need to be
*classified* — only not-mistaken-for-vendor, which the noise filters already handle.

### Proposed layout under `src/core/scan/`:

| File | Responsibility |
|---|---|
| `types.ts` | `ParsedDraft`, per-field confidence, `ScanResult` |
| `normalize.ts` | Whitespace, currency glyphs, OCR confusions (`O/0`, `l/1`) — **numeric contexts only** |
| `features.ts` | Shape-feature extraction — **the swappable seam** (§8) |
| `weights.ts` | Scoring coefficients. Hand-tuned in v1; **fitted** later, same features. |
| `issuers.ts` | Issuer template table, as **data not code**. 10 seeded issuers in two tiers — `verified` (TD, CIBC; fixture-backed, may auto-fill) and `provisional` (the rest; fully functional but confidence-capped below auto-fill). Handoff §3. |
| `amount.ts` | Candidate extraction + keyword-proximity scoring |
| `date.ts` | Candidate extraction; `today` passed in |
| `vendor.ts` | Merchant extraction + descriptor cleanup |
| `currency.ts` | Non-USD guard |
| `parse.ts` | Orchestrator |
| `categorize.ts` | vendor → `category_id`. **Naive Bayes over the user's own history** (§9) — generalizes to unseen descriptors, trains in ms, a few KB. |

Four things that make this non-trivial, and the mitigations:

1. **Multiple amounts** (subtotal / tax / tip / total / cash tendered). Biggest-number is
   wrong. → Keyword-proximity scoring, plus a `subtotal + tax ≈ candidate` sanity check.
2. **Two entities in one string.** *"Chase: You made a $6.75 transaction with BLUE BOTTLE
   COFFEE #423."* Naive parsers pick the bank. → Issuer table recognises **and excludes**
   the bank.
3. **Processor descriptor noise**, mangled in *standardised* ways: `SQ *`, `TST*`,
   `PAYPAL *`, `AMZN Mktp US*…`. → ~20-row cleanup table. Cheap, high polish.
4. **Currency. Decided: the ledger is CAD.** No currency setting, no FX, no conversion —
   `formatCents()` hardcodes `$` and stays that way. One small guard remains: bare `$` passes
   as CAD, but an **explicitly marked non-CAD** amount (`USD 25.00`, `€25.00`) fills without
   auto-accepting. Canadian cards get USD-billed charges routinely (travel, US subscriptions)
   and the alerts mark them; importing at face value is off by the exchange rate, silently.
   The guard is a regex plus a confidence cap — no rate lookup. Full rule in handoff §3.

### Auto-fill expectations

| Field | Source | Confidence |
|---|---|---|
| `amount` | Scored candidates | High (notifications) / Medium (receipts) |
| `date` | Candidates, else today | High |
| `vendor_source` | Merchant token post-cleanup | Medium-high |
| `category_id` | History lookup | High for repeats, null for new |
| sign | Verb detection (charged/debited vs refund/credited) | High — feeds the **existing** unusual-sign confirm rule |
| `notes` | Raw extracted text, verbatim | Always — free provenance and recovery |
| `container_id` | *v1: not inferred* | — |

**UI rule:** high-confidence fields fill silently; low-confidence fields fill but are
flagged **and focus lands on the first one**, so the user's thumb starts where the doubt
is; unresolved fields stay empty rather than guessing. Raw text always goes to `notes`, so
a bad parse is always recoverable by hand.

---

## 8. Should we train a classifier? — model selection

**Yes — but a linear model over hand-crafted features, not a fine-tuned transformer.**

### The decisive evidence

On **ICDAR SROIE** — the standard public receipt-extraction benchmark, 973 receipts
(626 train / 347 test), entities `company / date / address / total`, i.e. almost exactly our
field set — a fine-tuned **LayoutLM** trained on the dataset alone scores
**31.5% accuracy / 28.9% F1**.

Except on **DATE: 90.4%**.

That is the whole argument in one data point. The **shape-driven** field works; the semantic
fields collapse — using a purpose-built *document* transformer with layout awareness, on
~20× more data than we will realistically produce. Literature also shows synthetic
augmentation lifting SROIE accuracy ~30%, which tells you the bottleneck is data volume, and
we have the least of anyone.

### Options, measured

| Approach | Browser cost | Verdict |
|---|---|---|
| **Logistic regression over ~40 shape features** | **~2–5 KB** JSON, no runtime | ✅ **Recommended** |
| Linear-chain CRF + Viterbi | ~10–50 KB (~50 lines of TS) | ✅ If line-order dependency proves to matter |
| Gradient-boosted trees | ~100 KB–1 MB | ⚠️ Only if linear plateaus |
| `Xenova/all-MiniLM-L6-v2` `int8` | 23 MB | ⚠️ Similarity only — cannot segment |
| `prajjwal1/bert-tiny` fine-tuned | ~17 MB fp32 / ~5 MB int8 | ⚠️ Too weak to justify an ONNX runtime |
| `google/electra-small-discriminator` | 54 MB | ❌ |
| `Xenova/bert-base-NER` `q4f16` | 94 MB | ❌ |
| DistilBERT NER `int8` | 135 MB | ❌ |
| `google/mobilebert-uncased` | 147 MB | ❌ |
| `microsoft/deberta-v3-xsmall` | 242 MB | ❌ |

### Why the linear model wins, beyond size

1. **Data scale.** Our corpus will be 30–100 examples. Transformers want thousands. See the
   SROIE number above.
2. **The signal *is* the shape features.** Hand-crafting them *gives* the model the
   discriminative signal, instead of asking it to learn "phone numbers look like this" from
   30 examples.
3. **Inspectable.** You can read the weights and see why it misfired. In a ledger, that
   matters more than a percentage point.
4. **Online learning is one line.** Every user correction is a single SGD step against a
   linear model — local personalisation, no retraining pipeline, no backend. On-brand.

### The structural payoff

**The rules layer *is* the feature extractor.** Hand-tuned weights (`+3 for keyword
adjacency`) are replaced by *learned* weights over the identical features. Same code path,
same tests, no architectural change — swap `weights.ts` for a fitted file when the corpus is
ready.

So v1 is not scaffolding that gets thrown away. It is the model's feature pipeline, running
with hand-set coefficients.

### Why not Gemma 3 270M specifically

Five reasons, any one of which is disqualifying on this platform:

1. **Text-only.** Gemma 3 270M and 1B are text-only; multimodality starts at 4B. It cannot
   look at the screenshot — it only post-processes text some *other* OCR engine produced. So
   it does nothing for the genuinely hard case (receipt layout), and its value is confined to
   the case regex already handles at ~95%.
2. **The fine-tuning data catch-22.** It is built to be fine-tuned, not used zero-shot. The
   labelled corpus needed is bank-notification text with span annotations — scarce and
   personal, so realistically synthesised from templates. **But if you can write a generator
   that produces realistic notifications, you have already written the parser.** The training
   data *is* the extraction rules.
3. **The WASM fallback is fatal, not degraded.** WebGPU needs iOS 26; many iPhone 11 users
   are on older iOS. They fall back to WASM — and with no COOP/COEP on Pages, that is
   **single-threaded** inference of a 270M-param transformer. Unusable, silently, for exactly
   the audience named as the constraint.
4. **Unhostable on the deployment target.** GitHub Pages: **1 GB site limit**, **100 GB/month
   soft bandwidth**. 273 MB is 27% of the entire site budget, and 100 GB ÷ 273 MB ≈ **366
   cold loads/month**. Offloading to a CDN adds a third-party runtime dependency to an app
   whose thesis is local-first.
5. **Proportion.** yaccount ships in a few hundred KB. The model is ~1000× the application.

**When this reverses:** if **M10 Capacitor native packaging** lands — bundled weights, no
cellular download, no WebGPU dependency, no Safari memory ceiling, and Apple's Vision
framework available directly. Or if the parser turns out to face a genuine long tail of
formats that hand-written templates can't absorb. Neither is known today, and shipping
Phase 1 is how we find out.

### Free bootstrap

**ICDAR SROIE** — 973 labelled receipts, `company / date / address / total`, publicly
available. A legitimate augmentation source for the receipt half if the local corpus proves
too thin.

---

## 9. Prior art — 40 years of this problem

This is not new tech. Document capture has been a production industry since the early 1990s,
and transaction enrichment since the 2000s. The research below is mostly *confirmation* that
the proposed design is the industry-standard one — plus **one significant miss**.

### The lineage

| Era | Technique | What we inherit |
|---|---|---|
| 1990s–2000s | **Zonal OCR** — fixed pixel regions per template (Kofax Capture, ReadSoft) | Too brittle; skipped |
| 1990s–2010s | **Anchor-keyword extraction** — find `"Total"` / `"Inv #"`, take the value in a known spatial relation (ABBYY FlexiLayout) | **This *is* our keyword-proximity scoring.** 30 years of production validation. |
| 1997 | **Wrapper induction** (WIEN, Kushmerick) — learn extraction rules from labelled examples | The `features.ts` / `weights.ts` upgrade path (§8) has a name in the literature |
| 2000s–2018 | **CRF / HMM sequence labelling** | The §8 fallback if line-order dependency matters |
| 1997– | **OFX / QFX / QIF / CSV export** | **The miss. See below.** |
| 2010s– | **Merchant descriptor normalization** (Plaid, Spade, Ntropy) | Direct validation of our vendor pipeline |
| 2020s– | **Vision LLM + deterministic validation + confidence gates** | Where the industry is now — note it *kept* the deterministic layer |

### Finding 1 — the enrichment industry does exactly what we proposed

Published description of how transaction-enrichment APIs work:

> *"The API **tokenizes the descriptor, strips payment-processor noise** (`SQ*`, `TST*`,
> `PAY*`, `*PMT WA`, store numbers), **matches the residue** against a merchant index, and
> returns the brand record."*

That is tokenize → strip noise → match residue — **identical** to §7's "eliminate the noise,
the signal is the residue." Plaid Enrich, Spade (sub-50 ms P99 at card-authorization time)
and Ntropy are built on it. This is the settled architecture for this exact problem, and it
runs at card-swipe latency, which tells you it is not compute-bound.

Note also what it is *not*: no LLM in the hot path.

### Finding 2 — the biggest miss: **file import**

The pre-LLM answer to "get transactions into a personal finance app" was never OCR. It was
**OFX** — created 1997 by Microsoft, Intuit and CheckFree — plus QFX, QIF and CSV. Every
retail bank still offers statement export in at least one of these.

Compared with scanning a screenshot, a downloaded statement file is:

| | File import | Screenshot scan |
|---|---|---|
| Amount / date accuracy | **100% — structured** | ~90–95% |
| Coverage | **Every transaction** | Only ones you noticed |
| OCR error surface | **None** | Real |
| Effort per transaction | **Near zero (batch)** | One interaction each |
| Immediacy | ❌ Days later | ✅ At point of sale |
| Merchant name quality | ❌ Raw descriptor (`SQ *BLUE BOTTLE 8`) | ✅ Often pre-cleaned by the issuer |

They are **complementary, not competing**: import gives completeness and accuracy; scanning
gives immediacy. Most mature finance apps ship both.

**Critically, the parser is shared.** OFX/CSV hands you a raw descriptor and an amount — you
still need merchant normalization, sign resolution and categorization. So §7's work is not
scan-specific; **it is the ingestion engine for both channels.** That materially raises its
value and lowers the risk of building it.

yaccount already has the UI seam: `DataPanel.tsx` has a working file picker
(`<input type="file">` → `validateExport` → `importDataAtom`). Extending it to CSV/OFX is a
smaller change than the scan channel.

> **Recommendation: add file import to the roadmap, and consider it *ahead of* Tesseract.**
> It is more accurate, more complete, and cheaper to build than any OCR path.

### Finding 3 — what to steal from production practice

- **Confidence thresholds.** Industry convention in document capture: **auto-accept ≥ 0.95,
  human review ≥ 0.65, reject below.** Use these as the starting calibration for §7's margin
  gates rather than inventing numbers.
- **Straight-through-processing rate as the metric.** AP teams reach **70–85% STP** within a
  quarter. That is the honest bar for "good," not 99%.
- **Shadow mode.** Standard practice: run the extractor silently against real documents for
  ~2 weeks, measure, *then* enable. Directly applicable — the parser can run against the
  fixture corpus (and later against imported statements) with zero user-facing risk.
- **Naive Bayes for categorization.** The classic pre-LLM approach to transaction
  categorization, and a strict upgrade over §7's exact-match lookup: it generalizes to unseen
  descriptors via token evidence, trains on the user's own history in milliseconds, and is a
  few KB. **This should replace the exact-match plan for `categorize.ts`.**

### Finding 4 — evaluated and set aside

- **QR codes on receipts.** Mandatory and *structured* in **Portugal** (ATCUD + QR v1.0.4:
  issuer NIF, date, VAT totals per rate, hash), **India** (GST — IRN plus JWT-signed JSON),
  **Saudi Arabia** (TLV); optional in Italy. **Not mandatory in US/Canada**, so near-zero
  value for the primary user today. Cost is genuinely tiny though — `qr-scanner` is
  **~16 KB gzipped**, dropping to ~5.6 KB where native `BarcodeDetector` exists (not Safari).
  *Verdict: park it; revisit if regulation arrives or the user travels.*
- **schema.org / JSON-LD email receipts.** Gmail parses `Order` / `Invoice` markup, and many
  e-commerce receipts carry perfect structured data. But harvesting it needs mail access.
  yaccount already holds a Google OAuth token for Drive, so a Gmail read scope is
  *technically* reachable — and that is a large privacy and trust expansion for a local-first
  app. *Verdict: technically attractive, deliberately not recommended.*
- **Digital receipt standards** — ARTS Digital Receipt v2, CEN/TR 16931-11-1:2026 e-Receipt
  syntaxes, ReceiptHero. The industry is trying to fix this at source. Fragmented POS is the
  blocker. *Verdict: watch, don't build.*
- **Open merchant gazetteer.** Searched; there isn't one. Merchant-descriptor indices are the
  proprietary asset of the enrichment vendors (and the subject of several Mastercard/Visa
  patents). Open geographic gazetteers (Who's on First, Nominatim, OpenAddresses) index
  *places*, not descriptors. **This validates building the gazetteer from the user's own
  history** — there is no shortcut to buy.

### Finding 5 — the honest risk, named

The classical literature is explicit about how this approach fails: hand-written wrappers
suffer **"brittleness when templates evolve."** A bank changes its notification wording and
the rule silently stops matching.

Mitigations, both already in the plan:
1. **Issuer templates as data, not code** — so a format change is a table edit.
2. **Wrapper induction** — learn the weights from labelled examples instead of hand-setting
   them (§8), which degrades gracefully instead of snapping.

And the generic fallback always holds: if no issuer template matches, the candidate-scoring
path still runs. Templates are a fast path, never a dependency.

---

## 10. Phasing

| Phase | Scope | Bundle cost |
|---|---|---|
| **0** | **Spike — measure extraction accuracy against the corpus. Gate: >90% amount on notifications.** | **0 KB** |
| **1** | `src/core/scan/` parser + review sheet with grounding | **0 KB** |
| **2** | `?draft=` URL handler + iOS Shortcut (**primary channel**) + paste (fallback) | **0 KB** |
| **3** | Naive-Bayes vendor→category over own history | **0 KB** |
| **4** | **CSV / OFX statement import** (reuses the same parser — §9) | **~0 KB** |
| **5** | Tesseract.js image channel (lazy, tuned) | ~5 MB, on demand |
| **6** | *Optional* BYO-key vision LLM | 0 KB |

Phases 0–4 deliver most of the feature at none of the risk, and **none of them grow the
bundle**. Per HANDOFF working style: one scoped change per branch, failing test first.

Phase 0 is a hard gate — if extraction can't clear 90% on notifications, the approach is
wrong and should be abandoned cheaply. Phase 4 moved ahead of Tesseract on the strength of
§9: statement import is more accurate, more complete, and cheaper to build than any OCR path,
and it shares the §7 parser.

### If Phase 5 happens — mandatory Tesseract tuning

Defaults download **15.3 MB**; a tuned config downloads **~5 MB**:

| Asset | Size |
|---|---|
| `tesseract-core-simd-lstm.wasm` (LSTM-only) | 2.87 MB |
| `eng.traineddata.gz` — `4.0.0_fast` | 1.98 MB |
| `tesseract.min.js` + worker | ~0.19 MB |
| *(vs. default `4.0.0` traineddata)* | *10.92 MB* |

Plus: **one long-lived reused worker** (per-job workers are the documented #1 mobile crash
cause); downscale to ~1600px before recognition (iOS 15+ canvas-memory limits); lazy-load
only on user action, never on boot; explicit "~5 MB one-time download" consent.

> ⚠️ **GitHub Pages cannot set COOP/COEP headers**, so `SharedArrayBuffer` is unavailable
> and WASM runs **single-threaded — documented as 3–4× slower**. This is silent; inference
> still works. It compounds against every heavier option and is a large part of why they
> were discarded.

---

## 11. Risks

| Risk | Mitigation |
|---|---|
| **PWA storage split.** If a manifest with `display: standalone` is ever added, a Shortcut's `Open URL` lands in **Safari**, potentially a different storage context from the home-screen app — user sees an empty ledger. | yaccount has **no manifest today**, so no split exists. **Verify on-device before adding one.** The `webapp://` scheme is a reported workaround. |
| Live Text fails on very dark screenshots | Known iOS issue. Note light-mode screenshots in help text; Channel 3 is the fallback. |
| URL length limits on `?draft=` | Compact payload, or have the Shortcut copy to clipboard and read on focus |
| Parser overfits to one bank | Issuer templates as **data**; "didn't parse right" path is just the normal edit form |
| Silent wrong entries | Never auto-commit — always a review step. `inbox_status: "pending"` available if batch scanning arrives. |
| Spec §8 conflict | §8 defers *"receipts and attachments"*. **Nothing is stored** — image read, text extracted, image discarded. Materially different from receipt management, but it is a documented decision and deserves an explicit spec amendment rather than quiet scope creep. |

---

## 12. Verification

- **Unit (vitest, colocated).** `src/core/scan/*.test.ts` against a fixture corpus of real
  notification strings — Apple Wallet, Apple Card, and the banks actually in use. TDD:
  failing test first, per HANDOFF.
- **Invariant test.** Every extracted `amount`/`date`/`vendor` must be a verbatim substring
  of the normalized source. This is the guardrail that keeps the money path honest.
- **Currency guard test.** Non-USD input must refuse, never coerce.
- **E2E (playwright, `e2e/critical-flows.spec.ts`).** Paste a known string → assert the
  QuickAdd form is prefilled → submit → assert the ledger row. Run in both `desktop` and
  `mobile` projects.
- **Manual, on an actual iPhone 11.** Screenshot → Live Text → paste → submit. Then the
  Shortcut round-trip, explicitly checking which storage context it lands in.

---

## 13. Recommendation

Two things, in this order.

**Reframe the parser as the ingestion engine, not a scan feature.** §9 established that
merchant normalization + field extraction is equally required by CSV/OFX statement import —
which is *more* accurate and *more* complete than scanning. Building it serves both channels,
which roughly doubles its value and halves its risk.

Then build **Phase 1**: the parser in `src/core/scan/`, a paste affordance, and a prefilled
QuickAdd sheet. Zero dependencies, zero bundle growth, fully unit-testable, and it works on
an iPhone 11 today. Then Phase 2 for the share-sheet UX.

Hold Tesseract and every model until Phases 1–3 are measured. The free rung may be most of
the win — and if it isn't, we will know exactly which subtask is failing and can spend
bytes precisely rather than speculatively.

Build `features.ts` / `weights.ts` as separate files from day one (§8). It costs nothing now
and turns the learned-weights upgrade into a constants swap instead of a rewrite.

**Execution detail lives in `yaccount-scan-handoff.md`** — corpus spec, label schema, build
order, and acceptance criteria.

---

## Sources

Platform OCR: [Apple Live Text](https://support.apple.com/en-us/120004) ·
[Windows 11 Snipping Tool text actions](https://www.xda-developers.com/extract-text-screenshots-snipping-tool-windows-11/) ·
[Android/Lens](https://techpp.com/2025/02/05/extract-text-from-image-on-android/)
Web platform: [WebKit bug 194593 — Web Share Target](https://bugs.webkit.org/show_bug.cgi?id=194593) ·
[Shape Detection API](https://developer.chrome.com/docs/capabilities/shape-detection) ·
[WICG text detection](https://wicg.github.io/shape-detection-api/text.html) ·
[Safari Shape Detection broken](https://developer.apple.com/forums/thread/767761) ·
[WebKit Async Clipboard](https://webkit.org/blog/10855/async-clipboard-api/) ·
[Shortcuts share sheet](https://support.apple.com/guide/shortcuts/input-types-apd7644168e1/ios) ·
[Extract Text from Image action](https://matthewcassinelli.com/actions/extract-text-from-image/) ·
[Opening installed web apps from Shortcuts](https://community.glideapps.com/t/ios-26-beta-opening-an-installed-web-app-with-an-open-url-action/82464)
OCR engines: [tesseract.js performance](https://github.com/naptha/tesseract.js/blob/master/docs/performance.md) ·
[tesseract.js #806 file sizes](https://github.com/naptha/tesseract.js/issues/806) ·
[tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) ·
[On-device OCR reviewed](https://lofttools.com/blog/on-device-ocr-reviewed/) ·
[RapidOCR](https://github.com/rapidai/rapidocr)
Models: [gemma-3-270m-it-ONNX](https://huggingface.co/onnx-community/gemma-3-270m-it-ONNX) ·
[embeddinggemma-300m-ONNX](https://huggingface.co/onnx-community/embeddinggemma-300m-ONNX) ·
[Gemma 3 270M announcement](https://developers.googleblog.com/en/introducing-gemma-3-270m/) ·
[model2vec](https://github.com/MinishLab/model2vec) ·
[potion-base-8M](https://huggingface.co/minishlab/potion-base-8M) ·
[Chrome Prompt API](https://developer.chrome.com/docs/ai/prompt-api)
Runtime: [ONNX Runtime Web performance](https://onnxruntime.ai/docs/tutorials/web/performance-diagnosis.html) ·
[WebGPU vs WASM benchmarks](https://www.sitepoint.com/webgpu-vs-webasm-transformers-js/) ·
[WebGPU in iOS 26](https://appdevelopermagazine.com/webgpu-in-ios-26/) ·
[GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
Classifier options (§8): [ICDAR SROIE](https://github.com/zzzDavid/ICDAR-2019-SROIE) ·
[SROIE on HF](https://huggingface.co/datasets/jsdnrs/ICDAR2019-SROIE) ·
[LayoutLMv3 receipt extraction results](https://www.researchgate.net/publication/396847177_Using_Transformer_Models_eg_LayoutLMv3_for_Structured_Receipt_Data_Extraction) ·
[ViBERTgrid BiLSTM-CRF](https://arxiv.org/pdf/2409.15004) ·
[bert-tiny](https://huggingface.co/prajjwal1/bert-tiny) ·
[MobileBERT](https://huggingface.co/google/mobilebert-uncased) ·
[all-MiniLM-L6-v2 (ONNX)](https://huggingface.co/Xenova/all-MiniLM-L6-v2) ·
[bert-base-NER (ONNX)](https://huggingface.co/Xenova/bert-base-NER) ·
[DeBERTa-v3-xsmall](https://huggingface.co/microsoft/deberta-v3-xsmall) ·
[gemma-3-270m (text-only)](https://huggingface.co/google/gemma-3-270m) ·
[sklearn-onnx](https://onnx.ai/sklearn-onnx/introduction.html)
Prior art (§9) — enrichment: [Plaid Enrich](https://plaid.com/products/enrich/) ·
[Ntropy on categorization](https://www.ntropy.com/blog/transaction-categorization) ·
[Transaction enrichment provider landscape](https://www.openbankingtracker.com/embedded-finance/category/transaction-enrichment) ·
[Context.dev transaction identification](https://www.context.dev/data/transaction-identification-api)
— capture history: [What is zonal OCR](https://www.lido.app/blog/what-is-zonal-ocr) ·
[ABBYY FlexiCapture vs Kofax](https://invoicedataextraction.com/blog/abbyy-flexicapture-vs-kofax-totalagility) ·
[Information Extraction: Methodologies and Applications (Tang et al.)](https://keg.cs.tsinghua.edu.cn/jietang/publications/Tang-et-al-Information_Extraction.pdf) ·
[Structured data extraction overview](https://www.emergentmind.com/topics/structured-data-extraction)
— file formats: [OFX standard](https://www.openbankingtracker.com/standards/ofx) ·
[CSV/QIF/OFX/QFX/MT940 import](https://help.wiz.money/en/articles/4440666-how-to-import-a-csv-qif-ofx-qfx-or-mt940-file-from-bank-or-other-application)
— HITL practice: [Confidence scores for document extraction](https://dev.to/iterationlayer/human-in-the-loop-using-confidence-scores-to-build-reliable-document-extraction-3pnb) ·
[ABBYY human-in-the-loop](https://www.abbyy.com/ai-document-processing/human-in-the-loop-verification/) ·
[HITL best practices](https://parseur.com/blog/hitl-best-practices)
— set aside: [Mandatory QR codes on invoices](https://www.bynn.com/resources/global-overview-of-mandatory-qr-codes-on-invoices-and-receipts) ·
[Portugal ATCUD/QR](https://www.storecove.com/blog/en/portuguese-invoice-qr-and-atcud-codes/) ·
[qr-scanner (16 KB gz)](https://github.com/nimiq/qr-scanner) ·
[Gmail schema.org markup](https://www.emailonacid.com/blog/article/email-development/schema-markup-gmail/) ·
[schema.org/Order](https://schema.org/Order) ·
[ARTS digital receipts standard](https://www.retailcustomerexperience.com/news/arts-announces-release-of-new-digital-receipts-standard/) ·
[CEN/TR 16931-11-1:2026 e-Receipt](https://standards.iteh.ai/catalog/standards/cen/b837b32e-2ff5-4a38-8231-1e6db0b3c102/cen-tr-16931-11-1-2026)
— parsers: [transaction-sms-parser](https://github.com/saurabhgupta050890/transaction-sms-parser)
