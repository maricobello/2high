import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { calcularRateio, initSync, paramsPadrao } from "../public/rateio-gd/pkg/rateio_core.js";
import { anexarMeses } from "../public/rateio-gd/faturas.js";
import { ErroPlanilha, ErroSemUsinas, lerJson, lerPlanilha } from "../public/rateio-gd/planilha.js";

// Base de faturas do mês, solta junto com o export das UCs e a planilha das usinas: dela saem as UCs novas. Dados fictícios.
type Celula = string | number;
type Aba = Celula[][];
type Escolhas = Parameters<typeof lerPlanilha>[2];
const COMP = "2026-11";
const USINAS: Aba = [
  ["Usina", "Distribuidora", "Contratada", "Gerada média"],
  ["UFV CEDRO", "LIGHT", 30000, 28000],
  ["UFV OPALA", "CELESC", 20000, 21000],
];
const UCS: Aba = [
  ["Nº Instalação", "Usina", "% do Rateio", "Saldo", "Consumo compensável"],
  ["771001", "UFV CEDRO", 60, 900, 12000],
  ["771002", "UFV CEDRO", 40, 0, 9000],
  ["772001", "UFV OPALA", 100, 5400, 18000],
];
const TITULOS = ["UC", "Endereço ID", "Concessionária", "Mês de Referência", "Status", "Classe Tarifária", "Mercado", "Usina", "Tipo de Tensão", "kWh Total"];
const PADRAO: Record<string, Celula> = { "Endereço ID": "LOJA", Concessionária: "LIGHT", "Mês de Referência": "11/2026", Status: "Ativa", "Classe Tarifária": "Trifásico", Mercado: "Cativo", Usina: "", "Tipo de Tensão": "B - Baixa Tensão" };
/** Uma fatura: a UC, os kWh e o que foge do padrão (ativa, cativa, trifásica, na Light, sem usina). */
const fatura = (uc: string, kwh: Celula, difere: Record<string, Celula> = {}): Celula[] => TITULOS.map((t) => (t === "UC" ? uc : t === "kWh Total" ? kwh : (difere[t] ?? PADRAO[t])));
const faturas = (...linhas: Celula[][]): Aba => [TITULOS, ...linhas];
const arquivo = (nome: string, matriz: Aba) => ({ nome, abas: [{ nome: "Planilha1", matriz }] });
const ler = (base: Aba, { ucs = UCS, usinas = USINAS, escolhas }: { ucs?: Aba; usinas?: Aba; escolhas?: Escolhas } = {}) =>
  lerPlanilha([arquivo("faturas.xlsx", base), arquivo("ucs.xlsx", ucs), arquivo("usinas.xlsx", usinas)], COMP, escolhas);
type Lida = ReturnType<typeof ler>;
const novas = (r: Lida) => r.ucs.filter((u) => u.usinaId === null);
const item = (r: Lida, codigo: string) => r.conferencia.find((x) => x.codigo === codigo);
const alertas = (r: Lida) => r.conferencia.filter((x) => x.severidade === "erro" || x.severidade === "alerta").map((x) => x.codigo);
function recusa(f: () => unknown): ErroPlanilha & ErroSemUsinas {
  try {
    f();
  } catch (e) {
    return e as ErroPlanilha & ErroSemUsinas;
  }
  throw new Error("devia ter sido recusado");
}

describe("base de faturas: o que ela diz das UCs que já estão nas usinas", () => {
  const UCS5: Aba = [UCS[0], ...["771001", "771002", "771003", "771004", "771005"].map((i): Celula[] => [i, "UFV CEDRO", 20, 0, 5000]), ["772001", "UFV OPALA", 100, 5400, 18000]];
  const base = (...difere: Record<string, Celula>[]) => faturas(...difere.map((d, i) => fatura(`77100${i + 1}`, 5100, d)));

  it("desativada sai do rateio, e a Validação diz qual é", () => {
    initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
    const r = ler(base({}, { Status: "Desligada" }, {}, {}, {}), { ucs: UCS5 });
    expect(r.ucs.filter((u) => !u.ativa).map((u) => u.instalacao)).toEqual(["771002"]);
    expect(item(r, "P21")).toMatchObject({ severidade: "alerta", detalhe: "1 UC de UFV CEDRO: 771002" });
    const res = JSON.parse(calcularRateio(JSON.stringify({ competencia: COMP, usinas: r.usinas, ucs: r.ucs, params: JSON.parse(paramsPadrao()) })));
    expect(res.linhas.find((l: { instalacao: string }) => l.instalacao === "771002")).toMatchObject({ acao: "Zerar", motivo: "desativada", pctNovo: 0 });
  });

  it("no mercado livre ou sem fatura só avisa: quem decide é a pessoa", () => {
    const r = ler(base({}, {}, { Mercado: "Livre", Usina: "UFV CEDRO" }), { ucs: UCS5 });
    expect(r.ucs.every((u) => u.ativa && u.temFatura)).toBe(true);
    expect(item(r, "P22")).toMatchObject({ severidade: "alerta", detalhe: "1 UC de UFV CEDRO: 771003" });
    expect(item(r, "P23")).toMatchObject({ severidade: "alerta", detalhe: "2 UCs de UFV CEDRO: 771004, 771005" });
  });

  it("fatura baixada, cancelada ou suspensa não quer dizer UC desativada: ninguém sai do rateio", () => {
    const r = ler(base({ Status: "Baixada" }, { Status: "Cancelada" }, { Status: "Suspensa" }, {}, {}), { ucs: UCS5 });
    expect(r.ucs.every((u) => u.ativa)).toBe(true);
    expect(item(r, "P21")).toBeUndefined();
  });

  it("base que traz só parte das UCs da concessão foi filtrada: não diz que falta fatura", () => {
    expect(item(ler(base({}, {}), { ucs: UCS5 }), "P23")).toBeUndefined();
    expect(item(ler(faturas(fatura("881001", 3100)), { ucs: UCS5 }), "P23")).toBeUndefined();
  });

  it("vale a fatura mais nova, e os avisos continuam ao voltar do JSON", () => {
    const r = ler(faturas(...["771001", "771002", "771003", "771004", "771005"].map((i) => fatura(i, 5100)), fatura("771002", 5100, { "Mês de Referência": "10/2026", Status: "Inativa" }), fatura("771001", 0, { "Mês de Referência": "12/2026", Status: "Inativa" })), { ucs: UCS5 });
    expect(r.ucs.filter((u) => !u.ativa).map((u) => u.instalacao)).toEqual(["771001"]);
    const volta = lerJson(JSON.stringify({ competencia: COMP, ...r, params: {} }));
    expect(item(volta as Lida, "P21")?.detalhe).toBe("1 UC de UFV CEDRO: 771001");
    expect(volta.ucs.filter((u) => !u.ativa).map((u) => u.instalacao)).toEqual(["771001"]);
  });
});

describe("base de faturas com vários meses: consumo mês a mês de cada UC", () => {
  const meses = (uc: string, kwh: Record<string, number>, difere: Record<string, Celula> = {}) => Object.entries(kwh).map(([m, v]) => fatura(uc, v, { ...difere, "Mês de Referência": m }));
  const serieDe = (r: Pick<Lida, "ucs">, uc: string) => (r.ucs.find((u) => u.instalacao === uc) as { historicoCompensavelKwh?: (number | null)[] }).historicoCompensavelKwh;
  // 771001: compensável 12.000 no export; faturas com média de 6.000 acima do mínimo → fator 2, e outubro sem fatura
  const base = faturas(...meses("771001", { "07/2026": 4100, "08/2026": 6100, "09/2026": 8100, "11/2026": 6100 }), ...meses("881001", { "08/2026": 3100, "09/2026": 3100, "10/2026": 3100, "11/2026": 3100 }), ...meses("771002", { "10/2026": 9100, "11/2026": 9100 }));

  it("vai do mês mais antigo à competência, com a média igual ao compensável do export e vazio no mês sem fatura", () => {
    const r = ler(base);
    expect(serieDe(r, "771001")).toEqual([8000, 12000, 16000, null, 12000]);
    expect(serieDe(r, "881001")).toEqual([null, 3000, 3000, 3000, 3000]);
    expect(r.ucs.find((u) => u.instalacao === "771001")?.compensavelKwhMes).toBe(12000);
    expect(item(r, "P24")).toMatchObject({ severidade: "info", detalhe: "2 de 4 UCs, de 07/2026 a 11/2026" });
  });

  it("menos de 4 meses não é histórico; mês depois da competência e ano errado não entram", () => {
    const r = ler(base);
    expect(serieDe(r, "771002")).toBeUndefined();
    expect(serieDe(r, "772001")).toBeUndefined();
    expect(item(ler(faturas(fatura("771001", 9100))), "P24")).toBeUndefined();
    const fora = ler(faturas(...meses("771001", { "07/2016": 9, "08/2026": 6100, "09/2026": 6100, "10/2026": 6100, "11/2026": 6100, "12/2026": 9100 })));
    expect(serieDe(fora, "771001")).toEqual([12000, 12000, 12000, 12000]);
  });

  it("o mês a mês escrito na planilha das UCs vale mais que o das faturas", () => {
    const ucs: Aba = [[...UCS[0], "Consumo 10/2026", "Consumo 11/2026"], [...UCS[1], 11000, 13000], [...UCS[2], 9000, 9000], [...UCS[3], 18000, 18000]];
    const r = ler(base, { ucs });
    expect(serieDe(r, "771001")).toEqual([11000, 13000]);
    expect(serieDe(r, "881001")).toBeUndefined(); // séries de tamanhos diferentes não se misturam
    expect(item(r, "P24")).toBeUndefined();
  });

  it("aguenta base grande: 12 mil UCs com 12 meses", () => {
    const linha = (mes: number) => ({ aba: { pos: { compensavelKwhMes: 0 } }, mes });
    const porMes = new Map(Array.from({ length: 12 }, (_, m) => [m + 1, linha(m + 1)]));
    const ucs = Array.from({ length: 12000 }, () => ({ compensavelKwhMes: 100 }));
    expect(anexarMeses(ucs, () => porMes, 12, () => 50)).toEqual({ ucs: 12000, inicio: 1 });
  });

  it("UC sem fatura nos 3 últimos meses da base: a da usina vira aviso, a nova não entra", () => {
    const todas = { "06/2026": 5100, "07/2026": 5100, "08/2026": 5100, "09/2026": 5100, "10/2026": 5100, "11/2026": 5100 };
    const ate = (m: string) => Object.fromEntries(Object.entries(todas).filter(([x]) => x <= m));
    const ucs: Aba = [UCS[0], ["771001", "UFV CEDRO", 40, 0, 5000], ["771002", "UFV CEDRO", 30, 0, 5000], ["771003", "UFV CEDRO", 30, 0, 5000], UCS[3]];
    // mês errado no futuro não faz as outras parecerem antigas
    const r = ler(faturas(...meses("771001", todas), ...meses("771002", ate("09/2026")), ...meses("771003", ate("08/2026")), ...meses("881001", ate("08/2026")), ...meses("881002", { ...ate("09/2026"), "11/2062": 5100 })), { ucs });
    expect(item(r, "P23")?.detalhe).toBe("1 UC de UFV CEDRO: 771003");
    expect(r.ucs.find((u) => u.instalacao === "771003")?.ativa).toBe(true);
    expect(novas(r).map((u) => u.instalacao)).toEqual(["881002"]);
    expect(item(r, "P20")?.detalhe).toBe("Faturas (faturas.xlsx): 1 de 5 UCs pode entrar; fora, 3 já em usina, 1 sem fatura nos 3 últimos meses");
  });

  it("liga a comparação do cenário Estável, e volta igual do JSON", () => {
    initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
    const r = ler(base), calc = (ucs: Lida["ucs"]) => JSON.parse(calcularRateio(JSON.stringify({ competencia: COMP, usinas: r.usinas, ucs, params: JSON.parse(paramsPadrao()) })));
    expect(calc(r.ucs).backtest).toMatchObject({ meses: 5, ucsComHistorico: 2 });
    expect(calc(ler(faturas(fatura("881001", 3100))).ucs).backtest ?? null).toBeNull();
    expect(serieDe(lerJson(JSON.stringify({ competencia: COMP, ...r, params: {} })), "771001")).toEqual([8000, 12000, 16000, null, 12000]);
  });
});

describe("base de faturas: consumo compensável da UC nova", () => {
  it("é o consumo menos o mínimo da ligação; média tensão não tem mínimo, e sem a ligação vale o maior", () => {
    const r = ler(faturas(
      fatura("881001", 3100, { "Endereço ID": "LOJA_0001" }),
      fatura("881002", "3.100", { "Classe Tarifária": "Bifásico" }),
      fatura("881003", 3100, { "Classe Tarifária": "Monofásico" }),
      fatura("882001", 3100, { Concessionária: "Celesc", "Classe Tarifária": "", "Tipo de Tensão": "A4 - Média Tensão" }),
      fatura("882002", 3100, { Concessionária: "Celesc", "Classe Tarifária": "Comercial" }),
    ));
    expect(novas(r).map((u) => [u.instalacao, u.distribuidora, u.compensavelKwhMes])).toEqual([
      ["881001", "LIGHT", 3000], ["881002", "LIGHT", 3050], ["881003", "LIGHT", 3070], ["882001", "CELESC", 3100], ["882002", "CELESC", 3000],
    ]);
    expect(novas(r)[0]).toMatchObject({ apelido: "LOJA_0001", usinaId: null, pctAtual: 0, saldoKwh: 0, ativa: true, temFatura: true });
    expect(r.ucs).toHaveLength(8);
    expect(alertas(r)).toEqual(["P12"]);
  });

  it("vários meses: média, com uma fatura por mês (a última linha) e o cadastro do mês mais novo", () => {
    const r = ler(faturas(
      fatura("881001", 4100, { "Mês de Referência": "11/2026", "Endereço ID": "LOJA_NOVA" }),
      fatura("881001", 9999, { "Mês de Referência": "10/2026" }),
      fatura("881001", 3100, { "Mês de Referência": "10/2026" }),
      fatura("881001", 80, { "Mês de Referência": "2026-09" }),
      fatura("881002", 3100, { Status: "Desligada" }),
      fatura("881002", 3100, { "Mês de Referência": "out/2026" }),
    ));
    expect(novas(r).map((u) => [u.instalacao, u.apelido, u.compensavelKwhMes])).toEqual([["881001", "LOJA_NOVA", 2333.333]]); // (4000 + 3000 + 0) ÷ 3
  });

  it("data do Excel no mês, mínimo escrito na planilha e consumo em MWh", () => {
    const titulos = ["UC", "Endereço ID", "Concessionária", "Referência", "Tipo Tensão", "Média (MWh)", "Cons. Min"];
    const r = ler([titulos, ["881001", "LOJA_0001", "LIGHT", 46327, "Trifásico", 3.1, 0], ["881001", "LOJA_0001", "LIGHT", 46296, "Trifásico", 2.1, 0], ["881002", "LOJA_0002", "LIGHT", 46327, "Bifásico", 1, 200]]);
    expect(novas(r).map((u) => [u.instalacao, u.compensavelKwhMes])).toEqual([["881001", 2500], ["881002", 800]]);
    expect(item(r, "P17")?.detalhe).toBe("Faturas (faturas.xlsx): Média (MWh)");
  });
});

describe("base de faturas: quem pode entrar", () => {
  it("fica fora quem já está em usina, é de outra concessão, livre, desligada ou não tem consumo, e a Validação conta", () => {
    const r = ler(faturas(
      fatura("881001", 3100),
      fatura("0771.001", 12100), // já no rateio, escrita de outro jeito
      fatura("772001", 18100, { Concessionária: "CELESC" }),
      fatura("881002", 3100, { Usina: "UFV DE OUTRO EXPORT" }),
      fatura("881003", 3100, { "Tipo de Tensão": "Geração Distribuída" }),
      fatura("881004", 3100, { Concessionária: "CEMIG" }),
      fatura("881005", 3100, { Concessionária: "CEMIG" }),
      fatura("881006", 3100, { Mercado: "Livre" }),
      fatura("881007", 3100, { Status: "Inativa" }),
      fatura("881008", 90),
    ));
    expect(novas(r).map((u) => u.instalacao)).toEqual(["881001"]);
    expect(item(r, "P20")).toMatchObject({
      severidade: "info",
      detalhe: "Faturas (faturas.xlsx): 1 de 10 UCs pode entrar; fora, 4 já em usina, 2 de outra concessão, 1 do mercado livre, 1 desativada, 1 sem consumo acima do mínimo",
    });
    expect(alertas(r)).toEqual(["P12"]);
  });

  it("UC de outro CNPJ não entra quando nenhuma usina da concessão pode atendê-la; sem o CNPJ de um dos lados, entra", () => {
    const comCnpj = (base: Aba, cnpjs: string[], titulo = "CNPJ"): Aba => base.map((l, i) => [...l, i ? cnpjs[i - 1] : titulo]);
    const base = comCnpj(faturas(fatura("881001", 3100), fatura("881002", 3100), fatura("881003", 3100), fatura("882001", 3100, { Concessionária: "CELESC" })), ["12.345.678/0002-76", "11.222.333/0001-81", "", "11.222.333/0001-81"]);
    const r = ler(base, { usinas: comCnpj(USINAS, ["12.345.678/0001-95", ""]) });
    expect(novas(r).map((u) => u.instalacao)).toEqual(["881001", "881003", "882001"]);
    expect(item(r, "P20")?.detalhe).toBe("Faturas (faturas.xlsx): 3 de 4 UCs podem entrar; fora, 1 de outro titular");
  });

  it("na geração compartilhada, a UC nova pode ser de quem a usina já atende", () => {
    const base: Aba = [[...TITULOS, "CNPJ"], [...fatura("881001", 7100), "11.222.333/0001-81"], [...fatura("881002", 7100), "44.555.666/0001-04"]];
    const usinas = USINAS.map((l, i) => [...l, i ? "12.345.678/0001-95" : "CNPJ", i ? "Geração compartilhada" : "Modalidade"]);
    const ucs = UCS.map((l, i) => [...l, i ? "11.222.333/0002-62" : "CNPJ"]);
    const r = ler(base, { usinas, ucs });
    expect(novas(r).map((u) => u.instalacao)).toEqual(["881001"]);
    expect(item(r, "P20")?.detalhe).toBe("Faturas (faturas.xlsx): 1 de 2 UCs pode entrar; fora, 1 de outro titular");
    expect(novas(ler(base, { usinas, ucs: UCS })).map((u) => u.instalacao)).toEqual(["881001", "881002"]); // sem o CNPJ das que ela atende, não dá para saber
  });

  it("situação da fatura (paga, em análise) não é a da UC: não tira nem alerta", () => {
    const r = ler(faturas(fatura("881001", 3100, { Status: "Paga" }), fatura("881002", 3100, { Status: "Em análise" })));
    expect(novas(r)).toHaveLength(2);
    expect(item(r, "P05")).toBeUndefined();
    expect(item(r, "P20")?.detalhe).toBe("Faturas (faturas.xlsx): 2 de 2 UCs podem entrar");
  });

  it("a mesma UC nova na lista de UCs e na base entra uma vez, com o que a lista diz", () => {
    const r = ler(faturas(fatura("881001", 3100)), { ucs: [[...UCS[0], "Distribuidora"], ...UCS.slice(1).map((l) => [...l, ""]), ["881.001", "", "", 0, 2500, "LIGHT"]] });
    expect(novas(r).map((u) => [u.instalacao, u.compensavelKwhMes])).toEqual([["881.001", 2500]]);
  });

  it("sem a coluna da distribuidora vale a das usinas, se for uma só; com duas concessões, não dá para saber", () => {
    const titulos = ["UC", "Endereço ID", "Tipo Tensão", "Média kWh"], base = [titulos, ["881001", "LOJA_0001", "Trifásico", 3100]];
    const uma = ler(base, { usinas: USINAS.slice(0, 2), ucs: UCS.slice(0, 3) });
    expect(novas(uma).map((u) => [u.distribuidora, u.compensavelKwhMes])).toEqual([["LIGHT", 3000]]);
    const duas = ler(base);
    expect(novas(duas)).toEqual([]);
    expect(item(duas, "P20")?.detalhe).toBe("Faturas (faturas.xlsx): nenhuma de 1 UC pode entrar; fora, 1 sem distribuidora");
  });

  it("lista de UCs novas com o compensável pronto, sem rateio nem usina: não desconta o mínimo, e o saldo fica para o motor recusar", () => {
    const r = ler([["Instalação", "Concessionária", "Consumo compensável", "Saldo"], ["881001", "LIGHT", 3100, 0], ["881002", "LIGHT", 2000, 450]]);
    expect(novas(r).map((u) => [u.instalacao, u.compensavelKwhMes, u.saldoKwh])).toEqual([["881001", 3100, 0], ["881002", 2000, 450]]);
  });
});

describe("base de faturas: LGPD", () => {
  const comDono = (titular: string, documento: string, uc = "881001"): Aba => [[...TITULOS, "Razão Social", "CPF/CNPJ", "Endereço"], [...fatura(uc, 3100, { "Endereço ID": "LOJA_0001" }), titular, documento, "Rua das Acácias 10"]];

  it("UC de pessoa física não entra e não vira erro; a de empresa entra com a raiz do CNPJ", () => {
    const base = [...comDono("ALFA S.A.", "12.345.678/0001-95"), [...fatura("881002", 3100), "Maria da Silva", "529.982.247-25", "Rua das Acácias 12"], [...fatura("881003", 3100), "João Pereira", "", ""]];
    const r = ler(base);
    expect(novas(r).map((u) => [u.instalacao, u.titularCnpjRaiz])).toEqual([["881001", "12345678"]]);
    expect(item(r, "P20")?.detalhe).toBe("Faturas (faturas.xlsx): 1 de 3 UCs pode entrar; fora, 2 de pessoa física");
    expect(item(r, "L01")).toBeUndefined();
    expect(item(r, "L02")?.detalhe).toBe("Faturas (faturas.xlsx): CPF/CNPJ (fica só a raiz do CNPJ), Endereço");
    expect(JSON.stringify(r)).not.toMatch(/Maria|Silva|982|Pereira|Acácias/);
  });

  it("a fatura mostra que a UC de uma usina é de pessoa: ela sai do cálculo, como se o export dissesse", () => {
    const r = ler(comDono("Maria da Silva", "529.982.247-25", "771002"));
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["771001", "772001"]);
    expect(item(r, "L01")?.detalhe).toBe("UCs (ucs.xlsx): linha 3 (mesma UC)");
  });

  it("nome ou contato no apelido é apagado", () => {
    const r = ler(faturas(fatura("881001", 3100, { "Endereço ID": "Maria da Silva" })));
    expect(novas(r)[0].apelido).toBe("");
    expect(item(r, "L03")?.detalhe).toBe("Faturas (faturas.xlsx), Endereço ID: linha 2 (nome)");
  });
});

describe("base de faturas: arquivos que faltam", () => {
  const base = arquivo("faturas.xlsx", faturas(fatura("881001", 3100)));

  it("sozinha, diz o que importar junto; com as usinas, pede as UCs; com as UCs, pede as usinas", () => {
    expect(recusa(() => lerPlanilha([base], COMP)).message).toBe("a base de faturas só traz as UCs novas: importe junto o export das UCs e os dados das usinas");
    expect(recusa(() => lerPlanilha([base, arquivo("usinas.xlsx", USINAS)], COMP))).toMatchObject({ falta: "UCs" });
    const semUsinas = recusa(() => lerPlanilha([base, arquivo("ucs.xlsx", UCS)], COMP));
    expect(semUsinas).toBeInstanceOf(ErroSemUsinas);
    expect(semUsinas.usinas).toEqual([{ nome: "UFV CEDRO", distribuidora: "", ucs: 2 }, { nome: "UFV OPALA", distribuidora: "", ucs: 1 }]);
  });

  it("consumo com título desconhecido: pede a coluna, e lê com a escolhida", () => {
    const outra = faturas(fatura("881001", 3100)).map((l, i) => (i ? l : l.map((t) => (t === "kWh Total" ? "Leitura faturada" : t))));
    const e = recusa(() => ler(outra));
    expect(e).toBeInstanceOf(ErroPlanilha);
    expect(e.faltas).toMatchObject([{ aba: "Faturas (faturas.xlsx)", tipo: "Faturas", campo: "consumoKwh", coluna: "kWh total", opcoes: [{ titulo: "leitura faturada", rotulo: "Leitura faturada", exemplo: "3.100" }] }]);
    const r = ler(outra, { escolhas: { Faturas: { consumoKwh: "leitura faturada" } } });
    expect(novas(r).map((u) => u.compensavelKwhMes)).toEqual([3000]);
    expect(item(r, "P19")?.detalhe).toBe("Faturas (faturas.xlsx): Leitura faturada = kWh total");
  });

  it("tabela de UCs com o rateio em título desconhecido não vira base de faturas: continua pedindo as colunas", () => {
    const e = recusa(() => lerPlanilha([arquivo("ucs.xlsx", UCS.map((l, i) => (i ? l : ["Nº Instalação", "Projeto", "% Atual", "Saldo", "Consumo compensável"]))), arquivo("usinas.xlsx", USINAS)], COMP));
    expect(e.faltas.map((f) => [f.tipo, f.coluna])).toEqual([["UCs", "usina"], ["UCs", "rateio atual"]]);
  });
});

describe("base de faturas: do arquivo ao rateio", () => {
  it("a UC nova completa a carga da usina da mesma concessão", () => {
    initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
    const { usinas, ucs } = ler(faturas(fatura("881001", 7100), fatura("882001", 7100, { Concessionária: "CELESC" })));
    const r = JSON.parse(calcularRateio(JSON.stringify({ competencia: COMP, usinas, ucs, params: JSON.parse(paramsPadrao()) })));
    const cedro = usinas.find((u: { nome: string }) => u.nome === "UFV CEDRO").id;
    expect(r.linhas.filter((l: { motivo: string }) => l.motivo === "novaSemSaldo").map((l: { instalacao: string; usinaId: string }) => [l.instalacao, l.usinaId])).toEqual([["881001", cedro]]);
  });

  it("vai e volta no JSON com a contagem", () => {
    const r = ler(faturas(fatura("881001", 3100), fatura("881006", 3100, { Mercado: "Livre" })));
    const volta = lerJson(JSON.stringify({ competencia: COMP, ...r, params: {} }));
    expect(item(volta as Lida, "P20")?.detalhe).toBe("Faturas (faturas.xlsx): 1 de 2 UCs pode entrar; fora, 1 do mercado livre");
    expect(volta.ucs).toHaveLength(4);
  });
});
