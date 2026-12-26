"use client";

import { useMemo, useRef, useState } from "react";
import {
  evaluateArithmetic,
  hasArithmeticOperators,
  roundDollarsToCents,
} from "@/core/arithmetic";
import { formatCents, type Cents } from "@/core/money";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

const OPERATORS: { label: string; insert: string | "="; ariaLabel: string }[] = [
  { label: "+", insert: "+", ariaLabel: "Plus" },
  { label: "−", insert: "-", ariaLabel: "Minus" },
  { label: "×", insert: "×", ariaLabel: "Multiply" },
  { label: "÷", insert: "÷", ariaLabel: "Divide" },
  { label: "%", insert: "%", ariaLabel: "Percent" },
  { label: "(", insert: "(", ariaLabel: "Open parenthesis" },
  { label: ")", insert: ")", ariaLabel: "Close parenthesis" },
  { label: "=", insert: "=", ariaLabel: "Evaluate expression" },
];

export interface AmountInputProps extends Omit<
  React.ComponentProps<typeof Input>,
  "value" | "onChange" | "type" | "prefix"
> {
  value: string;
  onValueChange: (next: string) => void;
  /**
   * When provided (signed fields with SignToggle), an expression evaluating to
   * a negative value calls this callback and commits the positive magnitude.
   */
  onNegativeResult?: () => void;
  /** Allow committing a negative evaluated result (e.g. reported balance / floor). */
  allowNegative?: boolean;
  /** Alignment for the live preview and operator accessory strip. */
  align?: "left" | "center" | "right";
  /** Optional className for the outer wrapper. */
  wrapperClassName?: string;
  /** Optional leading element rendered inline with the input (e.g. SignToggle + `$`). */
  prefix?: React.ReactNode;
  /** Optional className for the row holding `prefix` + `<Input>`. */
  inputRowClassName?: string;
}

/**
 * Shared money input with live arithmetic evaluation (`+ − × ÷ % ( )`),
 * quiet `= $X.XX` preview while typing an expression, and a slim focus-triggered
 * operator accessory strip so mobile/iOS users keep `inputMode="decimal"`.
 */
export function AmountInput({
  value,
  onValueChange,
  onNegativeResult,
  allowNegative = false,
  align = "left",
  wrapperClassName,
  prefix,
  inputRowClassName,
  className,
  onFocus,
  onBlur,
  onKeyDown,
  ...props
}: AmountInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  const hasOps = hasArithmeticOperators(value);
  const previewCents = useMemo<Cents | null>(() => {
    if (!hasOps) return null;
    const evaluated = evaluateArithmetic(value);
    if (evaluated === null) return null;
    try {
      return roundDollarsToCents(evaluated);
    } catch {
      return null;
    }
  }, [hasOps, value]);

  function commitExpression(): boolean {
    if (!hasArithmeticOperators(value)) return false;
    const evaluated = evaluateArithmetic(value);
    if (evaluated === null) return false;
    let resultCents: Cents;
    try {
      resultCents = roundDollarsToCents(evaluated);
    } catch {
      return false;
    }
    const magnitudeStr = (Math.abs(resultCents) / 100).toFixed(2);
    if (resultCents < 0) {
      if (onNegativeResult) {
        onNegativeResult();
        onValueChange(magnitudeStr);
        return true;
      }
      if (!allowNegative) {
        // Leave the negative expression intact so form validation reports an inline error.
        return false;
      }
      onValueChange(`-${magnitudeStr}`);
      return true;
    }
    onValueChange(magnitudeStr);
    return true;
  }

  function insertToken(token: string) {
    const el = inputRef.current;
    if (!el) {
      onValueChange(value + token);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    onValueChange(next);
    const nextPos = start + token.length;
    requestAnimationFrame(() => {
      if (document.activeElement === el) {
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  }

  const inputEl = (
    <Input
      ref={inputRef}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
      inputMode="decimal"
      className={cn("tnum font-mono", className)}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        commitExpression();
        setFocused(false);
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === "=") {
          e.preventDefault();
          commitExpression();
        } else if (e.key === "Enter" && commitExpression()) {
          e.preventDefault();
        }
        onKeyDown?.(e);
      }}
      {...props}
    />
  );

  return (
    <div className={cn("min-w-0", wrapperClassName)}>
      {prefix ? (
        <div className={cn("flex items-center", inputRowClassName)}>
          {prefix}
          {inputEl}
        </div>
      ) : (
        inputEl
      )}

      {previewCents !== null && (
        <p
          data-testid="amount-preview"
          className={cn(
            "text-muted-foreground tnum mt-1 font-mono text-xs",
            align === "center" && "text-center",
            align === "right" && "text-right",
          )}
        >
          = {formatCents(previewCents)}
        </p>
      )}

      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-[var(--dur-2)] ease-[var(--ease-register)] motion-reduce:transition-none",
          focused
            ? "grid-rows-[1fr] opacity-100"
            : "pointer-events-none grid-rows-[0fr] opacity-0",
        )}
        aria-hidden={!focused}
      >
        <div className="overflow-hidden">
          <div
            role="toolbar"
            aria-label="Arithmetic operators"
            className={cn(
              "flex flex-wrap items-center gap-1 pt-1.5",
              align === "center" && "justify-center",
              align === "right" && "justify-end",
            )}
          >
            {OPERATORS.map((op) => (
              <button
                key={op.label}
                type="button"
                tabIndex={focused ? 0 : -1}
                aria-label={op.ariaLabel}
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (op.insert === "=") {
                    commitExpression();
                  } else {
                    insertToken(op.insert);
                  }
                }}
                className={cn(
                  "border-input bg-surface-sunken/80 hover:bg-accent hover:text-foreground text-muted-foreground flex h-7 min-w-7 items-center justify-center rounded-md border px-1.5 font-mono text-xs font-medium transition-colors duration-[var(--dur-1)] select-none",
                  op.insert === "=" && "text-primary border-primary/40",
                )}
              >
                {op.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
