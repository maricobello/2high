import { describe, expect, it } from "vitest";
import { acompanhar, type PlanoSalvo } from "../src/modules/rateio-gd/acompanhamento";

const plano: PlanoSalvo = {
  id: 1,
  competencia: "2026-11",
  mesesAteVigencia: 1,
  usinas: [
    { id: "1", nome: "A", saldoPlanejadoKwh: [1000, 750, 500, 250, 0], proximoRateio: "2027-05", mesesParaZerar: 5 },
    { id: "2", nome: "B", saldoPlanejadoKwh: [1000, 900, 800], proximoRateio: "2027-03", mesesParaZerar: null },
  ],
};

describe("acompanhamento do rateio por usina (saldo real × planejado)", () => {
  it("antes da vigência: aguardando", () => {
    const l = acompanhar(plano, [{ id_usina: 1, competencia: "2026-12", saldo_kwh: 5000 }], "2026-12"); // dez/26 ainda é o rateio antigo
    expect(l.every((x) => x.status === "aguardando")).toBe(true);
  });
  it("dentro do plano, atenção e refazer pelo desvio sobre o saldo inicial", () => {
    const l = acompanhar(
      plano,
      [
        { id_usina: 1, competencia: "2027-02", saldo_kwh: 780 }, // plano 750: +3%
        { id_usina: 2, competencia: "2027-02", saldo_kwh: 1150 }, // plano 900: +25%
      ],
      "2027-02",
    );
    const a = l.find((x) => x.id === "1")!, b = l.find((x) => x.id === "2")!;
    expect(a.status).toBe("no_plano");
    expect(a.desvio).toBeCloseTo(0.03);
    expect(b.status).toBe("refazer");
    expect(l[0].id).toBe("2"); // refazer primeiro
  });
  it("saldo zerado antes do previsto pede re-rateio", () => {
    const l = acompanhar(plano, [{ id_usina: 1, competencia: "2027-02", saldo_kwh: 0 }], "2027-02");
    expect(l.find((x) => x.id === "1")!.status).toBe("refazer");
  });
  it("prazo do re-rateio vencido pede re-rateio mesmo dentro do plano", () => {
    const l = acompanhar(plano, [{ id_usina: 2, competencia: "2027-02", saldo_kwh: 900 }], "2027-03"); // proximoRateio 03/2027
    expect(l.find((x) => x.id === "2")!.status).toBe("refazer");
  });
  it("saldo negativo da base vale sem o sinal e atenção entre 10% e 20%", () => {
    const l = acompanhar(plano, [{ id_usina: 1, competencia: "2027-01", saldo_kwh: -1150 }], "2027-01");
    expect(l.find((x) => x.id === "1")!.status).toBe("atencao");
  });
});
