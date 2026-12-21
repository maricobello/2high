import { describe, expect, it } from "vitest";
import { anexarHistorico, chaveInstalacao, mesesAte } from "@/modules/rateio-gd/estabilidade";

describe("histórico de consumo para o cenário Estável", () => {
  it("6 meses até a foto, do mais antigo ao mais recente", () => {
    expect(mesesAte("2026-11")).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(mesesAte("2026-02", 3)).toEqual(["2025-12", "2026-01", "2026-02"]);
  });

  it("escala o consumo para a média bater com o compensável do rateio e marca mês sem fatura", () => {
    const ucs = [{ instalacao: "000123", compensavelKwhMes: 900 }] as { instalacao: string; compensavelKwhMes: number; historicoCompensavelKwh?: (number | null)[] }[];
    const r = anexarHistorico(
      ucs,
      [
        { k: "123", c: "2026-09", v: 800 },
        { k: "123", c: "2026-11", v: 1200 },
      ],
      ["2026-09", "2026-10", "2026-11"],
    );
    expect(r.comHistorico).toBe(1);
    // média das faturas 1.000 → fator 0,9
    expect(ucs[0].historicoCompensavelKwh).toEqual([720, null, 1080]);
  });

  it("UC em duas usinas no mesmo mês conta uma vez (o maior), sem somar", () => {
    const ucs = [{ instalacao: "55", compensavelKwhMes: 500 }] as { instalacao: string; compensavelKwhMes: number; historicoCompensavelKwh?: (number | null)[] }[];
    anexarHistorico(
      ucs,
      [
        { k: "55", c: "2026-11", v: 500 },
        { k: "55", c: "2026-11", v: 500 },
      ],
      ["2026-11"],
    );
    expect(ucs[0].historicoCompensavelKwh).toEqual([500]);
  });

  it("UC sem fatura no período fica sem histórico", () => {
    const ucs = [{ instalacao: "9", compensavelKwhMes: 500 }] as { instalacao: string; compensavelKwhMes: number; historicoCompensavelKwh?: (number | null)[] }[];
    expect(anexarHistorico(ucs, [], ["2026-11"]).comHistorico).toBe(0);
    expect(ucs[0].historicoCompensavelKwh).toBeUndefined();
    expect(chaveInstalacao("0001-2")).toBe("12");
  });
});
