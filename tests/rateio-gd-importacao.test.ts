import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { motor } from "@/modules/rateio-gd/motor";
import { abrirExcel, ErroPlanilha, lerJson, lerPlanilha } from "../public/rateio-gd/planilha.js";

// Planilha importada: abas como matriz de células (linha i da matriz = linha i + 1 do Excel). Dados fictícios.
type Celula = string | number | boolean;
type Aba = Celula[][];
const COMP = "2026-11";
const usinas = (): Aba => [
  ["id", "nome", "distribuidora", "contratada", "gerada media", "tarifa"],
  [101, "Usina Um", "ENEL RJ", 1000, 900, 0.95],
  [102, "Usina Dois", "LIGHT", 2000, 1800, 0.88],
];
const ucs = (): Aba => [
  ["instalacao", "usina", "rateio atual", "saldo", "consumo compensavel", "distribuidora"],
  ["11.111-1", 101, 60, 5000, 400, "ENEL RJ"],
  ["22.222-2", 101, 40, 0, 300, "ENEL RJ"],
  ["33.333-3", 102, 100, 0, 900, "LIGHT"],
];
const ler = (u: Aba = usinas(), c: Aba = ucs()) => lerPlanilha([{ nome: "carteira.xlsx", abas: [{ nome: "Usinas", matriz: u }, { nome: "UCs", matriz: c }] }], COMP);
/** Acrescenta uma coluna no fim da aba. */
const comColuna = (aba: Aba, titulo: string, valores: Celula[]): Aba => aba.map((l, i) => [...l, i === 0 ? titulo : (valores[i - 1] ?? "")]);
function recusa(u: Aba, c: Aba): ErroPlanilha {
  try {
    ler(u, c);
  } catch (e) {
    if (e instanceof ErroPlanilha) return e;
    throw e;
  }
  throw new Error("a planilha devia ter sido recusada");
}

describe("importação: colunas", () => {
  it("acha as colunas pelo título, em qualquer ordem, com acento e unidade", () => {
    const r = ler(
      [
        ["Distribuidora", "Energia contratada", "Geração média", "Usina", "ID"],
        ["ENEL RJ", 1000, 900, "Usina Um", 101],
      ],
      [
        ["Saldo (kWh)", "Consumo compensável (kWh/mês)", "Nº instalação", "Rateio (%)", "Usina"],
        [5000, 400, "11.111-1", 100, 101],
      ],
    );
    expect(r.usinas[0]).toMatchObject({ id: "101", nome: "Usina Um", distribuidora: "ENEL RJ", contratadaKwhMes: 1000, geradaMediaKwh: 900 });
    expect(r.ucs[0]).toMatchObject({ instalacao: "11.111-1", usinaId: "101", pctAtual: 100, saldoKwh: 5000, compensavelKwhMes: 400 });
  });

  it("acha os títulos abaixo do cabeçalho do relatório", () => {
    const r = ler(usinas(), [["Relatório de rateio"], ["Emitido em 01/12/2026", ""], [], ...ucs()]);
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["11.111-1", "22.222-2", "33.333-3"]);
  });

  it("sem a coluna de saldo, recusa e diz o que falta e o que sobrou", () => {
    const c = ucs();
    c[0][3] = "Saldo final";
    const e = recusa(usinas(), c);
    expect(e.faltas).toEqual([expect.objectContaining({ aba: "UCs", coluna: "saldo" })]);
    expect(e.semUso).toEqual([{ aba: "UCs", coluna: "Saldo final" }]);
  });

  it("mostra os títulos aceitos escritos por extenso, com acento", () => {
    const u = usinas();
    u[0][4] = "Produção";
    const c = ucs();
    c[0][4] = "Consumo líquido";
    expect(recusa(u, c).faltas.map((f) => f.aceitos.slice(0, 2))).toEqual([["gerada média", "gerada"], ["consumo compensável", "compensável"]]);
  });

  it("aponta de uma vez o que falta nas duas abas", () => {
    const u = usinas();
    u[0][3] = "Contrato";
    const c = ucs();
    c[0][1] = "Planta";
    c[0][2] = "Participação";
    expect(recusa(u, c).faltas.map((f) => `${f.aba}: ${f.coluna}`)).toEqual(["Usinas: contratada", "UCs: usina", "UCs: rateio atual"]);
  });

  it("basta o nome da usina, sem id", () => {
    const r = ler(
      usinas().map((l) => l.slice(1)),
      ucs().map((l, i) => (i ? [l[0], l[1] === 101 ? "Usina Um" : "Usina Dois", ...l.slice(2)] : l)),
    );
    expect(r.usinas.map((u) => u.nome)).toEqual(["Usina Um", "Usina Dois"]);
    const [um, dois] = r.usinas.map((u) => u.id);
    expect(r.ucs.map((u) => u.usinaId)).toEqual([um, um, dois]);
  });

  it("o id vai para o endereço da página: nome não serve de id, código curto da planilha sim", () => {
    const comId = (id: Celula) => usinas().map((l, i) => (i === 1 ? [id, ...l.slice(1)] : l));
    const ucsDe = (id: Celula) => ucs().map((l) => (l[1] === 101 ? [l[0], id, ...l.slice(2)] : l));
    expect(ler(comId("RJ-01"), ucsDe("RJ-01")).usinas[0].id).toBe("RJ-01");
    for (const id of ["Usina do Fulano", "FULANO", ""]) {
      const r = ler(comId(id), ucsDe(id || "Usina Um"));
      expect(r.usinas[0].id).toMatch(/^usina-\d+$/);
      expect(r.ucs.filter((u) => u.usinaId === r.usinas[0].id)).toHaveLength(2);
    }
  });
});

describe("importação: unidade no título", () => {
  const titulos = (aba: Aba, i: number, titulo: string): Aba => [aba[0].map((t, j) => (j === i ? titulo : t)), ...aba.slice(1)];

  it("coluna em MWh entra em kWh e é apontada", () => {
    const u = [["Usina", "Distribuidora", "Energia Contratada (MWh/mês)", "Geração média (MWh)"], ["Usina Um", "ENEL RJ", "1,5", 1.2344], ["Usina Dois", "LIGHT", 2, "1.8"]];
    const c = [["Instalação", "Usina", "% do Rateio", "Saldo MWh", "Consumo compensável (kWh)"], ["111", "Usina Um", 100, 5.25, 400], ["333", "Usina Dois", 100, 0, 900]];
    const r = ler(u, c);
    expect(r.usinas.map((x) => [x.contratadaKwhMes, x.geradaMediaKwh])).toEqual([[1500, 1234.4], [2000, 1800]]);
    expect(r.ucs.map((x) => [x.saldoKwh, x.compensavelKwhMes])).toEqual([[5250, 400], [0, 900]]);
    expect(r.foto.saldoKwh).toBe(5250);
    expect(r.conferencia.find((x) => x.codigo === "P17")).toMatchObject({
      severidade: "info",
      detalhe: "Usinas: Energia Contratada (MWh/mês), Geração média (MWh) · UCs: Saldo MWh",
    });
  });

  it("em kWh não tem o que apontar", () => {
    expect(ler(titulos(usinas(), 3, "Contratada (kWh)")).conferencia.some((x) => x.codigo === "P17")).toBe(false);
  });

  it.each(["Rateio (kWh)", "Rateio MWh/mês", "Percentual kWh"])("%s é energia, não o percentual do rateio", (titulo) => {
    expect(recusa(usinas(), titulos(ucs(), 2, titulo)).faltas.map((f) => f.coluna)).toEqual(["rateio atual"]);
    const r = ler(usinas(), comColuna(ucs(), titulo, [600, 400, 900]));
    expect(r.ucs.map((x) => x.pctAtual)).toEqual([60, 40, 100]);
    expect(r.conferencia.find((x) => x.codigo === "P07")?.detalhe).toBe(`UCs: ${titulo}`);
  });

  it("tarifa em R$/MWh não vira R$/kWh", () => {
    const r = ler(titulos(usinas(), 5, "Tarifa R$/MWh"));
    expect(r.ucs.map((x) => x.tarifaRsKwh)).toEqual([0, 0, 0]);
    expect(ler(titulos(usinas(), 5, "Tarifa R$/kWh")).ucs.map((x) => x.tarifaRsKwh)).toEqual([0.95, 0.95, 0.88]);
  });

  it("a linha Totais em MWh é comparada na unidade dela", () => {
    const c = [["Instalação", "Usina", "Rateio", "Saldo (MWh)", "Compensável (MWh)"], ["111", 101, 100, 50, 40], ["333", 102, 100, 30, 90], ["Totais", "", "", 80, 130]];
    expect(ler(usinas(), c).conferencia.some((x) => x.codigo === "P16")).toBe(false);
    c[3][3] = 200;
    expect(ler(usinas(), c).conferencia.find((x) => x.codigo === "P16")?.detalhe).toBe("UCs, Saldo (MWh): soma 80, total 200");
  });
});

describe("importação: valores em MWh sem dizer no título", () => {
  /** Usinas [contratada, gerada] e consumo das UCs [instalação, usina, compensável]. */
  const escala = (us: [Celula, Celula][], cs: [string, Celula, Celula][]) =>
    ler(
      [["Usina", "Distribuidora", "Contratada", "Gerada média"], ...us.map(([c, g], i) => [`UFV ${"ABC"[i]}`, "LIGHT", c, g])],
      [["Instalação", "Usina", "Rateio", "Saldo", "Consumo compensável"], ...cs.map(([inst, usina, h]) => [inst, usina, usina ? 50 : 0, 0, h])],
    ).conferencia.find((x) => x.codigo === "P18");
  const kwh: [string, Celula, Celula][] = [["1", "UFV A", 12000], ["2", "UFV A", 9000], ["3", "UFV B", 18000]];

  it("usinas em MWh e UCs em kWh", () => {
    expect(escala([[30, 28], [20, 21]], kwh)).toMatchObject({ severidade: "erro", detalhe: "usinas somam 50 e as UCs delas, 39.000 por mês" });
  });

  it("UCs em MWh e usinas em kWh, também com UC nova", () => {
    const mwh: [string, Celula, Celula][] = [["1", "UFV A", 12], ["2", "UFV A", 9.4], ["3", "UFV B", 18], ["4", "", 20]];
    expect(escala([[30000, 28000], [20000, 21000]], mwh)?.detalhe).toBe("usinas somam 50.000 e as UCs, 59 por mês");
  });

  it("só uma das colunas das usinas em MWh", () => {
    expect(escala([[30000, 28], [20000, 21]], kwh)?.detalhe).toBe("contratada soma 50.000 e gerada média, 49 por mês");
    expect(escala([[30, 28000], [20, 21000]], kwh)?.detalhe).toBe("contratada soma 50 e gerada média, 49.000 por mês · usinas somam 50 e as UCs delas, 39.000 por mês");
  });

  it("não acusa o que é normal: usina quase sem UC, usina sem contrato, usina parada, consumo zerado", () => {
    expect(escala([[30000, 28000], [20000, 21000]], kwh)).toBeUndefined();
    expect(escala([[300000, 280000]], [["1", "UFV A", 300]])).toBeUndefined(); // usina nova, ainda com uma UC só
    expect(escala([[300000, 280000]], [["1", "UFV A", 80], ["2", "", 4000]])).toBeUndefined();
    expect(escala([[0, 28000], [20000, 0]], kwh)).toBeUndefined();
    expect(escala([[30000, 0], [20000, 0]], kwh)).toBeUndefined();
    expect(escala([[30000, 28000]], [["1", "UFV A", 0]])).toBeUndefined();
  });
});

describe("importação: linhas", () => {
  it("a UC acha a usina pelo id ou pelo nome; sem usina é UC nova", () => {
    const c = ucs();
    c[2][1] = "usina um";
    c[3][1] = "";
    expect(ler(usinas(), c).ucs.map((u) => u.usinaId)).toEqual(["101", "101", null]);
  });

  it("rateio em fração (0 a 1) vira percentual, só na usina que veio assim", () => {
    const c = ucs();
    c[1][2] = 0.6;
    c[2][2] = 0.4;
    expect(ler(usinas(), c).ucs.map((u) => u.pctAtual)).toEqual([60, 40, 100]);
  });

  it("linha de total e linha em branco não são usina nem UC", () => {
    const r = ler([...usinas(), ["", "", "", "", ""], ["TOTAL", "", "", 3000, 2700]], [...ucs(), [], ["Total geral", "", 200, 5000, 1600]]);
    expect(r.usinas.map((u) => u.id)).toEqual(["101", "102"]);
    expect(r.ucs).toHaveLength(3);
  });

  it("UC com instalação e apelido 'Total' continua sendo UC", () => {
    expect(ler(usinas(), comColuna(ucs(), "apelido", ["Total", "Loja 2", "Loja 3"])).ucs.map((u) => u.apelido)).toEqual(["Total", "Loja 2", "Loja 3"]);
  });
});

/** Ressalvas da leitura (P…); as do auditor LGPD (L…) têm os testes delas em rateio-gd-lgpd.test.ts. */
const leitura = (r: ReturnType<typeof ler>) => r.conferencia.filter((c) => c.codigo.startsWith("P"));
const ressalvas = (r: ReturnType<typeof ler>) => leitura(r).filter((c) => c.severidade !== "ok");

describe("importação: a mesma UC em mais de uma linha", () => {
  const com = (...linhas: Aba) => ler(usinas(), [...ucs(), ...linhas]);
  const item = (r: ReturnType<typeof ler>, codigo: string) => r.conferencia.find((c) => c.codigo === codigo);

  it("escrita de dois jeitos é uma UC só: fica a grafia da primeira linha", () => {
    const r = com(["00111111", 102, 5, 0, 400, "LIGHT"]);
    expect(r.ucs.map((u) => [u.instalacao, u.usinaId])).toEqual([["11.111-1", "101"], ["22.222-2", "101"], ["33.333-3", "102"], ["11.111-1", "102"]]);
    expect(item(r, "P13")).toMatchObject({ severidade: "info", detalhe: "UCs, instalacao: linha 5" });
    expect(item(ler(), "P13")).toBeUndefined();
  });

  it("UC nova repetida entra uma vez só", () => {
    const r = com(["44.444-4", "", 0, 0, 500, "LIGHT"], ["444444", "", 0, 0, 500, "LIGHT"]);
    expect(r.ucs.slice(3).map((u) => [u.instalacao, u.usinaId])).toEqual([["44.444-4", null]]);
    expect(item(r, "P14")).toMatchObject({ severidade: "alerta", detalhe: "UCs: linha 6" });
  });

  it("UC que já está em uma usina não entra de novo como nova, nem quando a usina está sem dados", () => {
    const r = com(["22222-2", "", 0, 0, 300, "ENEL RJ"], ["55.555-5", 999, 100, 0, 700, "LIGHT"], ["55.555-5", "", 0, 0, 700, "LIGHT"]);
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["11.111-1", "22.222-2", "33.333-3"]);
    expect(item(r, "P14")?.detalhe).toBe("UCs: linhas 5, 7");
  });

  it("no cálculo, a UC nova repetida recebe um rateio só", async () => {
    const r = com(["44.444-4", "", 0, 0, 500, "LIGHT"], ["444444", "", 0, 0, 500, "LIGHT"]);
    const m = await motor();
    const { linhas } = m.calcular({ competencia: COMP, usinas: r.usinas, ucs: r.ucs, params: m.params() });
    // a 11.111-1 tem saldo para 12,5 meses de consumo: sai pela regra dos 12 meses
    expect((linhas as { instalacao: string; pctNovo: number }[]).filter((l) => l.pctNovo > 0).map((l) => l.instalacao).sort()).toEqual(["22.222-2", "33.333-3", "44.444-4"]);
  });
});

describe("importação: modalidade da usina e mesmo titular", () => {
  const lida = (modalidade: string) => ler(comColuna(usinas(), "Modalidade", [modalidade])).usinas[0].modalidade;

  it("escrita por extenso vira a que o motor compara; a que o app não conhece fica como está", () => {
    expect(["Autoconsumo remoto", "AUTOCONSUMO REMOTO (matriz e filiais)", "autoconsumo_remoto"].map(lida)).toEqual(Array(3).fill("autoconsumo_remoto"));
    expect(["Geração Compartilhada", "Consórcio", "compartilhada"].map(lida)).toEqual(Array(3).fill("compartilhada"));
    expect(["EMUC", "Múltiplas unidades consumidoras"].map(lida)).toEqual(Array(2).fill("emuc"));
    expect(["Junto à carga", ""].map(lida)).toEqual(["Junto à carga", ""]);
  });

  it("beneficiária de outro CNPJ: erro no autoconsumo remoto, alerta sem a modalidade, e sem CNPJ não diz que está ok", async () => {
    const m = await motor(), cnpj = (aba: Aba, ...valores: string[]) => comColuna(aba, "CNPJ", valores);
    const v13 = (u: Aba, c: Aba) => {
      const { usinas, ucs } = ler(u, c);
      return m.calcular({ competencia: COMP, usinas, ucs, params: m.params() }).validacoes.find((v) => v.codigo === "V13")?.severidade;
    };
    const comDono = cnpj(usinas(), "12.345.678/0001-95", "12.345.678/0001-95"), deOutro = cnpj(ucs(), "12.345.678/0002-76", "11.222.333/0001-81", "12.345.678/0003-57");
    expect(v13(comColuna(comDono, "Modalidade", ["Autoconsumo remoto", "Autoconsumo remoto"]), deOutro)).toBe("erro");
    expect(v13(comDono, deOutro)).toBe("alerta");
    expect(v13(comColuna(comDono, "Modalidade", ["Geração compartilhada", "Geração compartilhada"]), deOutro)).toBe("ok");
    expect(v13(usinas(), ucs())).toBe("info");
  });
});

describe("importação: contagem no singular", () => {
  it("uma usina e uma UC", () => {
    const [titulos, , dois] = usinas(), [cabecalho, , , tres] = ucs();
    const r = ler([[...titulos, "CNPJ", "tarifa"], [...dois, "12.345.678/0001-95", 0.9]], [[...cabecalho, "CNPJ"], [...tres, "12.345.678/0001-95"]]);
    expect(r.conferencia.filter((c) => c.severidade === "ok").map((c) => [c.codigo, c.detalhe])).toEqual([["L00", "titular com CNPJ: 1 UC"], ["P00", "1 usina e 1 UC"]]);
  });
});

describe("importação: UC nova (sem usina) e distribuidora", () => {
  const item = (r: ReturnType<typeof ler>, codigo: string) => r.conferencia.find((c) => c.codigo === codigo);

  it.each(["-", " – ", "."])("%j na coluna da usina é sem usina, não uma usina desconhecida", (traco) => {
    const r = ler(usinas(), [...ucs(), ["44.444-4", traco, 0, 0, 500, "LIGHT"]]);
    expect(r.ucs[3]).toMatchObject({ instalacao: "44.444-4", usinaId: null, distribuidora: "LIGHT" });
    expect(item(r, "P11")).toBeUndefined();
  });

  it("sem distribuidora e com usinas de várias, fica de fora, com a linha: não dá para saber a concessão", () => {
    const r = ler(usinas(), [...ucs(), ["44.444-4", "", 0, 0, 500, ""], ["55.555-5", "", 0, 0, 500, "LIGHT"]]);
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["11.111-1", "22.222-2", "33.333-3", "55.555-5"]);
    expect(item(r, "P15")).toMatchObject({ severidade: "alerta", detalhe: "UCs: linha 5" });
  });

  it("sem distribuidora e com usinas de uma só, é a dela, e a conferência diz", () => {
    const [titulos, , dois] = usinas(), [cabecalho, , , tres] = ucs();
    const r = ler([titulos, dois], [cabecalho, tres, ["44.444-4", "", 0, 0, 500, ""]]);
    expect(r.ucs.map((u) => [u.instalacao, u.distribuidora])).toEqual([["33.333-3", "LIGHT"], ["44.444-4", "LIGHT"]]);
    expect(item(r, "P08")).toMatchObject({ severidade: "info", detalhe: "UCs novas, a única das usinas: linha 3 (LIGHT)" });
    expect(item(r, "P15")).toBeUndefined();
  });

  it("nenhuma usina com distribuidora: a UC nova entra sem ela", () => {
    const r = ler(usinas().map((l) => l.filter((_, i) => i !== 2)), ucs().map((l, i) => (i === 3 ? ["33.333-3", "", 0, 0, 900] : l.slice(0, 5))));
    expect(r.ucs.map((u) => [u.instalacao, u.usinaId, u.distribuidora])).toEqual([["11.111-1", "101", ""], ["22.222-2", "101", ""], ["33.333-3", null, ""]]);
  });

  it("só UC nova sem distribuidora: recusa dizendo o que preencher", () => {
    expect(() => ler(usinas(), [ucs()[0], ["44.444-4", "", 0, 0, 500, ""]])).toThrow("em UCs, as linhas estão sem usina e sem distribuidora: preencha uma das duas");
  });

  it("UC de usina com a distribuidora em branco: vale a da usina, como quando falta a coluna", () => {
    const c = ucs();
    c[1][5] = "";
    const r = ler(usinas(), c);
    expect(r.ucs.map((u) => u.distribuidora)).toEqual(["ENEL RJ", "ENEL RJ", "LIGHT"]);
    expect(item(r, "P08")?.detalhe).toBe("UCs: a da própria usina");
  });
});

describe("importação: conferência dos valores", () => {
  it("erro do Excel, texto e MWh em coluna essencial contam zero e viram erro, com coluna e linha", () => {
    const c = ucs();
    c[1][3] = "#N/A";
    c[2][4] = "a confirmar";
    c[3][3] = "5 MWh";
    const r = ler(usinas(), c);
    expect(r.ucs.map((u) => [u.saldoKwh, u.compensavelKwhMes])).toEqual([[0, 400], [0, 0], [0, 900]]);
    expect(ressalvas(r).map((x) => x.severidade)).toEqual(["erro"]);
    expect(ressalvas(r)[0].detalhe).toMatch(/saldo.*linhas 2, 4.*#N\/A/);
    expect(ressalvas(r)[0].detalhe).toMatch(/consumo compensavel.*linha 3.*a confirmar/);
  });

  it("célula vazia e traço são zero, sem ressalva", () => {
    const c = ucs();
    c[1][3] = "";
    c[2][3] = " - ";
    c[3][3] = "–";
    const r = ler(usinas(), [...c, ["44.444-4", 102, "", 120, 80, "LIGHT"]]);
    expect(r.ucs.map((u) => u.saldoKwh)).toEqual([0, 0, 0, 120]);
    expect(ressalvas(r)).toEqual([]);
  });

  it("número inválido em coluna opcional é alerta, não erro", () => {
    const r = ler(usinas(), comColuna(ucs(), "tarifa", [0.7, "n/d", "0,80"]));
    expect(r.ucs.map((u) => u.tarifaRsKwh)).toEqual([0.7, 0.95, 0.8]); // a inválida vale a da usina
    expect(ressalvas(r).map((x) => x.severidade)).toEqual(["alerta"]);
    expect(ressalvas(r)[0].detalhe).toMatch(/tarifa.*linha 3.*n\/d/);
  });

  it("mês inválido na previsão e no histórico também é apontado", () => {
    const r = ler(comColuna(usinas(), "injetada prevista 12/2026", [950, "#REF!"]), comColuna(ucs(), "consumo 11/2026", [410, "erro", 890]));
    expect(r.usinas.map((u) => u.injetadaPrevistaKwh)).toEqual([[950], []]);
    expect(r.ucs[1].historicoCompensavelKwh).toBeUndefined();
    expect(ressalvas(r).map((x) => x.severidade)).toEqual(["alerta"]);
    expect(ressalvas(r)[0].detalhe).toMatch(/injetada prevista 12\/2026.*linha 3/);
    expect(ressalvas(r)[0].detalhe).toMatch(/consumo 11\/2026.*linha 3/);
  });

  it("coluna essencial inteira vazia é alerta: pode ter faltado preencher", () => {
    const r = ler(usinas(), ucs().map((l, i) => (i ? [l[0], l[1], l[2], "", ...l.slice(4)] : l)));
    expect(ressalvas(r)).toEqual([expect.objectContaining({ severidade: "alerta", detalhe: expect.stringMatching(/saldo/) })]);
  });

  it("coluna opcional ou alternativa em branco não é alerta: id vazio com o nome preenchido; na distribuidora da UC, só diz qual valeu", () => {
    const u = usinas().map((l, i) => (i ? ["", ...l.slice(1)] : l));
    const c = ucs().map((l, i) => (i ? [l[0], l[1] === 101 ? "Usina Um" : "Usina Dois", ...l.slice(2, 5), ""] : l));
    expect(ressalvas(ler(u, c)).map((x) => [x.codigo, x.severidade])).toEqual([["P08", "info"]]);
  });

  it("entende as palavras comuns de situação e avisa das que não conhece", () => {
    const c = comColuna(ucs(), "Status", ["Normal", "Cancelada", "Em análise"]);
    const r = ler(usinas(), c);
    expect(r.ucs.map((u) => u.ativa)).toEqual([true, false, true]);
    expect(ressalvas(r).map((x) => x.severidade)).toEqual(["alerta"]);
    expect(ressalvas(r)[0].detalhe).toMatch(/Status.*linha 4.*Em análise/);
  });

  it("situação com complemento segue a primeira palavra", () => {
    const r = ler(usinas(), comColuna(ucs(), "ativa", ["Ativa com débito", "Inativa - sem consumo", "Não"]));
    expect(r.ucs.map((u) => u.ativa)).toEqual([true, false, false]);
    expect(ressalvas(r)).toEqual([]);
  });

  it("a coluna pode se chamar Situação: a UC desativada sai do rateio, não vira coluna sem uso", () => {
    for (const titulo of ["Situação", "SITUAÇÃO DA UC", "Status da UC", "Situação da Unidade"]) {
      const r = ler(usinas(), comColuna(ucs(), titulo, ["Ativa", "Desativada", "Ativa"]));
      expect(r.ucs.map((u) => u.ativa), titulo).toEqual([true, false, true]);
      expect(ressalvas(r), titulo).toEqual([]);
    }
  });

  it("nota de rodapé do relatório não vira usina nem UC", () => {
    const r = ler([...usinas(), ["Fonte: tabela de contratos"]], [...ucs(), ["Emitido em 01/12/2026", "", "", "", ""]]);
    expect(r.usinas).toHaveLength(2);
    expect(r.ucs).toHaveLength(3);
    expect(ressalvas(r)).toEqual([expect.objectContaining({ severidade: "alerta", detalhe: expect.stringMatching(/Usinas.*linha 4.*UCs.*linha 5/) })]);
  });

  it("linha com dados e sem instalação fica de fora, com alerta", () => {
    const r = ler(usinas(), [...ucs(), ["", 102, 5, 700, 50], ["#N/A", 102, 5, 700, 50]]);
    expect(r.ucs).toHaveLength(3);
    expect(ressalvas(r)).toEqual([expect.objectContaining({ severidade: "alerta", detalhe: expect.stringMatching(/linhas 5, 6/) })]);
  });

  it("usina repetida: vale a primeira linha, com erro para corrigir a planilha", () => {
    const r = ler([...usinas(), [101, "Usina Um", "ENEL RJ", 7777, 900]]);
    expect(r.usinas.map((u) => [u.id, u.contratadaKwhMes])).toEqual([["101", 1000], ["102", 2000]]);
    expect(ressalvas(r)).toEqual([expect.objectContaining({ severidade: "erro", detalhe: expect.stringMatching(/Usina Um.*linha 4/) })]);
  });

  it("coluna que o app não usa fica registrada como informação", () => {
    const r = ler(usinas(), comColuna(ucs(), "Situação cadastral", ["ok", "ok", "ok"]));
    expect(ressalvas(r)).toEqual([expect.objectContaining({ severidade: "info", detalhe: expect.stringMatching(/Situação cadastral/) })]);
  });

  it("planilha limpa: uma conferência ok com o que foi lido", () => {
    expect(leitura(ler())).toEqual([expect.objectContaining({ severidade: "ok", detalhe: expect.stringMatching(/2 usinas.*3 UCs/) })]);
  });
});

describe("importação: colunas mês a mês", () => {
  it("a previsão começa no mês seguinte à competência e para no primeiro mês vazio", () => {
    let u = comColuna(usinas(), "injetada prevista 11/2026", [1, 1]);
    u = comColuna(u, "injetada prevista 12/2026", [950, 1900]);
    u = comColuna(u, "injetada prevista 01/2027", [970, ""]);
    u = comColuna(u, "injetada prevista 02/2027", [990, 2100]);
    expect(ler(u).usinas.map((x) => x.injetadaPrevistaKwh)).toEqual([[950, 970, 990], [1900]]);
  });

  it("o histórico vai do mês mais antigo até a competência, com mês sem fatura vazio", () => {
    let c = comColuna(ucs(), "consumo 11/2026", [410, "", ""]);
    c = comColuna(c, "consumo 12/2026", [9, 9, 9]);
    c = comColuna(c, "consumo 10/2026", ["", 310, ""]);
    c = comColuna(c, "consumo 09/2026", [390, 290, ""]);
    expect(ler(usinas(), c).ucs.map((x) => x.historicoCompensavelKwh)).toEqual([[390, null, 410], [290, 310, null], undefined]);
  });
});

describe("importação: arquivo Excel (mesma biblioteca do app)", () => {
  const XLSX = createRequire(import.meta.url)("../public/rateio-gd/vendor/xlsx.full.min.js");
  /** Excel com as abas dadas; `ajustar` mexe nas células antes de gravar. */
  function excel(abas: Record<string, Aba>, { origem = "A1", ajustar }: { origem?: string; ajustar?: (abas: Record<string, Record<string, unknown>>) => void } = {}): ArrayBuffer {
    const wb = XLSX.utils.book_new();
    for (const [nome, linhas] of Object.entries(abas)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(linhas, { origin: origem }), nome);
    ajustar?.(wb.Sheets);
    return XLSX.write(wb, { type: "array", bookType: "xlsx" });
  }
  /** Tira o valor guardado das fórmulas, como fica a planilha gerada por script e nunca aberta no Excel. */
  function semValorGuardado(bytes: ArrayBuffer): ArrayBuffer {
    const zip = XLSX.CFB.read(new Uint8Array(bytes), { type: "array" });
    zip.FileIndex.forEach((f: { content?: Uint8Array; size: number }, i: number) => {
      if (!/worksheets\/sheet\d+\.xml$/.test(zip.FullPaths[i])) return;
      f.content = new TextEncoder().encode(new TextDecoder().decode(f.content).replace(/(<\/f>)<v>[^<]*<\/v>/g, "$1<v></v>"));
      f.size = f.content.length;
    });
    return XLSX.CFB.write(zip, { fileType: "zip", type: "array" });
  }
  const importar = (bytes: ArrayBuffer) => lerPlanilha([{ nome: "carteira.xlsx", abas: abrirExcel(XLSX, bytes) }], COMP);

  it("lê as abas e aponta a linha do Excel certa, mesmo com a tabela começando mais abaixo", () => {
    const c = ucs();
    c[2][3] = "a confirmar"; // 3ª linha da tabela; com a tabela a partir da linha 4, é a linha 6 do Excel
    const r = importar(excel({ Usinas: usinas(), UCs: c }, { origem: "B4" }));
    expect(r.usinas).toHaveLength(2);
    expect(ressalvas(r)[0].detalhe).toMatch(/saldo.*linha 6/);
  });

  it("célula com erro do Excel chega como erro, não vazia", () => {
    const r = importar(excel({ Usinas: usinas(), UCs: ucs() }, { ajustar: (ws) => (ws.UCs.D2 = { t: "e", v: 42, w: "#N/A" }) }));
    expect(leitura(r)).toEqual([expect.objectContaining({ severidade: "erro", detalhe: expect.stringMatching(/saldo.*linha 2.*#N\/A/) })]);
  });

  it("fórmula sem valor guardado é apontada, não lida como zero; com valor guardado, vale o valor", () => {
    const comFormula = excel({ Usinas: usinas(), UCs: ucs() }, { ajustar: (ws) => (ws.UCs.D2 = { t: "n", v: 30, f: "10+20" }) });
    expect(importar(comFormula).ucs[0].saldoKwh).toBe(30);
    const r = importar(semValorGuardado(comFormula));
    expect(leitura(r)).toEqual([expect.objectContaining({ severidade: "erro", detalhe: expect.stringMatching(/saldo.*linha 2.*=10\+20/) })]);
  });

  it("prefere a aba de nome exato e recusa o arquivo sem as duas abas", () => {
    const r = importar(excel({ "Usinas agressoras": [["x"]], Usinas: usinas(), UCs: ucs() }));
    expect(r.usinas).toHaveLength(2);
    expect(() => importar(excel({ Usinas: usinas() }))).toThrow(/UCs/);
  });

  it("arquivo protegido por senha é recusado em português, dizendo o que fazer", () => {
    const cfb = XLSX.CFB.utils.cfb_new();
    XLSX.CFB.utils.cfb_add(cfb, "/EncryptedPackage", new Uint8Array(64));
    const protegido = XLSX.CFB.write(cfb, { type: "array" });
    expect(() => importar(protegido)).toThrow(/protegido.*cópia/);
  });

  it("arquivo corrompido é recusado em português", () => {
    const inteiro = new Uint8Array(excel({ Usinas: usinas(), UCs: ucs() }));
    expect(() => importar(inteiro.slice(0, 200).buffer)).toThrow(/não abre como Excel/);
  });

  it("recusa a planilha que só tem os títulos", () => {
    expect(() => importar(excel({ Usinas: usinas().slice(0, 1), UCs: ucs() }))).toThrow(/usina/i);
    expect(() => importar(excel({ Usinas: usinas(), UCs: ucs().slice(0, 1) }))).toThrow(/UC/);
  });
});

describe("importação: JSON", () => {
  const entrada = { competencia: COMP, usinas: [{ id: "101", contratadaKwhMes: 1000 }], ucs: [{ instalacao: "1" }], params: { metodo: "classico" } };

  it("aceita a entrada e o JSON que o próprio app exporta (resultado com a entrada dentro)", () => {
    expect(lerJson(JSON.stringify(entrada))).toMatchObject(entrada);
    expect(lerJson(JSON.stringify({ kpis: {}, usinas: [{ id: "resultado" }], linhas: [], entrada }))).toMatchObject(entrada);
  });

  it("o que é conferido de novo na volta não sai dobrado", () => {
    const u = usinas().map((l, i) => (i ? l.with(3, 1).with(4, 1) : l)); // contratada e gerada em MWh, sem tarifa
    const ida = ler(u.map((l) => l.slice(0, 5)));
    const volta = lerJson(JSON.stringify({ competencia: COMP, ...ida, params: {} }));
    const itens = (r: { conferencia: { codigo: string; detalhe: string }[] }) => r.conferencia.filter((x) => ["P12", "P18"].includes(x.codigo)).map((x) => [x.codigo, x.detalhe]);
    expect(itens(ida)).toEqual([["P12", "R$ 0,85/kWh em todas as UCs"], ["P18", "usinas somam 2 e as UCs delas, 1.600 por mês"]]);
    expect(itens(volta)).toEqual(itens(ida));
  });

  it.each([["não é JSON", "usinas;ucs"], ["resultado sem a entrada", '{"usinas":[{}],"linhas":[]}'], ["vazio", "null"], ["sem UCs", '{"usinas":[{}],"ucs":[]}']])("recusa: %s", (_, conteudo) => {
    expect(() => lerJson(conteudo)).toThrow(/JSON|UC/);
  });
});
