import { describe, expect, it } from "vitest";
import { FATOR_MIN, fatorLiquido } from "../src/modules/rateio-gd/fator-liquido";

describe("economia líquida (Fio B, ICMS e encargos medidos nas faturas)", () => {
  it("fator = redução da fatura ÷ (tarifa × compensado), por usina e da carteira", () => {
    const f = fatorLiquido([
      { id_usina: 1, faturas: 100, reducao_rs: 7_000, bruto_rs: 10_000 },
      { id_usina: 2, faturas: 50, reducao_rs: 4_000, bruto_rs: 5_000 },
    ]);
    expect(f.porUsina.get(1)).toBeCloseTo(0.7);
    expect(f.porUsina.get(2)).toBeCloseTo(0.8);
    expect(f.geral).toBeCloseTo(11_000 / 15_000);
    expect(f.faturas).toBe(150);
  });
  it("usina com poucas faturas usa o fator da carteira", () => {
    const f = fatorLiquido([
      { id_usina: 1, faturas: 100, reducao_rs: 7_000, bruto_rs: 10_000 },
      { id_usina: 3, faturas: 5, reducao_rs: 50, bruto_rs: 1_000 },
    ]);
    expect(f.porUsina.get(3)).toBeCloseTo(f.geral!);
  });
  it("limitado entre o mínimo e 1 (fatura com multa ou crédito antigo não distorce)", () => {
    const f = fatorLiquido([
      { id_usina: 1, faturas: 40, reducao_rs: 15_000, bruto_rs: 10_000 },
      { id_usina: 2, faturas: 40, reducao_rs: -500, bruto_rs: 10_000 },
    ]);
    expect(f.porUsina.get(1)).toBe(1);
    expect(f.porUsina.get(2)).toBe(FATOR_MIN);
  });
  it("sem faturas: sem fator (economia fica como estava)", () => {
    const f = fatorLiquido([]);
    expect(f.geral).toBeNull();
    expect(f.porUsina.size).toBe(0);
  });
});
