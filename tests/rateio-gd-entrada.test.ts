import { describe, expect, it } from "vitest";
import { emPontosPercentuais, mediaDoPeriodo, montarEntrada, rotuloPeriodo, type LinhaUc } from "@/modules/rateio-gd/entrada";

const uc = (id_usina: number, instalacao: string, percentual: number, saldo = 0, comp = 100): LinhaUc => ({
  id_usina,
  instalacao,
  instalacao_formatada: instalacao,
  apelido: `UC ${instalacao}`,
  subgrupo: "B3",
  percentual,
  saldo_kwh: saldo,
  consumo_compensavel_medio_kwh: comp,
  rs_kwh: 0.9,
});

describe("entrada do motor de rateio a partir das tabelas da base", () => {
  it("rótulo do período", () => {
    expect(rotuloPeriodo("2026-01", "2026-11")).toBe("jan–nov/26");
    expect(rotuloPeriodo("2026-11", "2026-11")).toBe("nov/26");
    expect(rotuloPeriodo("2025-12", "2026-02")).toBe("dez/25–fev/26");
  });

  it("média de janeiro até a base; mês zerado seguido de acumulado entra no denominador", () => {
    const linhas = [
      { id_usina: 1, competencia: "2025-12-01", injetada_kwh: 999, estimada_kwh: 999 }, // fora do ano
      { id_usina: 1, competencia: "2026-01-01", injetada_kwh: 1000, estimada_kwh: 1200 },
      { id_usina: 1, competencia: "2026-02-01", injetada_kwh: 0, estimada_kwh: 1200 },
      { id_usina: 1, competencia: "2026-03-01", injetada_kwh: 2000, estimada_kwh: 1200 },
      { id_usina: 1, competencia: "2026-04-01", injetada_kwh: 500, estimada_kwh: 1200 }, // depois da base
    ];
    const m = mediaDoPeriodo(linhas, "2026-03");
    expect(m.injetada).toBe(1000);
    expect(m.contratada).toBe(1200);
    expect(m.periodo).toBe("jan–mar/26");
    expect(m.meses).toBe(3);
  });

  it("mês zerado seguido de mês acumulado conta no período; zero no fim fica fora", () => {
    const m = mediaDoPeriodo(
      [
        { id_usina: 1, competencia: "2026-01-01", injetada_kwh: 0, estimada_kwh: 100 },
        { id_usina: 1, competencia: "2026-02-01", injetada_kwh: 200, estimada_kwh: 100 },
        { id_usina: 1, competencia: "2026-03-01", injetada_kwh: 100, estimada_kwh: 100 },
        { id_usina: 1, competencia: "2026-04-01", injetada_kwh: 0, estimada_kwh: 100 },
      ],
      "2026-04",
    );
    expect(m.injetada).toBe(100);
    expect(m.periodo).toBe("jan–mar/26");
  });

  it("começa no primeiro mês com injeção (usina nova)", () => {
    const m = mediaDoPeriodo(
      [
        { id_usina: 1, competencia: "2026-01-01", injetada_kwh: 0, estimada_kwh: 500 },
        { id_usina: 1, competencia: "2026-02-01", injetada_kwh: 300, estimada_kwh: 500 },
        { id_usina: 1, competencia: "2026-03-01", injetada_kwh: 500, estimada_kwh: 500 },
      ],
      "2026-03",
    );
    expect(m.injetada).toBe(400);
    expect(m.periodo).toBe("fev–mar/26");
  });

  it("percentual em fração vira p.p.; em p.p. fica igual", () => {
    const f = emPontosPercentuais([uc(1, "1", 0.6), uc(1, "2", 0.41), uc(2, "3", 60), uc(2, "4", 40), uc(3, "5", 0.5)]);
    expect(f.get(1)).toBe(100); // soma 1,01 (cadastro com sobra) ainda é fração
    expect(f.get(2)).toBe(1);
    expect(f.get(3)).toBe(100);
  });

  it("monta usinas e UCs no contrato do motor, com avisos", () => {
    const { entrada, avisos } = montarEntrada(
      "2026-03",
      [
        { id_usina: 1, nome: "UFV ALFA Alfa", apelido: null, distribuidora: "CEMIG" },
        { id_usina: 9, nome: "Sem UCs", apelido: null, distribuidora: "LIGHT" },
      ],
      [{ id_usina: 1, competencia: "2026-03-01", injetada_kwh: 10000, estimada_kwh: 11000 }],
      [uc(1, "111", 0.7, 50), uc(1, "222", 0.3), uc(2, "333", 100)],
    );
    expect(entrada.competencia).toBe("2026-03");
    expect(entrada.usinas.map((u) => u.id)).toEqual(["1", "2"]); // ordem por nome; usina 2 criada (sem cadastro); 9 fora (sem UCs)
    const alfa = entrada.usinas.find((u) => u.id === "1")!;
    expect(alfa).toMatchObject({ nome: "UFV ALFA Alfa", distribuidora: "CEMIG", cliente: "ALFA", contratadaKwhMes: 11000, injetadaMediaKwh: 10000, periodoMedia: "mar/26" });
    const u111 = entrada.ucs.find((u) => u.instalacao === "111")!;
    expect(u111).toMatchObject({ usinaId: "1", pctAtual: 70, saldoKwh: 50, compensavelKwhMes: 100, distribuidora: "CEMIG", ativa: true, temFatura: true });
    expect(avisos.some((a) => a.usina === "Usina 2" && /distribuidora/.test(a.texto))).toBe(true);
  });

  it("usina sem o bloco Energia (locação) usa o Relatório Gerencial: contratada estimada e gerada compensada", () => {
    const { entrada, avisos } = montarEntrada(
      "2026-11",
      [{ id_usina: 297, nome: "ALFA X ENEL SP UTE G", apelido: "ALF006_UTE - G", distribuidora: "ENEL SP" }],
      [],
      [uc(297, "1", 60), uc(297, "2", 40)],
      [
        { id_usina: 297, competencia: "2026-11-01", estimada_kwh: 3060000, compensado_kwh: 897223.78 },
        { id_usina: 297, competencia: "2025-12-01", estimada_kwh: 1, compensado_kwh: 1 }, // fora do ano
      ],
    );
    const u = entrada.usinas[0];
    expect(u.contratadaKwhMes).toBe(3060000);
    expect(u.geradaMediaKwh).toBe(897223.78);
    expect(u.injetadaMediaKwh).toBe(0); // o motor usa o proxy 100% da gerada e sinaliza
    expect(u.periodoMedia).toBe("nov/26");
    expect(avisos.filter((a) => a.usina === "ALF006_UTE - G").map((a) => a.texto).join(" ")).toMatch(/Relatório Gerencial.*Relatório Gerencial/);
    expect(avisos.some((a) => /contrato zerado|rode a coleta/.test(a.texto))).toBe(false);
  });

  it("sem bloco Energia e sem Relatório Gerencial mantém os avisos de dado faltante", () => {
    const { entrada, avisos } = montarEntrada("2026-11", [{ id_usina: 5, nome: "ALFA Y", apelido: null, distribuidora: "CEMIG" }], [], [uc(5, "9", 100)]);
    expect(entrada.usinas[0]).toMatchObject({ contratadaKwhMes: 0, geradaMediaKwh: 0, injetadaMediaKwh: 0 });
    expect(avisos.some((a) => /contrato zerado/.test(a.texto))).toBe(true);
    expect(avisos.some((a) => /rode a coleta/.test(a.texto))).toBe(true);
  });

  it("contratada pela tabela de contratos; base divergente vira aviso", () => {
    const { entrada, avisos } = montarEntrada(
      "2026-11",
      [
        { id_usina: 390, nome: "ALFA NORTE EQUATORIAL MA UFV PRAIA LONGA I", apelido: "PG1", distribuidora: "EQUATORIAL MA" },
        { id_usina: 7, nome: "ALFA Z", apelido: "Z", distribuidora: "CEMIG" },
        { id_usina: 8, nome: "ALFA W", apelido: "W", distribuidora: "CEMIG" },
      ],
      [
        { id_usina: 390, competencia: "2026-11-01", injetada_kwh: 150000, estimada_kwh: 670430 },
        { id_usina: 7, competencia: "2026-11-01", injetada_kwh: 1000, estimada_kwh: 1020 },
        { id_usina: 8, competencia: "2026-11-01", injetada_kwh: 1000, estimada_kwh: 900 },
      ],
      [uc(390, "1", 100), uc(7, "2", 100), uc(8, "3", 100)],
      [],
      new Map([[390, 223870], [7, 1000]]),
    );
    const por = (id: string) => entrada.usinas.find((u) => u.id === id)!;
    expect(por("390").contratadaKwhMes).toBe(223870); // grupo de 3 usinas repetido na base: vale o contrato
    expect(por("7").contratadaKwhMes).toBe(1000); // diferença de 2%: sem aviso
    expect(por("8").contratadaKwhMes).toBe(900); // fora da tabela: segue a base
    const txt = avisos.map((a) => `${a.usina}: ${a.texto}`);
    expect(txt.filter((t) => /tabela de contratos/.test(t))).toEqual([expect.stringMatching(/^PG1: .*223,9 MWh.*670,4 MWh.*conferir o cadastro na base/)]);
  });
});
