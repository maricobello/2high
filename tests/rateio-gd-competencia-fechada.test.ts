import { describe, expect, it } from "vitest";
import { fotoPosterior, saldoDasFaturas } from "@/modules/rateio-gd/competencia-fechada";

describe("competência fechada antes da primeira foto", () => {
  it("usa a foto seguinte mais antiga", () => {
    const cob = new Map([["2026-11", new Set([1])], ["2026-10", new Set([1])]]);
    expect(fotoPosterior(cob, "2026-09")).toBe("2026-10");
    expect(fotoPosterior(cob, "2026-11")).toBeNull();
  });
  it("saldo vem da fatura do mês; negativo vira 0; sem fatura fica o da foto", () => {
    const ucs = [
      { instalacao: "00123", usinaId: "1", saldoKwh: 500 },
      { instalacao: "4.5-6", usinaId: "1", saldoKwh: 300 },
      { instalacao: "789", usinaId: "1", saldoKwh: 40 },
    ];
    const r = saldoDasFaturas(ucs, [
      { id_usina: 1, instalacao: "123", saldo_kwh: 900 },
      { id_usina: 1, instalacao: "456", saldo_kwh: -20 },
      { id_usina: 2, instalacao: "789", saldo_kwh: 1 },
    ]);
    expect(ucs.map((u) => u.saldoKwh)).toEqual([900, 0, 40]);
    expect(r).toEqual({ trocadas: 2, semFatura: 1 });
  });
});
