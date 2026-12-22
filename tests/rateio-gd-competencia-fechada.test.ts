import { describe, expect, it } from "vitest";
import { fotoPosterior, mediaCompensado, saldoDasFaturas } from "@/modules/rateio-gd/competencia-fechada";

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

describe("geração pelo compensado nas faturas das UCs", () => {
  it("média dos meses com compensação, com o período", () => {
    const m = mediaCompensado([
      { id_usina: 374, c: "2026-06", kwh: 300000 },
      { id_usina: 374, c: "2026-09", kwh: 260000 },
      { id_usina: 374, c: "2026-07", kwh: 280000 },
      { id_usina: 374, c: "2026-11", kwh: 1205 },
    ]);
    expect(m.get(374)).toEqual({ kwh: 280000, periodo: "06/26–09/26" });
  });
});
