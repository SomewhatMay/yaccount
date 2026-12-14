# Scan fixture corpus

Real, redacted notification text. This is the measurement set for the handoff §0 gate.

## Rules

- **Never commit screenshots or photos.** Only extracted text. `scan-corpus/` at the repo
  root is gitignored for keeping the images locally.
- **Redact** card last-4 → `1234`, account numbers → `1234`, auth/reference codes →
  `AUTH0000`. Keep the surrounding wording exactly as it appeared.
- **Do not redact vendors, amounts or dates.** They are the signal.
- **Never invent a fixture.** A synthesized example tests the author's imagination.

## Target counts (handoff §2)

| Bucket                         | Count       |
| ------------------------------ | ----------- |
| TD notifications               | 10–15       |
| CIBC notifications             | 10–15       |
| Apple Wallet / Apple Card      | 0–5         |
| One unknown issuer             | 1–2         |
| Edge cases                     | 5           |
| Receipt photos (not gated)     | 3–5         |

Edge cases: a refund/credit, a foreign-currency charge, a $0 amount, a very long merchant
name, a transfer between own accounts. Include both light and dark mode captures — Live Text
underperforms on dark screenshots, and that divergence is itself test data.

## Format

One file per issuer, e.g. `td.ts`, exporting an array. Register it in `index.ts`.

```ts
import type { ScanFixture } from "@/core/scan/types";

export const td: ScanFixture[] = [
  {
    id: "td-01",
    source: "bank-notification",
    channel: "os-ocr",
    note: "dark mode",
    issuer: "td",

    raw: `TD
A purchase of $91.46 was made on your card ending in 1234 at SAFEWAY #4021.`,

    // The day the fixture is evaluated against, so "Today"/"Yesterday" resolve
    // deterministically. The parser never reads a clock.
    today: "2026-07-25",

    // Track A — what the parser must produce.
    expect: {
      amount: -9146, // signed cents; null if genuinely unextractable
      date: "2026-07-25",
      vendor: "Safeway",
    },

    // Track B — per-line labels. Optional, strongly encouraged: free to record
    // now, and it is the training set for the learned-weights upgrade (§7).
    lines: [
      { text: "TD", label: "ISSUER" },
      {
        text: "A purchase of $91.46 was made on your card ending in 1234 at SAFEWAY #4021.",
        label: "TOTAL",
      },
    ],
  },
];
```

Label set, fixed — do not extend without updating the parser:
`VENDOR` · `TOTAL` · `SUBTOTAL` · `TAX` · `TIP` · `DATE` · `TIME` · `LINE_ITEM` · `ADDRESS` ·
`PHONE` · `REF_ID` · `CARD` · `ISSUER` · `NOISE`
