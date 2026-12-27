import { describe, expect, it } from "vitest";
import { fotoVigente } from "@/modules/rateio-gd/foto";
import type { LinhaUc } from "@/modules/rateio-gd/entrada";
import { motor } from "@/modules/rateio-gd/motor";
import { ponteVigente } from "../public/rateio-gd/foto.js";
import { lerPlanilha } from "../public/rateio-gd/planilha.js";

const uc = (id_usina: number, instalacao: string, percentual: number, saldo_kwh: number, comp: number): LinhaUc => ({
  id_usina, instalacao, instalacao_formatada: null, apelido: null, subgrupo: null, percentual, saldo_kwh, consumo_compensavel_medio_kwh: comp, rs_kwh: null,
});

describe("foto vigente (números como a base mostra)", () => {
  it("conta todas as linhas, inclusive 0%, e soma saldo e compensável sem correção", () => {
    const f = fotoVigente(
      [{ id_usina: 1, nome: "Usina A", distribuidora: "CEMIG" }, { id_usina: 2, nome: "Usina B", distribuidora: "CEMIG" }],
      [uc(1, "0001234", 60, 100, 10), uc(1, "555", 40, -5, 20), uc(1, "777", 0, 50, 30), uc(2, "1.234", 100, 0, 40)],
    );
    expect(f.linhas).toBe(4);
    expect(f.comRateio).toBe(3);
    expect(f.saldoKwh).toBe(145);
    // export da base ("saldo absoluto"): soma sem o sinal; negativos à parte
    expect(f.saldoAbsKwh).toBe(155);
    expect(f.negativos).toEqual({ linhas: 1, kwh: -5 });
    expect(f.compensavelKwhMes).toBe(100);
    expect(f.ucsDistintas).toBe(3);
    expect(f.emMaisDeUmaUsina).toBe(1);
    expect(f.porUsina.map((u) => [u.nome, u.linhas, u.somaPct])).toEqual([["Usina A", 3, 100], ["Usina B", 1, 100]]);
  });

  it("percentual em fração vira p.p.", () => {
    const f = fotoVigente([{ id_usina: 1, nome: "A", distribuidora: "X" }], [uc(1, "1", 0.6, 0, 0), uc(1, "2", 0.4, 0, 0)]);
    expect(f.porUsina[0].somaPct).toBe(100);
  });
});

describe("ponte: da foto para a sugestão", () => {
  const usinas = [["Usina", "Distribuidora", "Contratada", "Gerada média"], ["Cedro", "CELESC", 10000, 10000], ["Opala", "CELESC", 10000, 10000]];
  const uc = (usina: string, instalacao: string, pct: number, saldo: number, comp: number) => [usina, instalacao, "CELESC", pct, saldo, comp];
  const ponte = async (...ucs: (string | number)[][]) => {
    const abas = [{ nome: "Usinas", matriz: usinas }, { nome: "UCs", matriz: [["Usina", "Instalação", "Distribuidora", "Rateio", "Saldo", "Compensável"], ...ucs] }];
    const { usinas: u, ucs: lidas, foto } = lerPlanilha([{ nome: "a.xlsx", abas }], "2026-11");
    const m = await motor();
    return ponteVigente(foto, lidas, m.calcular({ competencia: "2026-11", usinas: u, ucs: lidas, params: m.params() }).linhas);
  };
  const CHEIA = [uc("Cedro", "1", 50, 0, 4900), uc("Cedro", "2", 50, 0, 4900), uc("Opala", "3", 50, 0, 4900), uc("Opala", "4", 50, 0, 4900)];

  it("sem nada fora: as linhas da foto são as da sugestão", async () => {
    expect(await ponte(...CHEIA)).toEqual({ lidas: 4, usadas: 4, semDados: 0, repetidas: 0, fora: 0, foraComRateio: 0, novas: 0, sugestao: 4 });
  });

  it("separa o que fica fora: usina sem dados, linha repetida na mesma usina e UC com 0%", async () => {
    const p = await ponte(...CHEIA, uc("Topázio", "5", 100, 0, 900), uc("Cedro", "001", 0, 0, 4900), uc("Opala", "6", 0, 0, 0));
    expect(p).toEqual({ lidas: 7, usadas: 6, semDados: 1, repetidas: 1, fora: 1, foraComRateio: 0, novas: 0, sugestao: 4 });
  });

  it("UC que estava com 0% e volta: na mesma usina já era da foto; em outra, é linha nova", async () => {
    const mesma = await ponte(...CHEIA.slice(0, 3), uc("Opala", "4", 0, 0, 4500));
    expect(mesma).toEqual({ lidas: 4, usadas: 4, semDados: 0, repetidas: 0, fora: 0, foraComRateio: 0, novas: 0, sugestao: 4 });
    const outra = await ponte(...CHEIA.slice(0, 3), uc("Cedro", "4", 0, 0, 4500));
    expect(outra).toEqual({ lidas: 4, usadas: 4, semDados: 0, repetidas: 0, fora: 1, foraComRateio: 0, novas: 1, sugestao: 4 });
  });

  it("UC nova que entra na usina com espaço", async () => {
    const p = await ponte(...CHEIA.slice(0, 3), uc("", "7", 0, 0, 4000));
    expect(p).toEqual({ lidas: 3, usadas: 3, semDados: 0, repetidas: 0, fora: 0, foraComRateio: 0, novas: 1, sugestao: 4 });
  });
});
