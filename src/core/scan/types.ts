import type { Cents } from "@/core/money";

/**
 * The ingestion engine's vocabulary — shared by the scan channel and, later, by
 * CSV/OFX statement import (research §9). Nothing here knows how the text
 * arrived: `parse()` takes a string and `today`, never a screenshot, a
 * clipboard or a file. Keep it that way.
 *
 * Pure types only. No React, no clock, no I/O.
 */

/** The fixed label set for per-line fixture annotation (handoff §2). */
export type LineLabel =
  | "VENDOR"
  | "TOTAL"
  | "SUBTOTAL"
  | "TAX"
  | "TIP"
  | "DATE"
  | "TIME"
  | "LINE_ITEM"
  | "ADDRESS"
  | "PHONE"
  | "REF_ID"
  | "CARD"
  | "ISSUER"
  | "NOISE";

export type ScanSource = "bank-notification" | "apple-wallet" | "receipt-photo";

/** How the text was lifted off the image. Divergence between the two is test data. */
export type ScanChannel = "os-ocr" | "tesseract";

/**
 * What the parser is expected to produce for one fixture — Track A in handoff
 * §2. `null` means "genuinely unextractable", which is a passing answer; it is
 * not the same as "the parser missed it".
 */
export type FixtureExpectation = {
  /** Signed cents. Outflow is negative, matching the ledger. */
  amount: Cents | null;
  /** ISO `YYYY-MM-DD`, resolved against the fixture's `today`. */
  date: string | null;
  /** The cleaned merchant name, post descriptor cleanup. */
  vendor: string | null;
  /**
   * Only set when the text explicitly marks a non-CAD amount. Absent means
   * bare — assumed CAD, which is the overwhelming majority (handoff §3).
   */
  currency?: string;
};

/** Track B — per-line labels. Optional, but it is the training set for §7. */
export type LabelledLine = {
  text: string;
  label: LineLabel;
};

/**
 * One redacted corpus entry. **Real vendors, amounts and dates are the signal
 * and belong here.** Card last-4, account numbers and auth codes do not — they
 * are replaced with fixed dummies (`1234`, `AUTH0000`) before the text leaves
 * the device. Screenshots are never committed.
 */
export type ScanFixture = {
  id: string;
  source: ScanSource;
  channel: ScanChannel;
  /** Anything that would otherwise be lost: "dark mode", "refund alert". */
  note?: string;
  /** The issuer's `IssuerTemplate.id`, or `null` for the unknown-bank fixtures. */
  issuer?: string | null;

  /** Verbatim extracted text, redacted. Line breaks preserved as captured. */
  raw: string;

  /**
   * The day the fixture is evaluated against, so `Today` / `Yesterday` resolve
   * deterministically. Passed into the parser — never read from the clock.
   */
  today: string;

  expect: FixtureExpectation;
  lines?: LabelledLine[];
};

/**
 * Confidence is the normalized score margin between the winner and the
 * runner-up, not a probability. Bands (handoff §3): ≥0.95 fills silently,
 * 0.65–0.95 fills and is flagged, <0.65 is left empty.
 */
export type FieldConfidence = {
  confidence: number;
  /**
   * The verbatim substring of the normalized input this value came from.
   * The invariant test asserts it really is one — that is what keeps the money
   * path honest, and what the review sheet highlights.
   */
  span: string | null;
  /** Why this value won, in a form the review sheet can show. */
  reason?: string;
};

export type ParsedField<T> = FieldConfidence & { value: T };

/**
 * The parser's output. It fills *form state* — `ComposeDraft` is built from
 * this by the feature layer, and submission goes through the existing
 * `composeOp()`. The parser never builds ops.
 */
export type ParsedDraft = {
  amount: ParsedField<Cents | null>;
  date: ParsedField<string | null>;
  vendor: ParsedField<string | null>;
  /** The matched issuer's id, if any. `null` means the generic fallback ran. */
  issuer: string | null;
  /**
   * Set only when the amount was explicitly marked as something other than
   * CAD. Present means never auto-accept (handoff §3).
   */
  foreignCurrency: string | null;
  /** The full raw text, verbatim. Always goes to `notes`; nothing is discarded. */
  raw: string;
  /** The normalized text every `span` above is a substring of. */
  normalized: string;
};
