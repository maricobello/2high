import { describe, expect, it } from "vitest";
import { autoAplicar } from "@/modules/rateio/automacao";
import { aplicacaoDaFatura, compararRateio, lerFaturaTexto, mesesEmOperacao, mesIso, scoreFatura } from "@/modules/rateio/fatura";
import { usinaVazia } from "@/modules/rateio/grid";
import { checarPainel, inferirMeses, lerPainelTexto, scorePainel } from "@/modules/rateio/painel";

// Layout de fatura de UC geradora (CELESC Grupo A), com números FICTÍCIOS
const FATURA = `
COMERCIAL - A4 horosazonal verde - TRIFÁSICO
NOTA FISCAL Nº 1 SERIE: 001 DATA EMISSAO: 14/10/2026
09/2026  27/10/2026  R$ 1.000,00  31/08/2026  30/09/2026  30  Lida  31/10/2026
HISTÓRICO DE CONSUMO
SET/26  AGO/26  JUL/26  JUN/26  MAI/26  ABR/26  MAR/26  FEV/26  JAN/26  DEZ/25  NOV/25  OUT/25
Consumo Fora Ponta  1.000,00 2.000,00  1.000,00  1.000,00 1.100,00  1.200,00 1.300,00  1.400,00  1.500,00  1.600,00  300,00  0,00  0,00  0,00  0,00
Consumo Ponta  100,00 200,00  100,00  100,00  110,00  120,00  130,00  140,00  150,00  160,00  30,00  0,00  0,00  0,00  0,00
Energia Injetada Fora Ponta 1.000.000,00 2.000.000,00 300.000,00 300.000,00 310.000,00 320.000,00 330.000,00 340.000,00 350.000,00 360.000,00 50.000,00  0,00  0,00  0,00  0,00
Energia Injetada Ponta  0,00  0,00  0,00  0,00  0,00  0,00  0,00  0,00  0,00  100,00  200,00  0,00  0,00  0,00  0,00
Demandas  Ponta (PT) Fora Ponta (FP)
SET/26  AGO/26  JUL/26  JUN/26  MAI/26  ABR/26
FP  PT  FP  PT  FP  PT  FP  PT  FP  PT  FP  PT
Consumo  1000  100  1100  110  1200  120  1300  130  1400  140  1500  150
Energia Injetada  300000  0  310000  0  320000  0  330000  0  340000  0  350000  0
Excedente de energia distribuído  298900  0  308790  0  318680  0  328570  0  338460  0  348350  0
Saldo de créditos atualizado  0  0  0  0  0  0  0  0  0  0  0  0
Conversão entre postos horários  900-  560  1000-  620  1100-  700  980-  610  910-  570  940-  590
`.split("\n");

describe("fatura da usina", () => {
  it("meses em vários formatos", () => {
    expect(mesIso("SET/26")).toBe("2026-09");
    expect(mesIso("09/2026")).toBe("2026-09");
    expect(mesIso("dez/2025")).toBe("2025-12");
    expect(mesIso("13/2026")).toBeNull();
  });

  it("lê referência, histórico de 12 meses e demonstrativo FP/PT", () => {
    const f = lerFaturaTexto(FATURA);
    expect(f.mesReferencia).toBe("2026-09");
    expect(f.injetada["2026-09"]).toBe(300000);
    expect(f.injetada["2026-03"]).toBe(360100); // FP + PT
    expect(f.injetada["2025-10"]).toBe(0);
    expect(f.excedente["2026-04"]).toBe(348350);
    expect(f.consumo["2026-08"]).toBe(1210); // FP + PT
    expect(f.saldoKwh).toBe(0);
  });

  it("média em operação: excedente onde existe, injeção − consumo nos outros meses; tira entrada em operação", () => {
    const f = lerFaturaTexto(FATURA);
    expect(mesesEmOperacao(f.injetada).map(([m]) => m)[0]).toBe("2026-03"); // FEV (50 mil) é entrada parcial
    const a = aplicacaoDaFatura(f);
    expect(a.mesesUsados).toEqual(["2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"]);
    const esperado = (298900 + 308790 + 318680 + 328570 + 338460 + 348350 + (360100 - 1760)) / 7;
    expect(a.injecaoMensal).toBeCloseTo(esperado, 6);
    expect(a.perfilSazonal).toEqual([]); // menos de 12 meses em operação
  });

  it("compara rateio da fatura com a base", () => {
    const d = compararRateio(
      [
        { instalacao: "111111", key: "111111", pct: 50 },
        { instalacao: "222222", key: "222222", pct: 50 },
      ],
      [
        { key: "111111", instalacao: "111111", pctAtual: 50 },
        { key: "333333", instalacao: "333333", pctAtual: 50 },
      ],
    );
    expect(d.iguais).toBe(1);
    expect(d.soNaFatura.map((x) => x.key)).toEqual(["222222"]);
    expect(d.soNobase.map((x) => x.key)).toEqual(["333333"]);
  });
});

describe("tela da base", () => {
  const TXT = "Energia kWh\nEstimada\t4.000.000\nInjetada\t3.000.000\nCompensada 2.500.000\nSaldo Inicial 400.000\nSaldo Utilizado 10.000\nSaldo Vencido 0\nSaldo Adicionado 20.000\nSaldo Acumulado\n410.000\nGeração Realizada 3.500.000\nConsumo da Usina 20.000\nDivergência de Faturamento -500.000,0\nBalanço Energia Injetada 1.400.000";
  it("lê rótulo e valor (mesma linha ou linha seguinte)", () => {
    const v = lerPainelTexto(TXT);
    expect(v).toMatchObject({ estimada: 4000000, injetada: 3000000, compensada: 2500000, saldoInicial: 400000, saldoAcumulado: 410000, geracaoRealizada: 3500000, consumoUsina: 20000, divergencia: -500000 });
  });
  it("confere saldo e compara com a soma das UCs", () => {
    const v = lerPainelTexto(TXT);
    const c = checarPainel(v, { saldoUcs: 409000, compensadoUcsMes: 0, meses: 8, injecaoFaturaPeriodo: 3010000 });
    expect(c.find((x) => x.titulo.startsWith("Saldo fecha"))!.ok).toBe(true);
    expect(c.find((x) => x.titulo.startsWith("Saldo acumulado bate"))!.ok).toBe(true);
    expect(c.find((x) => x.titulo.startsWith("Injetada na tela"))!.ok).toBe(true);
    expect(c.find((x) => x.titulo.startsWith("Divergência"))!.ok).toBe(false); // −500 mil em 3 mi
  });
});

describe("nota de confiança e automação", () => {
  const f = lerFaturaTexto(FATURA);
  // soma dos 8 meses com injeção (FEV a SET) do layout fictício
  const PAINEL = "Estimada 3.000.000\nInjetada 2.360.300\nCompensada 2.000.000\nSaldo Inicial 100.000\nSaldo Utilizado 5.000\nSaldo Vencido 0\nSaldo Adicionado 15.000\nSaldo Acumulado 110.000\nGeração Realizada 2.500.000\nConsumo da Usina 10.000\nDivergência de Faturamento -1.000\nBalanço Energia Injetada 300.000";

  it("fatura coerente tem nota alta; excedente que não fecha derruba a nota", () => {
    const s = scoreFatura(f);
    expect(s.score).toBeGreaterThanOrEqual(80);
    const ruim = { ...f, excedente: { ...f.excedente, "2026-09": 200000 } };
    expect(scoreFatura(ruim).score).toBeLessThan(s.score);
  });

  it("descobre os meses do período da tela cruzando com a fatura", () => {
    expect(inferirMeses(2360300, f.injetada)).toEqual({ meses: 8, diferenca: 0 });
    expect(inferirMeses(9_999_999, f.injetada)).toBeNull();
  });

  it("tela com saldo que fecha e injetada que bate tem nota alta; dígito errado derruba", () => {
    const v = lerPainelTexto(PAINEL);
    const ok = scorePainel({ valores: v, meses: 8, fonte: "imagem", lidoEm: "" }, f.injetada);
    expect(ok.score).toBeGreaterThanOrEqual(80);
    const errado = scorePainel({ valores: { ...v, saldoAcumulado: 119000 }, meses: 8, fonte: "imagem", lidoEm: "" }, f.injetada);
    expect(errado.score).toBeLessThan(NOTA);
  });

  it("aplica fatura e tela sozinho quando a nota é alta e respeita edição manual", () => {
    const base = usinaVazia("UFV TESTE");
    const u = autoAplicar({ ...base, fatura: f, painel: { valores: lerPainelTexto(PAINEL), meses: null, fonte: "texto", lidoEm: "" } });
    expect(u.painel!.meses).toBe(8);
    expect(u.painel!.mesesInferidos).toBe(true);
    expect(u.fontePeriodo).toBe("painel");
    expect(u.meses).toBe(8);
    expect(u.energiaInjetadaPeriodo).toBe(2360300);
    expect(u.fonteInjecao).toBe("fatura");
    expect(u.injecaoMensalProjetada).toBe(Math.round(aplicacaoDaFatura(f).injecaoMensal!));
    const manual = autoAplicar({ ...base, injecaoMensalProjetada: 123, fonteInjecao: "manual", fatura: f });
    expect(manual.injecaoMensalProjetada).toBe(123);
  });
});

const NOTA = 70;

describe("demanda da usina (fatura)", () => {
  it("lê contratada, registrada, ultrapassagem e a despesa", async () => {
    const { lerDemanda, demandaSugerida } = await import("@/modules/rateio/demanda");
    const linhas = [
      "(4U) Demanda  KW  10,000  25,000000  250,00  207,50 4,12  0,89  10,40  250,00 17,00  42,50 20,000000",
      "(5N) Diferença da Demanda Contratada  KW  990,000  20,000000  19.800,00  19.799,99 4,12  0,89  991,98  0,00  0,00  0,00 19,000000",
      "(65) Ultrapassagem de Demanda Injetada  KW  2.000,000  9,000000  18.000,00  18.000,00 4,12  0,89  901,80  0,00  0,00  0,00 8,500000",
      "Demandas  Ponta (PT) Fora Ponta (FP)",
      "Demanda  1000 KW",
      "Número Medidor  99999999 Amarela R$ 0,01900  30  Medida  10KW  10KW",
      "Constante de Faturamento  0,40  Demanda de Injeção  1000 KW  Medida G  0KW  3.000KW",
      "Faturada  1.000KW",
      "Ultrapassagem",
      "2.000KW",
    ];
    const d = lerDemanda(linhas)!;
    expect(d.contratadaKw).toBe(1000);
    expect(d.contratadaConsumoKw).toBe(1000);
    expect(d.registradaKw).toBe(3000);
    expect(d.registradaConsumoKw).toBe(10);
    expect(d.ultrapassagemKw).toBe(2000);
    expect(d.despesaUltrapassagem).toBe(18000);
    expect(d.itens.map((i) => i.codigo)).toEqual(["4U", "5N", "65"]);
    expect(demandaSugerida(d)).toBe(3000);
    expect(lerDemanda(["Consumo 123 kWh"])).toBeNull();
  });

  it("autoAplicar leva a demanda da fatura para a usina e gera o alerta", async () => {
    const { lerFaturaTexto } = await import("@/modules/rateio/fatura");
    const { autoAplicar } = await import("@/modules/rateio/automacao");
    const { usinaVazia } = await import("@/modules/rateio/grid");
    const { analisarProjeto } = await import("@/modules/rateio/engine");
    const { PARAMETROS_PADRAO } = await import("@/modules/rateio/types");
    const f = lerFaturaTexto(["(65) Ultrapassagem de Demanda Injetada KW 2.000,000 9,000000 18.000,00 18.000,00", "Demanda de Injeção 1000 KW Medida G 0KW 3.000KW"], "f.pdf");
    const u = autoAplicar({ ...usinaVazia("U"), meses: 1, energiaInjetadaPeriodo: 1000, ucs: [{ key: "1", usina: "", idUnidade: "", instalacao: "1", apelido: "", subgrupo: "B3", pctAtual: 100, saldoKwh: 0, compensavelKwh: 900, compensadoKwh: 0 }], fatura: f });
    expect(u.demanda).toMatchObject({ contratadaKw: 1000, registradaKw: 3000, despesaUltrapassagem: 18000, fonte: "fatura" });
    // fatura salva sem a demanda lida (versão antiga) mas com o texto: relê
    const semDemanda = { ...f, demanda: undefined };
    expect(autoAplicar({ ...u, demanda: null, fatura: semDemanda }).demanda?.registradaKw).toBe(3000);
    // digitada não é sobrescrita
    expect(autoAplicar({ ...u, demanda: { ...u.demanda!, contratadaKw: 4000, fonte: "manual" } }).demanda?.contratadaKw).toBe(4000);
    const r = analisarProjeto([u], [], { ...PARAMETROS_PADRAO, metodo: "proporcional" }).usinas[0];
    expect(r.alertas.some((a) => a.codigo === "ultrapassagem_demanda")).toBe(true);
  });
});

describe("fatura em outros formatos (RGE/CPFL)", () => {
  // trechos no formato da RGE Sul, sem dados de cliente
  const linhas = [
    "RGE SUL DISTRIBUIDORA DE ENERGIA S.A.",
    "JUL/2026  13/08/2026  R$ 10.000,00",
    "Consumo Ponta [KWh] - TUSD JUL/26  kWh  200,0000  1,80000000  2,25000000  450,00  450,00  17,00  76,50  3,41  14,50",
    "Demanda [kW] - TUSD JUL/26  kW  25,0000  28,00000000  30,00000000  750,00  6,21  28,95 Demanda kW  30",
    "Demanda [kW] - TUSD JUL/26  kW  5,0000  28,00000000  36,00000000  180,00  180,00  17,00  30,60  1,25  5,60 Geração kW  1.000",
    "11111111  Demanda Ativa - kW  Ponta  000008  000008  0,60000  5",
    "11111111  Energia Injetada - kW  Ponta  000100  000101  6,00000  6",
    "11111111  Energia Injetada - kW Fora Ponta  100000  120000  6,00000  120.000",
    "Mínimo  20.000  kWh Injetado Ponta  7  www.exemplo.com.br",
    "Máximo  25.000  kWh Injetado FPonta  120.002",
    "Consumo Ponta - [kWh]  N° DIAS FAT  Consumo Fora de Ponta - [kWh] N° DIAS FAT  Demanda - [kW]  Nº DIAS FAT",
    "JUL 26 llllllllllll  200,00  31  JUL 26 lllllllllll  1100,00  31  JUL 26 llllllll  5,00  31",
    "JUN 26 llllllllll  210,00  30  JUN 26 lllllllll  1000,00  30  JUN 26 llllllll  5,00  30",
    "AGO 25 llllllllll  250,00  31  AGO 25 lllllllll  1600,00  31  AGO 25  0,00  31",
    "Saldo em Energia da Instalação: Ponta 0,0000000000 kWh  Caso não ocorra o débito utilize esta conta para pagamento.",
    "Fora Ponta 30.000,0000000000 kWh",
  ];

  it("lê injetada do mês, confere com o medidor e monta o histórico do gráfico", async () => {
    const { lerFaturaTexto, scoreFatura, aplicacaoDaFatura } = await import("@/modules/rateio/fatura");
    const f = lerFaturaTexto(linhas, "rge.pdf");
    expect(f.distribuidora).toBe("RGE");
    expect(f.mesReferencia).toBe("2026-07");
    expect(f.injetada["2026-07"]).toBe(120009);
    expect(f.injetadaMedidor).toBe(120006);
    expect(f.saldoKwh).toBe(30000);
    expect(f.consumo["2026-07"]).toBe(1300);
    expect(f.consumo["2026-06"]).toBe(1210);
    expect(f.consumo["2025-08"]).toBe(1850);
    expect(aplicacaoDaFatura(f).injecaoMensal).toBe(120009 - 1300);
    const s = scoreFatura(f);
    expect(s.score).toBeGreaterThanOrEqual(70);
    expect(s.itens.some((i) => /medidor/.test(i.texto) && i.ok)).toBe(true);
    expect(f.demanda).toMatchObject({ contratadaKw: 1000, contratadaConsumoKw: 30, registradaConsumoKw: 5, despesaUltrapassagem: 0 });
    expect(f.demanda!.itens.map((i) => i.valor)).toEqual([750, 180]);
  });

  it("fatura de 1 mês não substitui a média do período da tela da base", async () => {
    const { lerFaturaTexto } = await import("@/modules/rateio/fatura");
    const { autoAplicar } = await import("@/modules/rateio/automacao");
    const { usinaVazia } = await import("@/modules/rateio/grid");
    const f = lerFaturaTexto(linhas, "rge.pdf");
    const so = autoAplicar({ ...usinaVazia("U"), fatura: f });
    expect(so.injecaoMensalProjetada).toBe(120009 - 1300);
    const comPainel = autoAplicar({ ...so, fontePeriodo: "painel", meses: 6, energiaInjetadaPeriodo: 700000, painel: { valores: { injetada: 700000 }, meses: 6, fonte: "texto", lidoEm: "" } as never });
    expect(comPainel.injecaoMensalProjetada).toBeNull();
    expect(comPainel.fonteInjecao).toBeNull();
  });
});

describe("leitura adaptativa: IA + layout aprendido", () => {
  // layout fictício de uma distribuidora que as regras não conhecem
  const fatura = (inj: number, saldo: number, mes: string) => [
    "DISTRIBUIDORA EXEMPLO DE ENERGIA S.A.",
    `Mês de referência: ${mes}`,
    `Geração própria entregue à rede (Inj FP) kWh ${inj.toLocaleString("pt-BR")}`,
    "Geração própria entregue à rede (Inj P) kWh 120",
    `Créditos de energia disponíveis (saldo) kWh ${saldo.toLocaleString("pt-BR")}`,
    "Leitura anterior 123456 Leitura atual 125000",
  ];

  it("só aceita da IA números que estão na fatura", async () => {
    const { validarIa } = await import("@/modules/rateio/fatura-ia");
    const v = validarIa({ distribuidora: "EXEMPLO", mesReferencia: "2026-07", injetada: [98765, 120], saldo: [5555], demandaContratada: [999999] }, fatura(98765, 4321, "07/2026"));
    expect(v.componentes.injetada).toEqual([98765, 120]);
    expect(v.componentes.saldo).toBeUndefined();
    expect(v.descartados).toEqual(["saldo", "demandaContratada"]);
  });

  it("aprende o layout com a IA e lê a próxima fatura sem IA", async () => {
    const { lerFaturaTexto, scoreFatura } = await import("@/modules/rateio/fatura");
    const { validarIa, mesclarIa } = await import("@/modules/rateio/fatura-ia");
    const { aprenderLayout } = await import("@/modules/rateio/layout");
    // 1ª fatura: regras não acham a injetada; a IA lê
    const l1 = fatura(98765, 4321, "07/2026");
    const f1 = lerFaturaTexto(l1, "a.pdf");
    expect(Object.keys(f1.injetada)).toHaveLength(0);
    const ia = validarIa({ distribuidora: "EXEMPLO", mesReferencia: "2026-07", injetada: [98765, 120], saldo: [4321] }, l1);
    const f1b = mesclarIa(f1, ia);
    expect(f1b.injetada["2026-07"]).toBe(98885);
    expect(f1b.saldoKwh).toBe(4321);
    expect(f1b.camposIa).toContain("injetada");
    const layout = aprenderLayout(null, "EXEMPLO", l1, ia.componentes, true);
    expect(layout.campos.injetada?.[0]).toHaveLength(2);
    expect(layout.leiturasIa).toBe(1);
    // 2ª fatura, outros números: o layout aprendido lê tudo, sem IA
    const f2 = lerFaturaTexto(fatura(87654, 1234, "08/2026"), "b.pdf", [layout]);
    expect(f2.mesReferencia).toBe("2026-08");
    expect(f2.injetada["2026-08"]).toBe(87774);
    expect(f2.saldoKwh).toBe(1234);
    expect(f2.camposAprendidos).toEqual(expect.arrayContaining(["injetada", "saldo"]));
    expect(f2.distribuidora).toBe("EXEMPLO");
    expect(scoreFatura(f2).score).toBeGreaterThanOrEqual(70);
  });

  it("regras e IA concordando contam como conferência; divergindo, avisam", async () => {
    const { lerFaturaTexto, scoreFatura } = await import("@/modules/rateio/fatura");
    const { validarIa, mesclarIa } = await import("@/modules/rateio/fatura-ia");
    const linhas = ["RGE SUL", "JUL/2026  13/08/2026  R$ 1,00", "Máximo  25.000  kWh Injetado FPonta  120.002", "Mínimo 20.000 kWh Injetado Ponta  7"];
    const f = lerFaturaTexto(linhas, "r.pdf");
    const ok = mesclarIa(f, validarIa({ injetada: [120002, 7] }, linhas));
    expect(ok.conferenciaIa).toBe("ok");
    expect(scoreFatura(ok).itens.some((i) => /Regras e IA leram a mesma/.test(i.texto) && i.ok)).toBe(true);
    const div = mesclarIa(f, validarIa({ injetada: [25000] }, linhas));
    expect(div.conferenciaIa).toBe("divergente");
    expect(div.avisos.some((a) => /confira/.test(a))).toBe(true);
  });

  it("anonimiza documento, instalação, chave e contato antes de mandar para a IA", async () => {
    const { anonimizarFatura } = await import("@/modules/rateio/fatura-ia");
    const out = anonimizarFatura([
      "INSC.EST: 0912345678 / CNPJ: 11.222.333/0001-81",
      "Número da UC 1.234.567.890-12",
      "35260811222333000181660001000000011000000017",
      "contato@exemplo.com.br (11) 3333-4444",
      "kWh Injetado FPonta 120.002",
    ]);
    expect(out.join("\n")).not.toMatch(/11\.222\.333|1\.234\.567\.890-12|3526081122233|exemplo\.com|3333-4444/);
    expect(out).toContain("kWh Injetado FPonta 120.002");
  });
});

describe("recorte da base com fatura de 1 mês (RGE)", () => {
  it("aplica Estimada → contratada e Injetada → injetada do período, sem travar a nota", async () => {
    const { autoAplicar } = await import("@/modules/rateio/automacao");
    const { scorePainel } = await import("@/modules/rateio/painel");
    const { usinaVazia } = await import("@/modules/rateio/grid");
    const valores = { estimada: 4000000, injetada: 3000000, compensada: 2500000, saldoInicial: 400000, saldoUtilizado: 10000, saldoVencido: 0, saldoAdicionado: 20000, saldoAcumulado: 410000, geracaoRealizada: 3500000, consumoUsina: 20000, divergencia: -480000, balancoInjetada: 1400000 };
    const painel = { valores, meses: null, fonte: "imagem" as const, lidoEm: "" };
    const umMes = { "2026-07": 120009 };
    const s = scorePainel(painel, umMes);
    expect(s.score).toBeGreaterThanOrEqual(70);
    const u = autoAplicar({ ...usinaVazia("U"), painel, fatura: { injetada: umMes, excedente: {}, consumo: {} } as never });
    expect(u.energiaContratadaPeriodo).toBe(4000000);
    expect(u.energiaInjetadaPeriodo).toBe(3000000);
    expect(u.energiaGeradaPeriodo).toBe(3500000);
    expect(u.fontePeriodo).toBe("painel");
  });
});

describe("período da base × fatura de 1 mês", () => {
  it("com os meses informados, usa a média do período e não o mês isolado", async () => {
    const { autoAplicar } = await import("@/modules/rateio/automacao");
    const { injecaoMensal } = await import("@/modules/rateio/engine");
    const { usinaVazia } = await import("@/modules/rateio/grid");
    const fatura = { injetada: { "2026-07": 120009 }, excedente: {}, consumo: { "2026-07": 1300 }, mesReferencia: "2026-07", distribuidora: "RGE", avisos: [], rateio: [], tabelas: [], saldoKwh: null, injetadaMedidor: 120006, arquivo: "", lidaEm: "" };
    const so = autoAplicar({ ...usinaVazia("U"), fatura } as never);
    expect(injecaoMensal(so)).toBe(120009 - 1300);
    const comPeriodo = autoAplicar({ ...so, meses: 6, energiaInjetadaPeriodo: 720000, fontePeriodo: "manual" });
    expect(comPeriodo.injecaoMensalProjetada).toBeNull();
    expect(injecaoMensal(comPeriodo)).toBe(120000);
  });
});

describe("origem da injeção do estudo", () => {
  it("explica a conta: período do recorte, digitada ou fatura", async () => {
    const { origemInjecao } = await import("@/modules/rateio/origem");
    const { usinaVazia } = await import("@/modules/rateio/grid");
    const base = usinaVazia("U");
    expect(origemInjecao({ ...base, meses: 7, energiaInjetadaPeriodo: 980000, fontePeriodo: "painel" })).toBe('980.000 kWh ("Injetada" do recorte da base) ÷ 7 meses = 140.000 kWh/mês.');
    expect(origemInjecao({ ...base, injecaoMensalProjetada: 150000, fonteInjecao: "manual" })).toMatch(/Digitada.*150\.000/);
    expect(origemInjecao(base)).toMatch(/Falta a injeção/);
  });
});

describe("fatura no formato Equatorial", () => {
  const linhas = [
    "GRUPO DE TENSÃO: A SUBGRUPO: A4  TIPO DE FORNECIMENTO: TRIFÁSICO",
    "09/2026  08/10/2026  R$ 40.000,00",
    "1.000.000.008-41: Saldo do Mês Geral Ponta: 10.50 , Saldo Acumulado Geral Ponta: 1.500,50, Saldo atualizado a expirar de 1.400,00 na ref 03/31  Unidade Consumidora geradora",
    "30000.25 , Saldo Acumulado Geral Fora Ponta: 600000,25, Saldo atualizado a expirar de 400000,50 na ref 03/31",
    "Demanda Contratada Única (kW): 30,00",
    "Demanda de Geração (kW)  2.800  15,000000  12,000000  900,00  8.000,00  42.000,00",
    "Dem. de Geração (kW): 3.000,00",
    "11111111  Ener. Inje. F. Ponta  Consumo Ativo Gerado FP 10.000.000 11.200.000 0,4200 504.000,00 kWh",
    "11111111  Ener. Inje. Ponta  Consumo Ativo Gerado NP  50.000  51.500  0,4200  630,00 kWh",
    "11111111  Consumo Fora Ponta  Consumo Ativo FP Reg  300.000  304.000  0,4200 1.680,00 kWh",
    "11111111  Consumo Ponta  Consumo Ativo NP Reg  70.000  70.700  0,4200  294,00 kWh",
    "11111111  Dem. Geração Fora Pta  Demanda Geração FP Reg  0  1.700  1,6800  2.856,00 kW  Média dos 12 meses (kWh): 1.900,00",
    "EQUATORIAL ALAGOAS DISTRIB. DE ENERGIA S.A.",
    "MÊS  PONTA  FORA PONTA  REATIVO EXCEDENTE  PONTA/TOT FORA PONTA  REATIVO EXCEDENTE CONSUMO  REATIVO EXCEDENTE  PONTA  FORA PONTA",
    "SET  6,72  8,40  0,00  294,00  1.680,00  650,00  0,00  0,00  630,00  504.000,00",
    "AGO  8,40  6,72  0,00  300,00  1.700,00  700,00  0,00  0,00  1.000,00  520.000,00",
    "JUL  6,72  6,72  0,00  310,00  1.650,00  720,00  0,00  0,00  600,00  510.000,00",
  ];

  it("acha as colunas do histórico pelo medidor, o saldo acumulado e a demanda de geração", async () => {
    const { lerFaturaTexto, scoreFatura } = await import("@/modules/rateio/fatura");
    const f = lerFaturaTexto(linhas, "eq.pdf");
    expect(f.distribuidora).toBe("EQUATORIAL");
    expect(f.mesReferencia).toBe("2026-09");
    expect(f.injetada["2026-09"]).toBeCloseTo(504630, 2);
    expect(f.injetada["2026-08"]).toBeCloseTo(521000, 2);
    expect(f.injetada["2026-07"]).toBeCloseTo(510600, 2);
    expect(f.consumo["2026-09"]).toBeCloseTo(1974, 2);
    expect(f.saldoKwh).toBeCloseTo(601500.75, 2);
    expect(f.demanda).toMatchObject({ contratadaKw: 3000, contratadaConsumoKw: 30, registradaKw: 2856, despesaUltrapassagem: 0 });
    const s = scoreFatura(f);
    expect(s.itens.some((i) => /medidor/.test(i.texto) && i.ok)).toBe(true);
  });
});

describe("resposta da IA em formatos variados", () => {
  it("aceita número solto, texto BR, objeto por posto, resposta embrulhada e mês em outros formatos", async () => {
    const { faturaIaSchema } = await import("@/modules/rateio/fatura-ia");
    const r = faturaIaSchema.parse({
      fatura: {
        distribuidora: "EQUATORIAL",
        mesReferencia: "09/2026",
        injetada: { ponta: 630.5, foraPonta: "504.000,25" },
        saldo: "600000,25",
        demandaContratada: 3000,
        consumoUsina: null,
        historico: [{ mes: "SET/26", injetada: [630.5, 504000.25] }, { mes: "AGO/2026", injetada: 521000.5 }],
        extra: "ignorado",
      },
    });
    expect(r.mesReferencia).toBe("2026-09");
    expect(r.injetada).toEqual([630.5, 504000.25]);
    expect(r.saldo).toEqual([600000.25]);
    expect(r.demandaContratada).toEqual([3000]);
    expect(r.consumoUsina).toBeNull();
    expect(r.historico.map((h) => h.mes)).toEqual(["2026-09", "2026-08"]);
    // resposta vazia ou estranha não quebra
    expect(faturaIaSchema.parse("texto").injetada).toBeNull();
  });
});

describe("fatura Neoenergia (Coelba/Celpe)", () => {
  it("lê o mês de referência e a injetada da frase da unidade geradora", () => {
    const celpe = lerFaturaTexto([
      "REF:MÊS/ANO TOTAL A PAGAR R$ VENCIMENTO",
      "09/2026 20.000,50 23/11/2026",
      "Unidade Microgeração. Energia injetada no mes FP 500 .100,10 NP 0,00 kWh.",
      "Unidade Microgeração. Energia injetada no mes FP 500 .100,10 NP 0,00 kWh.",
    ]);
    expect(celpe.mesReferencia).toBe("2026-09");
    expect(celpe.injetada["2026-09"]).toBeCloseTo(500100.1, 1);
    const coelba = lerFaturaTexto([
      "REF:MÊS/ANO TOTAL A PAGAR R$ VENCIMENTO",
      "09/2026 100.000,50 10/11/2026",
      "UNIDADE PRINCIPAL - MMGH: Energia injetada no mes 700100,8kWh. Saldo para o proximo ciclo 700000kWh.",
    ]);
    expect(coelba.injetada["2026-09"]).toBeCloseTo(700100.8, 1);
  });
});

import { chavesDeInstalacao } from "@/modules/rateio/grid";
describe("lista de desligadas", () => {
  it("acha as instalações pela coluna ou, sem cabeçalho, pelos números longos", () => {
    expect(chavesDeInstalacao([["Nome", "Instalação"], ["A", "4.111.222.333-02"], ["B", "7000000028"]])).toEqual(["411122233302", "7000000028"]);
    expect(chavesDeInstalacao([["7.111.222.333-79"], ["texto"], ["12"]])).toEqual(["711122233379"]);
  });
});

import { importarSheets } from "@/modules/rateio/grid";
describe("base de UCs pelo export de faturas da base", () => {
  it("lê UC, Endereço ID, kWh Total e a ligação da Classe Tarifária; média de vários meses", () => {
    const h = ["UC", "Endereço ID", "Concessionária", "Mês de Referência", "Status", "Classe Tarifária", "Mercado", "Usina", "Tipo de Tensão", "kWh Total"];
    const imp = importarSheets([
      {
        name: "Faturas",
        grid: [
          h,
          ["1234567890123", "LOJA_0001", "CEMIG", "09/2026", "Ativa", "Trifásico", "Cativo", "", "B - Baixa Tensão", "3000"],
          ["1234567890123", "LOJA_0001", "CEMIG", "10/2026", "Ativa", "Trifásico", "Cativo", "", "B - Baixa Tensão", "3400"],
          ["223344556677", "LOJA_0002", "CEMIG", "10/2026", "Ativa", "Bifásico", "Cativo", "CGH PEDRA LISA", "Geração Distribuida", "4423"],
        ],
      },
    ]);
    expect(imp.candidatas).toHaveLength(2);
    const [a, b] = imp.candidatas;
    expect(a.ligacao).toBe("tri");
    expect(a.mediaKwh).toBe(3200);
    expect(a.compensavelKwh).toBe(3100);
    expect(b.naUsinaGd).toBe("CGH PEDRA LISA");
  });

  it("desligadas também pelo Endereço ID (aba sem número de UC)", () => {
    expect(chavesDeInstalacao([["id", "tx_Apelido", "Usina"], [1001, "LOJA_0144", "UFV X"], [1, "NULL", ""]])).toEqual(["ap:LOJA_0144"]);
    expect(chavesDeInstalacao([["EndID", "UC"], ["LOJA_0003", 4000000001]])).toEqual(["ap:LOJA_0003", "4000000001"]);
  });
});
