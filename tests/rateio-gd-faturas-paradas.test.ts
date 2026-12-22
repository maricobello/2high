import { describe, expect, it } from "vitest";
import { detectarFaturasParadas, reporSaldo, type FaturaMes } from "@/modules/rateio-gd/faturas-paradas";

const serie = (id: number, meses: string[], consumo: (m: number, uc: number) => number, saldo: (m: number, uc: number) => number): FaturaMes[] =>
  meses.flatMap((c, m) => Array.from({ length: 10 }, (_, uc) => ({ id_usina: id, instalacao: `00${uc}`, competencia: c, consumo_kwh: consumo(m, uc), saldo_kwh: saldo(m, uc) })));
const MESES = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];

describe("faturas paradas na base", () => {
  it("fatura repetida desde 09 com saldo zerado: usa o saldo de 08", () => {
    // jun–ago faturas novas; set em diante a base repete a de set, com saldo 0
    const f = serie(7, MESES, (m, uc) => (m >= 3 ? 500 + uc : 400 + 10 * m + uc), (m, uc) => (m >= 3 ? 0 : 1000 * (m + 1) + uc));
    const p = detectarFaturasParadas(f, "2026-11");
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ idUsina: 7, desde: "2026-09", ultimoBom: "2026-08" });
    const ucs = Array.from({ length: 10 }, (_, uc) => ({ instalacao: `${uc}`, usinaId: "7", saldoKwh: 0 }));
    const rep = reporSaldo(ucs, p);
    expect(ucs[3].saldoKwh).toBe(3003);
    expect(rep.get(7)).toBe(Array.from({ length: 10 }, (_, uc) => 3000 + uc).reduce((a, b) => a + b, 0));
  });
  it("consumo mudando todo mês: nada parado", () => {
    const f = serie(8, MESES, (m, uc) => 400 + 7 * m + uc, () => 100);
    expect(detectarFaturasParadas(f, "2026-11")).toEqual([]);
  });
  it("só parte das UCs repete (< 80%): não marca", () => {
    const f = serie(9, MESES, (m, uc) => (uc < 7 ? 500 + uc : 400 + 9 * m + uc), () => 0);
    expect(detectarFaturasParadas(f, "2026-11")).toEqual([]);
  });
  it("1º mês da cópia já zerado: recua para o último mês com saldo", () => {
    // cópia começa em 10, mas 09 já veio com saldo 0 (como na Morro Verde 3)
    const f = serie(7, MESES, (m, uc) => (m >= 4 ? 500 + uc : 400 + 10 * m + uc), (m, uc) => (m >= 3 ? 0 : 1000 * (m + 1) + uc));
    const p = detectarFaturasParadas(f, "2026-11");
    expect(p[0]).toMatchObject({ desde: "2026-10", ultimoBom: "2026-08" });
  });
  it("não reduz saldo que a foto já tem maior", () => {
    const f = serie(7, MESES, (m, uc) => (m >= 3 ? 500 + uc : 400 + 10 * m + uc), (m) => (m >= 3 ? 0 : 10));
    const ucs = [{ instalacao: "1", usinaId: "7", saldoKwh: 50 }];
    reporSaldo(ucs, detectarFaturasParadas(f, "2026-11"));
    expect(ucs[0].saldoKwh).toBe(50);
  });
});
