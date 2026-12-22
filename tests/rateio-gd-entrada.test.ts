import { describe, expect, it } from "vitest";
import { chaveUc, compensavelDaUc, emPontosPercentuais, mediaDoPeriodo, montarEntrada, rotuloPeriodo, type LinhaUc } from "@/modules/rateio-gd/entrada";
import { distribuidoraCanonica } from "@/modules/rateio-gd/distribuidora";
import { readFileSync } from "node:fs";
import path from "node:path";
import { calcularRateio, initSync } from "../public/rateio-gd/pkg/rateio_core.js";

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

  it("mês zerado no meio sem fatura acumulada depois é falta de leitura: fica fora da média", () => {
    // caso real: houve compensação nos meses zerados, então a usina injetou; a base só não tem a leitura
    const inj = [462, 0, 0, 0, 0, 356, 0, 480, 537, 563];
    const m = mediaDoPeriodo(
      inj.map((v, i) => ({ id_usina: 1, competencia: `2026-${String(i + 1).padStart(2, "0")}-01`, injetada_kwh: v, estimada_kwh: 350 })),
      "2026-10",
    );
    expect(m.injetada).toBeCloseTo((462 + 356 + 480 + 537 + 563) / 5, 6);
    expect(m.meses).toBe(5);
    expect(m.semLeitura).toBe(5);
    expect(m.periodo).toBe("jan–out/26");
  });

  it("mês zerado no meio seguido de fatura acumulada continua contando", () => {
    const inj = [100, 0, 210, 100, 100];
    const m = mediaDoPeriodo(
      inj.map((v, i) => ({ id_usina: 1, competencia: `2026-${String(i + 1).padStart(2, "0")}-01`, injetada_kwh: v, estimada_kwh: 100 })),
      "2026-05",
    );
    expect(m.injetada).toBeCloseTo(510 / 5, 6);
    expect(m.meses).toBe(5);
    expect(m.semLeitura).toBe(0);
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

  it("injeção zerada o ano todo e sem Relatório Gerencial: gerada pelo compensado nas faturas das UCs", () => {
    const zeros = ["01", "02", "03", "04", "05", "06", "07", "08", "09"].map((m) => ({ id_usina: 374, competencia: `2026-${m}-01`, injetada_kwh: 0, estimada_kwh: 288000 }));
    const { entrada, avisos } = montarEntrada(
      "2026-09",
      [{ id_usina: 374, nome: "ALFA X CELESC CGH C", apelido: "ALF061_CGH - C", distribuidora: "CELESC" }],
      zeros,
      [uc(374, "1", 100)],
      [],
      new Map(),
      undefined,
      [],
      new Map([[374, { kwh: 278000, periodo: "06/26–09/26" }]]),
    );
    expect(entrada.usinas[0]).toMatchObject({ geradaMediaKwh: 278000, injetadaMediaKwh: 0, periodoMedia: "06/26–09/26" });
    expect(avisos.some((a) => /compensada nas faturas das UCs/.test(a.texto))).toBe(true);
  });

  it("consumo compensável médio implausível na base vale o do mês, com aviso; dado plausível fica igual", () => {
    const ruim = { ...uc(5, "12340042", 50, 0, 1_774_571), consumo_compensavel_mes_kwh: 8847, energia_total_consumida_kwh: 8947, consumo_compensado_medio_kwh: 4076 };
    expect(compensavelDaUc(ruim)).toEqual({ kwh: 8847, corrigido: true, motivo: "implausivel" });
    // sazonal (média 3× o mês) e UC sem referência ficam como a base mandou
    expect(compensavelDaUc({ ...uc(5, "1", 50, 0, 30_000), consumo_compensavel_mes_kwh: 10_000 })).toEqual({ kwh: 30_000, corrigido: false });
    expect(compensavelDaUc(uc(5, "2", 50, 0, 500_000))).toEqual({ kwh: 500_000, corrigido: false });
    const { entrada, avisos } = montarEntrada("2026-11", [{ id_usina: 5, nome: "ALFA Y", apelido: null, distribuidora: "EDP SP" }], [], [ruim, uc(5, "3", 50)]);
    expect(entrada.ucs.map((u) => u.compensavelKwhMes)).toEqual([8847, 100]);
    expect(avisos.some((a) => a.usina === "ALFA Y" && /1 UC\(s\) com consumo compensável médio implausível na base \(1\.774,6 MWh\/mês/.test(a.texto))).toBe(true);
  });

  it("faturas como validação: compensável muito acima do consumo das faturas do mês vira aviso", () => {
    const usinas = [{ id_usina: 5, nome: "ALFA Y", apelido: null, distribuidora: "CEMIG" }, { id_usina: 6, nome: "ALFA Z", apelido: null, distribuidora: "CEMIG" }];
    const ger = [
      { id_usina: 5, competencia: "2026-11-01", estimada_kwh: null, compensado_kwh: 900, consumo_kwh: 1000 },
      { id_usina: 6, competencia: "2026-11-01", estimada_kwh: null, compensado_kwh: 900, consumo_kwh: 1000 },
    ];
    const { avisos } = montarEntrada("2026-11", usinas, [], [uc(5, "1", 100, 0, 5000), uc(6, "2", 100, 0, 1200)], ger);
    const fat = avisos.filter((a) => /consumo das faturas de 11\/2026/.test(a.texto));
    expect(fat.map((a) => a.usina)).toEqual(["ALFA Y"]);
    expect(fat[0].texto).toMatch(/\(5 MWh\/mês, média da base\) acima de 3× o consumo das faturas de 11\/2026 \(1 MWh\)/);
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

  it("grafias da base de faturas viram o nome das usinas", () => {
    expect(distribuidoraCanonica("ENEL-RIO")).toBe("ENEL RJ");
    expect(distribuidoraCanonica("EQUATORIAL-MAR")).toBe("EQUATORIAL MA");
    expect(distribuidoraCanonica("ENERGISA-PB")).toBe("EPB");
    // concessões unificadas com o nome antigo na base de faturas
    expect(distribuidoraCanonica("JAGUARI")).toBe("CPFL SANTA CRUZ");
    expect(["ENERGISA-PR", "ENERGISA-CNEE", "BRAGANTINA"].map(distribuidoraCanonica)).toEqual(["ESS", "ESS", "ESS"]);
    expect(distribuidoraCanonica("ELEKTRO-MS")).toBe("ELEKTRO");
    expect(distribuidoraCanonica("CPFL-PAULISTA")).toBe("CPFL PAULISTA");
    expect(distribuidoraCanonica("CEB")).toBe("NEOENERGIA BRASILIA");
    expect(distribuidoraCanonica("COOPERZEM")).toBe("COOPERZEM");
    expect(chaveUc("0001506491002-22")).toBe("150649100222");
  });

  it("UCs novas: candidatas da concessão entram sem usina; já no rateio ou fora da concessão ficam de fora", () => {
    const { entrada, avisos } = montarEntrada(
      "2026-11",
      [{ id_usina: 1, nome: "ALFA X ENEL RJ UFV A", apelido: "A", distribuidora: null }],
      [{ id_usina: 1, competencia: "2026-11-01", injetada_kwh: 1000, estimada_kwh: 1000 }],
      [{ ...uc(1, "0001506491002-22", 100), instalacao_formatada: "0001506491002-22" }],
      [],
      new Map(),
      {
        rotulo: "faturas 10/2026",
        linhas: [
          { instalacao: "150649100222", apelido: null, distribuidora: "ENEL-RIO", classe: "B3", compensavel_kwh_mes: 50, saldo_kwh: 0 }, // já no rateio
          { instalacao: "777", apelido: "RJBBB_0001", distribuidora: "ENEL-RIO", classe: "B3", compensavel_kwh_mes: 300, saldo_kwh: 0 },
          { instalacao: "0777", apelido: null, distribuidora: "ENEL-RIO", classe: "B3", compensavel_kwh_mes: 300, saldo_kwh: 0 }, // repetida
          { instalacao: "888", apelido: null, distribuidora: "COOPERZEM", classe: "B3", compensavel_kwh_mes: 10, saldo_kwh: 0 }, // sem usina
        ],
      },
    );
    const novas = entrada.ucs.filter((u) => u.usinaId === null);
    expect(novas).toEqual([expect.objectContaining({ instalacao: "777", apelido: "RJBBB_0001", distribuidora: "ENEL RJ", compensavelKwhMes: 300, saldoKwh: 0 })]);
    expect(avisos.at(-1)!.texto).toMatch(/UCs novas: 1 candidatas da base de faturas \(faturas 10\/2026\).*1 já estão no rateio.*1 são de concessões sem usina/);
  });

  it("no motor, a UC nova sem saldo completa a carga da usina abaixo do mínimo; com saldo não entra", () => {
    initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
    const { entrada } = montarEntrada(
      "2026-11",
      [{ id_usina: 1, nome: "ALFA X CEMIG UFV A", apelido: "A", distribuidora: "CEMIG" }],
      [{ id_usina: 1, competencia: "2026-11-01", injetada_kwh: 1000, estimada_kwh: 1000 }],
      [uc(1, "1", 100, 0, 500)],
      [],
      new Map(),
      {
        rotulo: "faturas 10/2026",
        linhas: [
          { instalacao: "2", apelido: null, distribuidora: "CEMIG", classe: "B3", compensavel_kwh_mes: 400, saldo_kwh: 0 },
          { instalacao: "3", apelido: null, distribuidora: "CEMIG", classe: "B3", compensavel_kwh_mes: 300, saldo_kwh: 50 },
        ],
      },
    );
    const r = JSON.parse(calcularRateio(JSON.stringify(entrada)));
    const nova = r.linhas.find((l: { instalacao: string }) => l.instalacao === "2");
    expect(nova).toMatchObject({ usinaId: "1", acao: "Incluir" });
    expect(nova.pctNovo).toBeGreaterThan(0);
    expect(r.linhas.some((l: { instalacao: string; pctNovo: number }) => l.instalacao === "3" && l.pctNovo > 0)).toBe(false);
    expect(r.novasNaoAlocadas.some((l: { instalacao: string; observacao?: string }) => l.instalacao === "3")).toBe(true);
  });

  it("faturas por UC: UC sem média com consumo no mês fica; sem fatura e sem consumo zera; tarifa cativo da fatura", () => {
    initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
    const semMedia = { ...uc(1, "0101", 30, 0, 0), consumo_compensavel_mes_kwh: 350, energia_total_consumida_kwh: 450 };
    const semFatura = { ...uc(1, "0202", 15, 0, 0), energia_total_consumida_kwh: 0, consumo_compensavel_mes_kwh: 0 }; // sem histórico
    const atrasada = { ...uc(1, "0505", 5, 0, 200), energia_total_consumida_kwh: 0, consumo_compensavel_mes_kwh: 0 }; // com histórico
    const foraDoRelatorioMasConsumiu = { ...uc(1, "0303", 10, 0, 200), energia_total_consumida_kwh: 300, consumo_compensavel_mes_kwh: 250 };
    const normal = { ...uc(1, "0404", 40, 0, 500), rs_kwh: 0.2 };
    const faturas = [
      { id_usina: 1, instalacao: "101", consumo_kwh: 450, compensado_kwh: 300, tarifa_cativo: 0.91 }, // grafia sem zeros à esquerda
      { id_usina: 1, instalacao: "0404", consumo_kwh: 600, compensado_kwh: 500, tarifa_cativo: 0.88 },
    ];
    // função: sem média → compensável do mês; sem média e sem mês → compensado da fatura; com média fica a média
    expect(compensavelDaUc(semMedia)).toEqual({ kwh: 350, corrigido: true, motivo: "sem_media" });
    expect(compensavelDaUc({ ...uc(1, "9", 5, 0, 0) }, { id_usina: 1, instalacao: "9", consumo_kwh: 90, compensado_kwh: 80, tarifa_cativo: 0.9 })).toMatchObject({ kwh: 80, motivo: "sem_media" });
    expect(compensavelDaUc(uc(1, "8", 5, 0, 0))).toEqual({ kwh: 0, corrigido: false });
    const { entrada, avisos } = montarEntrada(
      "2026-11",
      [{ id_usina: 1, nome: "ALFA X CEMIG UFV A", apelido: "A", distribuidora: "CEMIG" }],
      [{ id_usina: 1, competencia: "2026-11-01", injetada_kwh: 1000, estimada_kwh: 1000 }],
      [semMedia, semFatura, foraDoRelatorioMasConsumiu, normal, atrasada],
      [],
      new Map(),
      undefined,
      faturas,
    );
    const porInst = new Map(entrada.ucs.map((u) => [u.instalacao, u]));
    expect(porInst.get("0101")).toMatchObject({ compensavelKwhMes: 350, temFatura: true, tarifaRsKwh: 0.91 });
    expect(porInst.get("0202")).toMatchObject({ temFatura: false });
    expect(porInst.get("0505")).toMatchObject({ temFatura: true, compensavelKwhMes: 200 }); // fatura atrasada: fica
    expect(porInst.get("0303")).toMatchObject({ temFatura: true }); // fora do relatório, mas consumiu: sem prova de falta de fatura
    expect(porInst.get("0404")).toMatchObject({ compensavelKwhMes: 500, tarifaRsKwh: 0.88 }); // tarifa cativo da fatura no lugar da R$/kWh do rateio
    const txt = avisos.map((a) => a.texto).join(" | ");
    expect(txt).toMatch(/1 UC\(s\) sem média de consumo compensável na base/);
    expect(txt).toMatch(/1 UC\(s\) com rateio sem fatura em 11\/2026/);
    expect(txt).toMatch(/1 UC\(s\) com rateio fora das faturas de 11\/2026 e sem consumo no mês, mas com histórico \(0,2 MWh\/mês\): mantidas/);
    expect(txt).toMatch(/Faturas por UC de 11\/2026: 1 usina\(s\) e 2 UC\(s\) conferidas; 2 UC\(s\) com a tarifa cativo da fatura/);
    // no motor: a UC sem média não sai por "sem consumo"; a sem fatura sai por "sem fatura"
    const r = JSON.parse(calcularRateio(JSON.stringify(entrada)));
    const linha = (i: string) => r.linhas.find((l: { instalacao: string }) => l.instalacao === i);
    expect(linha("0101").pctNovo).toBeGreaterThan(0);
    expect(linha("0202")).toMatchObject({ acao: "Zerar" });
    expect(linha("0202").motivo).toBe("semFatura");
  });

  it("sem faturas por UC no banco: nada muda (temFatura e tarifa da lista do rateio) e um aviso geral", () => {
    const { entrada, avisos } = montarEntrada("2026-11", [{ id_usina: 1, nome: "ALFA A", apelido: null, distribuidora: "CEMIG" }], [], [{ ...uc(1, "1", 100), rs_kwh: 0.5, energia_total_consumida_kwh: 0 }]);
    expect(entrada.ucs[0]).toMatchObject({ temFatura: true, tarifaRsKwh: 0.5 });
    expect(avisos.some((a) => /Sem faturas por UC de 11\/2026/.test(a.texto))).toBe(true);
  });

  it("média implausível sem compensável do mês nem compensado usa o consumo do mês (não zera)", () => {
    const ruim = { ...uc(5, "1", 50, 0, 50_000), consumo_compensavel_mes_kwh: 0, energia_total_consumida_kwh: 2000, consumo_compensado_medio_kwh: 0 };
    expect(compensavelDaUc(ruim)).toEqual({ kwh: 2000, corrigido: true, motivo: "implausivel" });
  });

  it("mesma UC com grafias diferentes em duas usinas vira uma grafia só (o motor acha a duplicidade)", () => {
    initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
    const { entrada, avisos } = montarEntrada(
      "2026-11",
      [{ id_usina: 1, nome: "ALFA A", apelido: "A", distribuidora: "CEMIG" }, { id_usina: 2, nome: "ALFA B", apelido: "B", distribuidora: "CEMIG" }],
      [{ id_usina: 1, competencia: "2026-11-01", injetada_kwh: 1000, estimada_kwh: 1000 }, { id_usina: 2, competencia: "2026-11-01", injetada_kwh: 1000, estimada_kwh: 1000 }],
      [{ ...uc(1, "0001234567", 50), instalacao_formatada: "0001234567" }, uc(1, "9", 50), { ...uc(2, "1234567", 40), instalacao_formatada: "1.234.567" }, uc(2, "8", 60)],
    );
    const dup = entrada.ucs.filter((u) => u.instalacao !== "9" && u.instalacao !== "8");
    expect(new Set(dup.map((u) => u.instalacao)).size).toBe(1);
    expect(avisos.some((a) => /1 UC\(s\) com a instalação escrita de jeitos diferentes/.test(a.texto))).toBe(true);
    const r = JSON.parse(calcularRateio(JSON.stringify(entrada)));
    const comRateio = r.linhas.filter((l: { instalacao: string; pctNovo: number }) => l.instalacao === dup[0].instalacao && l.pctNovo > 0);
    expect(comRateio).toHaveLength(1);
  });

  it("escolhe a foto: pula a nova ainda incompleta, ignora competência sem usinas e lista as que faltam", async () => {
    const { escolherFoto } = await import("@/modules/rateio-gd/entrada");
    const ids = (a: number, b: number) => new Set(Array.from({ length: b - a + 1 }, (_, i) => a + i));
    const cob = new Map([["2026-10", ids(1, 100)], ["2026-11", ids(1, 99)], ["2026-12", ids(1, 30)]]);
    expect(escolherFoto(cob, "2026-12")).toEqual({ base: "2026-11", pulada: { competencia: "2026-12", usinas: 30, esperadas: 100 }, faltando: [100] });
    expect(escolherFoto(cob, "2026-11").base).toBe("2026-11");
    expect(escolherFoto(cob, "2027-03").base).toBe("2026-11"); // futura: a foto completa mais recente
    expect(escolherFoto(new Map([["2026-11", new Set<number>()]]), "2026-11")).toEqual({ base: null, pulada: null, faltando: [] });
    // foto nova completa vale
    cob.set("2026-12", ids(1, 95));
    expect(escolherFoto(cob, "2026-12").base).toBe("2026-12");
  });
});

describe("selo da injeção pela fatura da usina", () => {
  it("só crava validada quando todos os meses têm fatura da usina", async () => {
    const { seloInjecao } = await import("@/modules/rateio-gd/resumo-mcp");
    expect(seloInjecao({ meses: 10, periodo: 10 })?.status).toBe("validada");
    expect(seloInjecao({ meses: 5, periodo: 10 })?.status).toBe("parcial");
    expect(seloInjecao({ meses: 5, periodo: 10 })?.texto).toContain("5 de 10");
    expect(seloInjecao({ meses: 0, periodo: 0 })?.status).toBe("sem_fatura");
    expect(seloInjecao(undefined)).toBeNull();
  });
});
