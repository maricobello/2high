import { describe, expect, it } from "vitest";
import { lerNumero } from "../public/rateio-gd/planilha.js";

describe("lerNumero: números de planilha importada (texto em pt-BR ou en-US)", () => {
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
  ])("%j → %d", (v, esperado) => expect(lerNumero(v)).toBeCloseTo(esperado, 9));

  it("célula vazia e traço são zero", () => {
    for (const v of ["", null, undefined, "-", " – ", "—"]) expect(lerNumero(v)).toBe(0);
  });

  it.each(["abc", "#N/A", "5 MWh", "=10+20", "10-12", "1.2.3", "1,2,3", "12 meses", "(1.234)", true, Number.NaN])("%j não é número: null, e não zero", (v) => {
    expect(lerNumero(v)).toBeNull();
  });
});
