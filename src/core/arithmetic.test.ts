import { describe, expect, it } from "vitest";
import {
  evaluateArithmetic,
  hasArithmeticOperators,
  parseAmountExpression,
} from "./arithmetic";

describe("hasArithmeticOperators", () => {
  it("is false for plain numbers and plain signed numbers", () => {
    for (const plain of ["", "0", "12.34", "$1,234.56", "-10", "+10", "-0.50"]) {
      expect(hasArithmeticOperators(plain), plain).toBe(false);
    }
  });

  it("is true when an arithmetic operator, parenthesis, or percent is present", () => {
    for (const expr of [
      "10 + 5",
      "10 - 5",
      "10 * 2",
      "10 × 2",
      "10 / 2",
      "10 ÷ 2",
      "100 + 13%",
      "15%",
      "(10 + 2)",
      "-10 + 25",
    ]) {
      expect(hasArithmeticOperators(expr), expr).toBe(true);
    }
  });
});

describe("evaluateArithmetic", () => {
  it("evaluates standard PEMDAS arithmetic with decimals, unicode ops, unary minus, and parens", () => {
    expect(evaluateArithmetic("2 + 3 * 4")).toBe(14);
    expect(evaluateArithmetic("(2 + 3) * 4")).toBe(20);
    expect(evaluateArithmetic("10 - 25")).toBe(-15);
    expect(evaluateArithmetic("-10 + 25")).toBe(15);
    expect(evaluateArithmetic("25 × 2")).toBe(50);
    expect(evaluateArithmetic("100 ÷ 4")).toBe(25);
    expect(evaluateArithmetic("100 − 25")).toBe(75);
    expect(evaluateArithmetic("$1,000 / 4 + 0.5")).toBe(250.5);
    expect(evaluateArithmetic("-(10 + 5)")).toBe(-15);
  });

  it("evaluates percentages out of the box", () => {
    expect(evaluateArithmetic("100 + 13%")).toBeCloseTo(113, 10);
    expect(evaluateArithmetic("100 - 20%")).toBeCloseTo(80, 10);
    expect(evaluateArithmetic("200 * 15%")).toBeCloseTo(30, 10);
    expect(evaluateArithmetic("200 / 50%")).toBeCloseTo(400, 10);
    expect(evaluateArithmetic("15%")).toBeCloseTo(0.15, 10);
    expect(evaluateArithmetic("100 + (10 + 3)%")).toBeCloseTo(113, 10);
    expect(evaluateArithmetic("(100 + 13%) * 2")).toBeCloseTo(226, 10);
  });

  it("rejects division by zero and malformed expressions", () => {
    for (const bad of [
      "",
      "   ",
      "10 / 0",
      "10 / (5 - 5)",
      "10 / 0%",
      "10 +",
      "* 5",
      "(10 + 2",
      "10 + 2)",
      "()",
      "10 20",
      "abc",
      "10 + abc",
      "--10",
      "+-10",
    ]) {
      expect(evaluateArithmetic(bad), bad).toBeNull();
    }
  });
});

describe("parseAmountExpression", () => {
  it("converts arithmetic expressions to integer cents with half-up rounding", () => {
    expect(parseAmountExpression("100 + 13%")).toBe(11300);
    expect(parseAmountExpression("100 - 20%")).toBe(8000);
    expect(parseAmountExpression("200 * 15%")).toBe(3000);
    expect(parseAmountExpression("200 / 50%")).toBe(40000);
    expect(parseAmountExpression("10 / 3")).toBe(333);
    expect(parseAmountExpression("20 / 3")).toBe(667);
    expect(parseAmountExpression("1.005 * 1")).toBe(101);
    expect(parseAmountExpression("10 - 25")).toBe(-1500);
    expect(Object.is(parseAmountExpression("5 - 5"), 0)).toBe(true);
  });

  it("preserves plain parseDollars behavior for plain inputs", () => {
    expect(parseAmountExpression("12.34")).toBe(1234);
    expect(parseAmountExpression("$1,234.56")).toBe(123456);
    expect(parseAmountExpression("1.005")).toBe(101);
  });

  it("handles unary +, spaced -, and unicode minus in plain signed inputs", () => {
    expect(parseAmountExpression("+50")).toBe(5000);
    expect(parseAmountExpression("- 50")).toBe(-5000);
    expect(parseAmountExpression("−50")).toBe(-5000);
    expect(parseAmountExpression("− 12.34")).toBe(-1234);
    expect(parseAmountExpression("+ 1.005")).toBe(101);
    expect(Object.is(parseAmountExpression("−0"), 0)).toBe(true);
  });

  it("throws on invalid or unsafe expressions", () => {
    expect(() => parseAmountExpression("10 / 0")).toThrow();
    expect(() => parseAmountExpression("10 +")).toThrow();
    expect(() => parseAmountExpression("99999999999999999 * 10")).toThrow();
  });
});
