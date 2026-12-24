import { hasArithmeticOperators, parseAmountExpression } from "@/core/arithmetic";
import { parseDollars } from "@/core/money";
import type { CategoryType } from "@/core/model";

export type Sign = "+" | "-";

export type AmountResolution =
  { ok: false; error: string } | { ok: true; signed: number; unusual: boolean };

/** Default direction for a category: expenses go out, income comes in (§5.4). */
export function defaultSign(type: CategoryType): Sign {
  return type === "expense" ? "-" : "+";
}

/**
 * Split a leading +/− off a plain amount string so the sign can live in a visible
 * control and the field can hold a plain magnitude. When the text contains an
 * arithmetic expression (e.g. `-10 + 25`), the leading sign stays in the expression.
 */
export function splitSign(input: string): { sign: Sign | null; rest: string } {
  const trimmed = input.trim();
  if (hasArithmeticOperators(trimmed)) return { sign: null, rest: trimmed };
  if (trimmed.startsWith("-")) return { sign: "-", rest: trimmed.slice(1).trim() };
  if (trimmed.startsWith("+")) return { sign: "+", rest: trimmed.slice(1).trim() };
  return { sign: null, rest: trimmed };
}

/**
 * Turn the user's amount (or arithmetic expression) + the chosen category type
 * into signed cents, applying the soft sign rule (§5.4 / §10 #13).
 *
 * For arithmetic expressions that evaluate to a negative value, the effective
 * sign flips (e.g. `10 - 25` on an expense flips `−` to `+` with magnitude $15).
 */
export function resolveAmount(
  input: string,
  type: CategoryType,
  sign?: Sign,
): AmountResolution {
  const trimmed = input.trim();
  if (hasArithmeticOperators(trimmed)) {
    let parsed: number;
    try {
      parsed = parseAmountExpression(trimmed);
    } catch {
      return { ok: false, error: "Enter a valid amount." };
    }
    if (parsed === 0) return { ok: false, error: "Amount can't be zero." };

    const baseSign: Sign = sign ?? defaultSign(type);
    const effective: Sign = parsed < 0 ? (baseSign === "-" ? "+" : "-") : baseSign;
    const magnitude = Math.abs(parsed);
    const signed = effective === "-" ? -magnitude : magnitude;
    return { ok: true, signed, unusual: effective !== defaultSign(type) };
  }

  const typed = splitSign(input);
  // One sign, at the front. "--10" used to resolve to -$10 and "+-10" to +$10.
  if (/^[-+]/.test(typed.rest)) return { ok: false, error: "Enter a valid amount." };
  let parsed: number;
  try {
    parsed = parseDollars(typed.rest);
  } catch {
    return { ok: false, error: "Enter a valid amount." };
  }
  if (parsed === 0) return { ok: false, error: "Amount can't be zero." };

  const effective: Sign = sign ?? typed.sign ?? defaultSign(type);
  const magnitude = Math.abs(parsed);
  const signed = effective === "-" ? -magnitude : magnitude;
  return { ok: true, signed, unusual: effective !== defaultSign(type) };
}
