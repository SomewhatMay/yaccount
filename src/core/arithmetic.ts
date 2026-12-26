import { cents, parseDollars, type Cents } from "./money";

type Token =
  | { type: "number"; value: number }
  | { type: "op"; value: "+" | "-" | "*" | "/" }
  | { type: "percent" }
  | { type: "lparen" }
  | { type: "rparen" };

/**
 * True when `input` contains an arithmetic operator, parentheses, or percent
 * sign (as opposed to a plain number or plain signed number like `-10.50`).
 */
export function hasArithmeticOperators(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  if (/[*/×÷()%]/.test(trimmed)) return true;
  const body = trimmed.replace(/^[+\-−]\s*/, "");
  return /[+\-−]/.test(body);
}

function tokenize(input: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "+") {
      tokens.push({ type: "op", value: "+" });
      i += 1;
      continue;
    }
    if (ch === "-" || ch === "−") {
      tokens.push({ type: "op", value: "-" });
      i += 1;
      continue;
    }
    if (ch === "*" || ch === "×") {
      tokens.push({ type: "op", value: "*" });
      i += 1;
      continue;
    }
    if (ch === "/" || ch === "÷") {
      tokens.push({ type: "op", value: "/" });
      i += 1;
      continue;
    }
    if (ch === "%") {
      tokens.push({ type: "percent" });
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen" });
      i += 1;
      continue;
    }
    if (ch === "$" || ch === "." || (ch >= "0" && ch <= "9")) {
      const slice = input.slice(i);
      const match = /^\$?(?:(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d*))?|\.(\d+))/.exec(slice);
      if (!match) return null;
      const raw = match[0].replace(/[$,]/g, "");
      const value = Number(raw);
      if (!Number.isFinite(value)) return null;
      tokens.push({ type: "number", value });
      i += match[0].length;
      continue;
    }
    return null;
  }

  return tokens;
}

interface TermValue {
  value: number;
  isPercent: boolean;
}

/**
 * Pure recursive-descent arithmetic evaluator (no `eval`).
 * Supports `+`, `-`, `*`, `/` (`×`/`÷`/`−`), parentheses, decimals, unary `+`/`-`,
 * standard PEMDAS precedence, and percentages:
 *   - `A + B%` → `A * (1 + B / 100)`
 *   - `A - B%` → `A * (1 - B / 100)`
 *   - `A * B%` → `A * (B / 100)`
 *   - `A / B%` → `A / (B / 100)`
 *   - `B%`     → `B / 100`
 * Returns `null` for malformed expressions, division by zero, or non-finite results.
 */
export function evaluateArithmetic(input: string): number | null {
  const tokens = tokenize(input);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const next = (): Token | undefined => tokens[pos++];

  function parsePrimary(): number | null {
    const tok = peek();
    if (!tok) return null;
    if (tok.type === "number") {
      next();
      return tok.value;
    }
    if (tok.type === "lparen") {
      next();
      const inner = parseExpr();
      if (inner === null) return null;
      const close = next();
      if (!close || close.type !== "rparen") return null;
      return inner;
    }
    return null;
  }

  function parseFactor(): TermValue | null {
    let sign = 1;
    const tok = peek();
    if (tok?.type === "op" && (tok.value === "+" || tok.value === "-")) {
      next();
      sign = tok.value === "-" ? -1 : 1;
    }

    const base = parsePrimary();
    if (base === null) return null;

    let isPercent = false;
    if (peek()?.type === "percent") {
      next();
      isPercent = true;
    }

    return { value: sign * base, isPercent };
  }

  function parseTerm(): TermValue | null {
    const left = parseFactor();
    if (!left) return null;

    const tok = peek();
    if (tok?.type !== "op" || (tok.value !== "*" && tok.value !== "/")) {
      return left;
    }

    let acc = left.isPercent ? left.value / 100 : left.value;
    while (true) {
      const opTok = peek();
      if (opTok?.type !== "op" || (opTok.value !== "*" && opTok.value !== "/")) break;
      next();
      const right = parseFactor();
      if (!right) return null;
      const rightVal = right.isPercent ? right.value / 100 : right.value;
      if (opTok.value === "*") {
        acc *= rightVal;
      } else {
        if (rightVal === 0) return null;
        acc /= rightVal;
      }
      if (!Number.isFinite(acc)) return null;
    }
    return { value: acc, isPercent: false };
  }

  function parseExpr(): number | null {
    const first = parseTerm();
    if (!first) return null;
    let acc = first.isPercent ? first.value / 100 : first.value;

    while (true) {
      const opTok = peek();
      if (opTok?.type !== "op" || (opTok.value !== "+" && opTok.value !== "-")) break;
      next();
      const right = parseTerm();
      if (!right) return null;
      if (right.isPercent) {
        acc =
          opTok.value === "+"
            ? acc * (1 + right.value / 100)
            : acc * (1 - right.value / 100);
      } else {
        acc = opTok.value === "+" ? acc + right.value : acc - right.value;
      }
      if (!Number.isFinite(acc)) return null;
    }
    return acc;
  }

  const result = parseExpr();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return result === 0 ? 0 : result;
}

/** Round a finite dollar number half-up (away from zero) to safe integer cents. */
export function roundDollarsToCents(dollars: number): Cents {
  if (!Number.isFinite(dollars)) {
    throw new Error(`amount must be finite, got ${dollars}`);
  }
  const scaled = Math.abs(dollars) * 100;
  if (!Number.isFinite(scaled) || scaled > Number.MAX_SAFE_INTEGER) {
    throw new Error(`amount exceeds safe integer cents: ${dollars}`);
  }
  // Normalize binary float representation (e.g. 1.005 * 100 = 100.49999999999999 → 100.5)
  const normalized = Number(scaled.toPrecision(12));
  const magnitude = Math.floor(normalized + 0.5);
  if (magnitude === 0) return 0;
  return cents(dollars < 0 ? -magnitude : magnitude);
}

/**
 * Parse a plain dollar string or an arithmetic expression into integer cents.
 * Delegates plain inputs directly to `parseDollars` for exact string math.
 */
export function parseAmountExpression(input: string): Cents {
  if (!hasArithmeticOperators(input)) {
    const normalized = input
      .trim()
      .replace(/^\+\s*/, "")
      .replace(/^[-−]\s*/, "-");
    return parseDollars(normalized);
  }
  const evaluated = evaluateArithmetic(input);
  if (evaluated === null) {
    throw new Error(`invalid money expression: "${input}"`);
  }
  return roundDollarsToCents(evaluated);
}
