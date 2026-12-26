import { describe, expect, it } from "vitest";
import { num } from "../public/rateio-gd/planilha.js";

describe("num: números de planilha importada (texto em pt-BR ou en-US)", () => {
  it.each([
    [145100, 145100],
    ["145.100", 145100],
    ["1.234.567", 1234567],
    ["-1.234", -1234],
    ["2.500", 2500],
    ["1.234,56", 1234.56],
    ["1,234.56", 1234.56],
    ["1,234,567", 1234567],
    ["12,5%", 12.5],
    ["R$ 0,661", 0.661],
    ["0.661", 0.661],
    ["12.5", 12.5],
    ["1,5", 1.5],
    [" 23 333 kWh ", 23333],
  ])("%j → %d", (v, esperado) => expect(num(v)).toBeCloseTo(esperado, 9));

  it("vazio, nulo e texto sem número viram 0", () => {
    for (const v of ["", null, undefined, "abc", Number.NaN]) expect(num(v)).toBe(0);
  });
});
