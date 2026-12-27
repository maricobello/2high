import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { abrirExcel, ErroPlanilha, ErroSemUsinas, lerJson, lerPlanilha } from "../public/rateio-gd/planilha.js";

// Export da base (Unidade Rateio GD) lido direto, sem renomear aba nem coluna. Dados fictícios.
type Celula = string | number | boolean;
type Usina = { id: string; nome: string; distribuidora: string; linhas: number; comRateio: number; somaPct: number; saldoKwh: number; compensavelKwhMes: number };
type Aba = Celula[][];
type AbaAberta = { nome: string; matriz: Aba };
const XLSX = createRequire(import.meta.url)("../public/rateio-gd/vendor/xlsx.full.min.js");
const COMP = "2026-11";
const TITULOS = ["Nome da Usina", "ID da Unidade", "N° de Instalação", "Apelido da Unidade", "Subgrupo", "% do Rateio", "Saldo kWh", "Consumo Compensável kWh", "Zerar  Saldo", "Consumo Compensado kWh"];
const CEDRO = "#12 - ALFA SOLARIS CELESC UFV CEDRO", OPALA = "#7 - ALFA SOLARIS LIGHT UFV OPALA";
const exportBase = (): Aba => [
  ["Unidade Rateio GD"],
  [],
  TITULOS,
  [CEDRO, 1, "1.234.567.890-12", "LOJA_0005", "B3", 60, 3000, 1200.5, 2.5, 1100.25],
  [CEDRO, 2, "22.222-2", "LOJA_0006", "B3", 40, 0, 900, 0, 900],
  [OPALA, 3, "33.333-3", "LOJA_0101", "A4", 100, 0, 1200, 0, 1100],
  ["Totais", "", "", "", "", 200, 3000, 3300.5, "", 3100.25],
];
const usinas = (): Aba => [
  ["nome", "contratada kWh/mês", "gerada média kWh/mês", "injetada média kWh/mês"],
  ["ALFA SOLARIS CELESC UFV CEDRO", 10000, 9000, 8800],
  [OPALA, 2000, 1800, ""],
];
const ler = (...abas: AbaAberta[]) => lerPlanilha([{ nome: "base.xlsx", abas }], COMP);
const lerBase = (c: Aba = exportBase(), u: Aba = usinas()) => ler({ nome: "Unidade Rateio GD", matriz: c }, { nome: "Usinas", matriz: u });
const item = (r: ReturnType<typeof ler>, codigo: string) => r.conferencia.find((x) => x.codigo === codigo);
/** Só as linhas de UC de uma usina, com o cabeçalho. */
const so = (usina: string) => exportBase().filter((l, i) => i < 3 || l[0] === usina);
function recusa(f: () => unknown): unknown {
  try {
    f();
  } catch (e) {
    return e;
  }
  throw new Error("devia ter sido recusado");
}
/** Só as colunas dadas, na ordem dada (a partir da linha dos títulos). */
const colunas = (aba: Aba, ...titulos: string[]): Aba => aba.slice(2).map((l) => titulos.map((t) => l[TITULOS.indexOf(t)] ?? ""));

describe("export da base: títulos e linhas", () => {
  it("lê como sai do sistema: cabeçalho em cima, títulos da base e linha de totais", () => {
    const r = lerBase();
    expect(r.ucs.map((u) => [u.instalacao, u.apelido, u.subgrupo, u.pctAtual, u.saldoKwh, u.compensavelKwhMes])).toEqual([
      ["1.234.567.890-12", "LOJA_0005", "B3", 60, 3000, 1200.5],
      ["22.222-2", "LOJA_0006", "B3", 40, 0, 900],
      ["33.333-3", "LOJA_0101", "A4", 100, 0, 1200],
    ]);
    expect(r.conferencia.filter((x) => x.severidade === "erro" || x.severidade === "alerta").map((x) => x.codigo)).toEqual(["P12"]);
    expect(item(r, "P07")?.detalhe).toBe("UCs (Unidade Rateio GD): ID da Unidade, Zerar  Saldo, Consumo Compensado kWh");
  });

  it("o número antes do nome da usina não atrapalha: sai do nome e a UC acha a usina com ou sem ele", () => {
    const r = lerBase();
    expect(r.usinas.map((u) => u.nome)).toEqual(["ALFA SOLARIS CELESC UFV CEDRO", "ALFA SOLARIS LIGHT UFV OPALA"]);
    const [cedro, opala] = r.usinas.map((u) => u.id);
    expect(r.ucs.map((u) => u.usinaId)).toEqual([cedro, cedro, opala]);
  });

  it.each(["#REF!", "#N/D", "#NOME?", "#DIV/0!", "=A1"])("erro do Excel no nome (%s) não é usina", (erro) => {
    const r = lerBase(exportBase(), [...usinas(), [erro, 10, 10, 10]]);
    expect(r.usinas).toHaveLength(2);
    expect(item(r, "P03")?.detalhe).toBe("Usinas: linha 4");
  });

  it("a unidade no título não importa", () => {
    const c = colunas(exportBase(), "Nome da Usina", "N° de Instalação", "% do Rateio", "Saldo kWh", "Consumo Compensável kWh");
    c[0] = ["Usina", "Número da instalação", "Rateio %", "Saldo de créditos (kWh)", "Consumo compensável (kWh/mês)"];
    const u = usinas();
    u[0] = ["Nome da usina", "Energia contratada (kWh)", "Energia gerada kWh/mês", "Injetada"];
    expect(lerBase(c, u).ucs.map((x) => [x.pctAtual, x.saldoKwh, x.compensavelKwhMes])).toEqual([[60, 3000, 1200.5], [40, 0, 900], [100, 0, 1200]]);
    expect(lerBase(c, u).usinas[0]).toMatchObject({ contratadaKwhMes: 10000, geradaMediaKwh: 9000, injetadaMediaKwh: 8800 });
  });

  it("percentual em texto com ponto é decimal: 33.333 não vira 33 mil", () => {
    const c = exportBase();
    c[3][5] = "33.333";
    c[4][5] = "66,667%";
    expect(lerBase(c).ucs.map((u) => u.pctAtual)).toEqual([33.333, 66.667, 100]);
  });
});

describe("export da base: distribuidora que não vem", () => {
  it("a da usina sai do nome e a da UC é a da usina, com registro na conferência", () => {
    const r = lerBase();
    expect(r.usinas.map((u) => u.distribuidora)).toEqual(["CELESC", "LIGHT"]);
    expect(r.ucs.map((u) => u.distribuidora)).toEqual(["CELESC", "CELESC", "LIGHT"]);
    expect(item(r, "P08")).toMatchObject({ severidade: "info", detalhe: "Usinas, tirada do nome: linhas 2, 3 (CELESC, LIGHT) · UCs: a da própria usina" });
  });

  it("nome sem distribuidora conhecida: fica vazia, para o motor apontar", () => {
    const c = exportBase(), u = usinas();
    c[5][0] = "Usina Qualquer";
    u[2][0] = "Usina Qualquer";
    const r = lerBase(c, u);
    expect(r.usinas[1].distribuidora).toBe("");
    expect(r.ucs[2].distribuidora).toBe("");
  });

  it("a que vem na planilha vale mais que o nome, e grafias da mesma distribuidora são a mesma", () => {
    const u = usinas().map((l, i) => [...l, ["distribuidora", "Celesc", "Enel Rio"][i]]);
    const c = exportBase().map((l, i) => (i < 2 ? l : [...l, ["Concessionária", "CELESC", "Celesc", "ENEL RJ", ""][i - 2]]));
    const r = lerBase(c, u);
    expect(r.usinas.map((x) => x.distribuidora)).toEqual(["CELESC", "ENEL RJ"]);
    expect(r.ucs.map((x) => x.distribuidora)).toEqual(["CELESC", "CELESC", "ENEL RJ"]);
    expect(item(r, "P08")).toBeUndefined();
  });
});

describe("export da base: abas achadas pelas colunas", () => {
  it("o nome da aba não importa", () => {
    const r = ler({ nome: "Planilha2", matriz: usinas() }, { nome: "Planilha1", matriz: exportBase() });
    expect([r.usinas.length, r.ucs.length]).toEqual([2, 3]);
  });

  it("uma aba de UCs por usina: entram todas, e o aviso diz de qual aba é a linha", () => {
    const opala = so(OPALA);
    opala[3][6] = "a confirmar";
    const r = ler({ nome: "Cedro", matriz: so(CEDRO) }, { nome: "Opala", matriz: opala }, { nome: "Usinas", matriz: usinas() });
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["1.234.567.890-12", "22.222-2", "33.333-3"]);
    expect(item(r, "P01")?.detalhe).toBe("UCs (Opala), Saldo kWh: linha 4 (a confirmar)");
  });

  it("aba parecida, mas sem coluna que o cálculo precisa, fica de fora com alerta", () => {
    const semSaldo = exportBase();
    semSaldo[2] = semSaldo[2].map((t) => (t === "Saldo kWh" ? "Saldo final" : t));
    const r = ler({ nome: "Cedro", matriz: exportBase() }, { nome: "Outra", matriz: semSaldo }, { nome: "Usinas", matriz: usinas() });
    expect(r.ucs).toHaveLength(3);
    expect(item(r, "P09")).toMatchObject({ severidade: "alerta", detalhe: "Outra: falta saldo" });
  });

  it("com a aba de nome certo, as outras são só informadas", () => {
    const r = ler({ nome: "Usinas", matriz: usinas() }, { nome: "UCs", matriz: exportBase() }, { nome: "UCs antigas", matriz: exportBase() }, { nome: "Resumo", matriz: [["Mês", "Total"]] }, { nome: "Vazia", matriz: [] });
    expect(r.ucs).toHaveLength(3);
    expect(item(r, "P09")).toBeUndefined();
    expect(item(r, "P10")).toMatchObject({ severidade: "info", detalhe: "UCs antigas, Resumo" });
  });

  it("aba chamada UCs que não é de UCs não esconde a certa", () => {
    const r = ler({ nome: "UCs", matriz: [["Anotações"], ["conferir saldo"]] }, { nome: "Base", matriz: exportBase() }, { nome: "Usinas", matriz: usinas() });
    expect(r.ucs).toHaveLength(3);
  });

  it("nenhuma aba completa: diz o que falta na mais parecida, com o nome dela", () => {
    const semSaldo = exportBase();
    semSaldo[2] = semSaldo[2].map((t) => (t === "Saldo kWh" ? "Saldo final" : t));
    const erro = recusa(() => ler({ nome: "Anotações", matriz: [["UC", "Saldo"]] }, { nome: "Planilha1", matriz: semSaldo }, { nome: "Usinas", matriz: usinas() }));
    expect(erro).toBeInstanceOf(ErroPlanilha);
    expect((erro as ErroPlanilha).faltas.map((f) => [f.aba, f.coluna])).toEqual([["UCs (Planilha1)", "saldo"]]);
    expect((erro as ErroPlanilha).semUso).toContainEqual({ aba: "UCs (Planilha1)", coluna: "Saldo final" });
  });

  it("sem nada parecido, diz o que o arquivo precisa ter", () => {
    expect(() => ler({ nome: "Resumo", matriz: [["Mês", "Total"], ["nov", 10]] })).toThrow(/instalação.*rateio.*saldo.*consumo compensável/);
    const e = recusa(() => ler({ nome: "Usinas", matriz: usinas() })) as Error & { falta: string };
    expect([e.message, e.falta]).toEqual([expect.stringMatching(/^faltam as UCs/), "UCs"]);
  });

  it("nome de aba com nome de pessoa não aparece", () => {
    const r = ler({ nome: "Maria Aparecida da Silva", matriz: exportBase() }, { nome: "José Carlos Pereira", matriz: [["Mês", "Total"]] }, { nome: "Usinas", matriz: usinas() });
    expect(item(r, "P07")?.detalhe).toMatch(/^UCs \(aba 1\): /);
    expect(item(r, "P10")?.detalhe).toBe("aba 2");
    expect(JSON.stringify(r)).not.toMatch(/Maria|Pereira/);
  });
});

describe("export da base: vários arquivos de uma vez", () => {
  const arquivo = (nome: string, ...abas: AbaAberta[]) => ({ nome, abas });
  const planilha = (matriz: Aba, nome = "Planilha1"): AbaAberta => ({ nome, matriz });

  it("um export por usina e a planilha das usinas: entram todos, e o aviso diz o arquivo", () => {
    const opala = so(OPALA);
    opala[3][6] = "a confirmar";
    const r = lerPlanilha([arquivo("cedro.xlsx", planilha(so(CEDRO))), arquivo("opala.xlsx", planilha(opala)), arquivo("usinas.xlsx", planilha(usinas(), "Usinas"))], COMP);
    expect(r.usinas).toHaveLength(2);
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["1.234.567.890-12", "22.222-2", "33.333-3"]);
    expect(item(r, "P01")?.detalhe).toBe("UCs (opala.xlsx), Saldo kWh: linha 4 (a confirmar)");
  });

  it("arquivos com o mesmo nome não se misturam", () => {
    const r = lerPlanilha([arquivo("export.xlsx", planilha(so(CEDRO), "UCs")), arquivo("export.xlsx", planilha(so(OPALA), "UCs")), arquivo("usinas.xlsx", planilha(usinas()))], COMP);
    expect(r.ucs).toHaveLength(3);
  });

  it("arquivo sem UCs nem usinas é alerta, com o nome dele; com nome de pessoa, sem o nome", () => {
    const fora = [["Mês", "Total"]];
    const r = lerPlanilha([arquivo("base.xlsx", planilha(exportBase()), planilha(usinas(), "Planilha2")), arquivo("resumo.xlsx", planilha(fora)), arquivo("Maria Aparecida da Silva.xlsx", planilha(fora))], COMP);
    expect(item(r, "P09")).toMatchObject({ severidade: "alerta", detalhe: "resumo.xlsx: sem UCs nem usinas · planilha.xlsx: sem UCs nem usinas" });
    expect(item(r, "P10")).toBeUndefined();
  });
});

describe("export da base: usinas sem os dados", () => {
  it("só o export: diz quais usinas faltam, com a distribuidora que sai do nome", () => {
    const e = recusa(() => ler({ nome: "Unidade Rateio GD", matriz: [...exportBase().slice(0, -1), ["Usina Qualquer", 4, "44.444-4", "Loja", "B3", 100, 0, 10], ["Totais"]] }));
    expect(e).toBeInstanceOf(ErroSemUsinas);
    expect((e as ErroSemUsinas).usinas).toEqual([
      { nome: "ALFA SOLARIS CELESC UFV CEDRO", distribuidora: "CELESC", ucs: 2 },
      { nome: "ALFA SOLARIS LIGHT UFV OPALA", distribuidora: "LIGHT", ucs: 1 },
      { nome: "Usina Qualquer", distribuidora: "", ucs: 1 },
    ]);
    expect((e as ErroSemUsinas).falta).toBe("Usinas");
    expect((e as Error).message).toMatch(/contratada.*gerada/);
  });

  it("usina com nome de pessoa não sai com o nome: só conta", () => {
    const e = recusa(() => ler({ nome: "Base", matriz: [...exportBase().slice(0, -1), ["#9 - Maria Aparecida da Silva", 4, "44.444-4", "Loja", "B3", 100, 0, 10]] })) as ErroSemUsinas;
    expect(e.usinas.map((u) => u.nome)).toEqual(["ALFA SOLARIS CELESC UFV CEDRO", "ALFA SOLARIS LIGHT UFV OPALA"]);
    expect(e.semNome).toBe(1);
    expect(JSON.stringify(e)).not.toMatch(/Maria/);
  });

  it("uma usina a menos na planilha das usinas: calcula as outras e aponta quem ficou de fora, com quantas UCs", () => {
    const r = lerBase(exportBase(), usinas().filter((l) => l[0] !== "ALFA SOLARIS CELESC UFV CEDRO"));
    expect(r.usinas).toHaveLength(1);
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["33.333-3"]);
    expect(item(r, "P11")).toMatchObject({ severidade: "erro", detalhe: "ALFA SOLARIS CELESC UFV CEDRO: 2 UCs" });
  });

  it.each([["só com o nome", ""], ["com nome e distribuidora", "CELESC"]])("planilha das usinas sem preencher (%s): recusa em vez de calcular com contrato e geração zero", (_, distribuidora) => {
    const u: Aba = [["Usina", "Distribuidora", "Contratada", "Gerada média"], ["ALFA SOLARIS CELESC UFV CEDRO", distribuidora, "", ""], ["ALFA SOLARIS LIGHT UFV OPALA", distribuidora, "", ""]];
    expect(() => lerBase(exportBase(), u)).toThrow("nenhuma usina com energia contratada ou gerada média em Usinas");
  });

  it("UC com erro do Excel no lugar da usina não sai calada", () => {
    const c = exportBase();
    c[4][0] = "#REF!";
    expect(item(lerBase(c, usinas()), "P11")?.detalhe).toBe("#REF!: 1 UC");
    const e = recusa(() => ler({ nome: "Base", matriz: c })) as ErroSemUsinas;
    expect(e.usinas.map((u) => u.nome)).toEqual(["ALFA SOLARIS CELESC UFV CEDRO", "ALFA SOLARIS LIGHT UFV OPALA"]);
    expect(e.semNome).toBe(0);
  });

  it("nenhuma usina das UCs está na planilha das usinas: recusa e mostra os dois lados", () => {
    const u = usinas().map((l, i) => (i ? [`Usina ${i}`, ...l.slice(1)] : l));
    expect(() => lerBase(exportBase(), u)).toThrow(/nenhuma usina das UCs.*ALFA SOLARIS CELESC UFV CEDRO.*Usina 1/);
  });
});

describe("export da base: tarifa", () => {
  const tarifas = (u: Aba, titulo: string, ...v: Celula[]): Aba => u.map((l, i) => [...l, i ? v[i - 1] : titulo]);

  it("o export não traz tarifa: avisa que o valor em R$ é estimado", () => {
    const r = lerBase();
    expect(r.ucs.map((u) => u.tarifaRsKwh)).toEqual([0, 0, 0]);
    expect(item(r, "P12")).toMatchObject({ severidade: "alerta", detalhe: "R$ 0,85/kWh em todas as UCs" });
  });

  it("a tarifa na planilha das usinas vale para as UCs dela", () => {
    const r = lerBase(exportBase(), tarifas(usinas(), "Tarifa R$/kWh", 0.72, "0,91"));
    expect(r.ucs.map((u) => u.tarifaRsKwh)).toEqual([0.72, 0.72, 0.91]);
    expect(item(r, "P12")).toBeUndefined();
  });

  it("a tarifa da própria UC vale mais que a da usina", () => {
    const c = exportBase().map((l, i) => (i < 2 ? l : [...l, ["Tarifa", 0.8, "", 0.95, ""][i - 2]]));
    expect(lerBase(c, tarifas(usinas(), "tarifa", 0.72, 0.91)).ucs.map((u) => u.tarifaRsKwh)).toEqual([0.8, 0.72, 0.95]);
  });

  it.each([["em centavos", 85], ["em R$/MWh", 850]])("tarifa %s não entra no cálculo: vale a padrão, com aviso", (_, valor) => {
    const r = lerBase(exportBase(), tarifas(usinas(), "Tarifa R$/kWh", valor, valor));
    expect(r.ucs.map((u) => u.tarifaRsKwh)).toEqual([0, 0, 0]);
    expect(item(r, "P12")?.detalhe).toBe("R$ 0,85/kWh em todas as UCs: a da planilha está fora de R$ 0,10 a R$ 2,50/kWh");
  });

  it("o JSON que o app exporta não repete o aviso", () => {
    const { usinas: u, ucs, conferencia } = lerBase();
    const r = lerJson(JSON.stringify({ usinas: u, ucs, conferencia }));
    expect(r.conferencia.find((x) => x.codigo === "P12")?.detalhe).toBe("R$ 0,85/kWh em todas as UCs");
  });
});

describe("export da base: arquivo de texto (.csv, ou tabela HTML com nome .xls)", () => {
  const linhas = colunas(exportBase(), "Nome da Usina", "N° de Instalação", "Apelido da Unidade", "% do Rateio", "Saldo kWh", "Consumo Compensável kWh").slice(0, -1);
  linhas[1].splice(3, 3, "2,45", "145.100", "1.200,5");
  linhas[2].splice(3, 3, "97,55", "1.000", "900");
  const csv = linhas.map((l) => l.join(";")).join("\r\n");
  const html = `<html><head><meta charset="iso-8859-1"></head><body><table>${linhas.map((l) => `<tr>${l.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table></body></html>`;
  const latin1 = (s: string) => new Uint8Array(Buffer.from(s, "latin1")).buffer;
  const utf8 = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
  const utf16 = (s: string) => new Uint8Array(Buffer.from(`\ufeff${s}`, "utf16le")).buffer;

  it.each([
    ["CSV do Windows (latin1)", latin1(csv)],
    ["CSV em UTF-8", utf8(csv)],
    ["CSV em UTF-8 com marca", utf8(`\ufeff${csv}`)],
    ["texto Unicode do Excel (UTF-16)", utf16(csv.replaceAll(";", "\t"))],
    ["tabela HTML em latin1", latin1(html)],
    ["tabela HTML em UTF-8", utf8(html)],
  ])("%s: o número em pt-BR não perde o milhar nem a vírgula", (_, bytes) => {
    const r = ler(...abrirExcel(XLSX, bytes), { nome: "Usinas", matriz: usinas() });
    expect(r.ucs.map((u) => [u.instalacao, u.pctAtual, u.saldoKwh, u.compensavelKwhMes])).toEqual([
      ["1.234.567.890-12", 2.45, 145100, 1200.5],
      ["22.222-2", 97.55, 1000, 900],
      ["33.333-3", 100, 0, 1200],
    ]);
    expect(r.ucs[0].usinaId).toBe(r.usinas[0].id);
  });

  it("no .xls em XML (Excel 2003) o número é número: 123.456 continua com três casas", () => {
    const wb = XLSX.utils.book_new();
    const c = exportBase();
    c[4][7] = 123.456;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(c), "Base");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(usinas()), "Usinas");
    const r = ler(...abrirExcel(XLSX, utf8(XLSX.write(wb, { type: "string", bookType: "xlml" }))));
    expect(r.ucs.map((u) => u.compensavelKwhMes)).toEqual([1200.5, 123.456, 1200]);
  });

  it("aba oculta não entra", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportBase()), "Base");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportBase()), "Base antiga");
    wb.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }] };
    expect(abrirExcel(XLSX, XLSX.write(wb, { type: "array", bookType: "xlsx" })).map((a) => a.nome)).toEqual(["Base"]);
  });
});

describe("export da base: a linha de total confere o arquivo", () => {
  /** O export com as linhas de UC e de total dadas. */
  const com = (linhas: Aba, ...totais: Aba) => [...exportBase().slice(0, 3), ...linhas, ...totais];
  const linhas = () => exportBase().slice(3, 6);
  const TOTAL = exportBase()[6];
  const total = (nome: string, saldo: Celula, compensavel: Celula) => [nome, "", "", "", "", "", saldo, compensavel, "", ""];
  const P16 = (c: Aba) => item(lerBase(c), "P16");

  it("linhas que somam o total: nada a dizer", () => {
    expect(P16(exportBase())).toBeUndefined();
    expect(P16(com(linhas()))).toBeUndefined();
  });

  it("arquivo cortado: aponta a coluna, a soma e o total", () => {
    expect(P16(com(linhas().slice(1), TOTAL))).toMatchObject({
      severidade: "alerta", detalhe: "UCs (Unidade Rateio GD), Saldo kWh: soma 0, total 3.000 · UCs (Unidade Rateio GD), Consumo Compensável kWh: soma 2.100, total 3.301",
    });
  });

  it("saldo negativo: o total vale com ou sem o sinal", () => {
    const l = linhas();
    l[1][6] = -500;
    for (const saldo of [2500, 3500, "3.500,00", -2500]) expect(P16(com(l, total("Totais", saldo, 3300.5)))).toBeUndefined();
    expect(P16(com(l, total("Totais", 4000, 3300.5)))?.detalhe).toBe("UCs (Unidade Rateio GD), Saldo kWh: soma 3.500, total 4.000");
  });

  it("conta o que está no arquivo, com as linhas que ficam fora do cálculo", () => {
    const l = linhas();
    l[1][2] = ""; // sem instalação
    l[2][0] = "Usina sem dados";
    expect(P16(com(l, TOTAL))).toBeUndefined();
    const cpf = com(l, TOTAL).map((x, i) => [...x, ["", "", "CPF", "", "529.982.247-25"][i] ?? ""]);
    expect(P16(cpf)).toBeUndefined();
  });

  it("células arredondadas não são arquivo cortado", () => {
    const l = Array.from({ length: 400 }, (_, i) => [CEDRO, i, `7${1000 + i}`, "LOJA", "B3", 0.25, 100, 50, 0, 0]);
    expect(P16(com(l, total("Totais", 40000 + 400 * 0.05, 20000 - 400 * 0.05)))).toBeUndefined();
    expect(P16(com(l.slice(1), total("Totais", 40000, 20000)))?.detalhe).toBe("UCs (Unidade Rateio GD), Saldo kWh: soma 39.900, total 40.000 · UCs (Unidade Rateio GD), Consumo Compensável kWh: soma 19.950, total 20.000");
  });

  it("subtotal não é o total; com vários, vale o geral; sem saber qual, não diz nada", () => {
    const [um, dois, tres] = linhas();
    const porUsina = [um, dois, total("Subtotal", 3000, 2100.5), tres, total("Subtotal", 0, 1200)];
    expect(P16(com(porUsina))).toBeUndefined();
    expect(P16(com(porUsina, total("Total geral", 3000, 3300.5)))).toBeUndefined();
    expect(P16(com(porUsina, total("Total geral", 3000, 9999)))?.detalhe).toBe("UCs (Unidade Rateio GD), Consumo Compensável kWh: soma 3.301, total 9.999");
    expect(P16(com([um, dois, total("Total", 3000, 2100.5), tres], total("Total", 0, 1200)))).toBeUndefined();
  });

  it("total sem número não confere nada", () => {
    expect(P16(com(linhas(), ["Totais"]))).toBeUndefined();
    expect(P16(com(linhas(), total("Totais", "", "-")))).toBeUndefined();
    expect(P16(com(linhas(), total("Totais", "#REF!", "ver aba")))).toBeUndefined();
  });

  it("total com a contagem de UCs na coluna da instalação não é UC", () => {
    const r = lerBase(com(linhas(), ["Totais", 3, 3, 3, "", 200, 3000, 3300.5, "", ""]));
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["1.234.567.890-12", "22.222-2", "33.333-3"]);
    expect([item(r, "P11"), item(r, "P16")]).toEqual([undefined, undefined]);
  });

  it("cada arquivo confere com o próprio total", () => {
    const a = com(linhas().slice(0, 2), total("Totais", 3000, 2100.5)), b = com(linhas().slice(2), total("Totais", 0, 5000));
    const r = lerPlanilha([{ nome: "sul.xlsx", abas: [{ nome: "Rateio", matriz: a }] }, { nome: "rio.xlsx", abas: [{ nome: "Rateio", matriz: b }] }, { nome: "usinas.xlsx", abas: [{ nome: "Usinas", matriz: usinas() }] }], COMP);
    expect(item(r, "P16")?.detalhe).toBe("UCs (rio.xlsx), Consumo Compensável kWh: soma 1.200, total 5.000");
  });
});

describe("foto vigente: o rateio em vigor, como está na planilha", () => {
  const titular = (c: Aba, ...docs: string[]): Aba => c.map((l, i) => [...l, i === 2 ? "CNPJ" : (docs[i - 3] ?? "")]);
  const ALFA = "12.345.678/0001-95";

  it("usina por usina, com os números do relatório", () => {
    expect(lerBase().foto).toEqual({
      usinas: 2, linhas: 3, comRateio: 3, ucsDistintas: 3, emMaisDeUmaUsina: 0,
      saldoKwh: 3000, saldoAbsKwh: 3000, negativos: { linhas: 0, kwh: 0 }, compensavelKwhMes: 3300.5,
      porUsina: [
        { id: "usina-1", nome: "ALFA SOLARIS CELESC UFV CEDRO", distribuidora: "CELESC", linhas: 2, comRateio: 2, somaPct: 100, saldoKwh: 3000, saldoAbsKwh: 3000, compensavelKwhMes: 2100.5 },
        { id: "usina-2", nome: "ALFA SOLARIS LIGHT UFV OPALA", distribuidora: "LIGHT", linhas: 1, comRateio: 1, somaPct: 100, saldoKwh: 0, saldoAbsKwh: 0, compensavelKwhMes: 1200 },
      ],
    });
  });

  it("UC em duas usinas conta uma vez, e o saldo negativo aparece à parte", () => {
    const c = exportBase();
    c[5][2] = "1.234.567.890-12";
    c[5][6] = -50;
    const f = lerBase(c).foto;
    expect([f.ucsDistintas, f.emMaisDeUmaUsina, f.saldoKwh, f.saldoAbsKwh, f.negativos]).toEqual([2, 1, 2950, 3050, { linhas: 1, kwh: -50 }]);
  });

  it("usina que as UCs citam e a planilha das usinas não tem aparece na foto, sem id: não há sugestão para abrir", () => {
    const r = lerBase(exportBase(), usinas().slice(0, 2));
    expect(r.ucs).toHaveLength(2);
    expect([r.foto.usinas, r.foto.linhas, r.foto.ucsDistintas, r.foto.saldoKwh, r.foto.compensavelKwhMes]).toEqual([2, 3, 3, 3000, 3300.5]);
    expect(r.foto.porUsina.map((u: Usina) => [u.id, u.nome, u.distribuidora, u.linhas, u.somaPct, u.compensavelKwhMes])).toEqual([
      ["usina-1", "ALFA SOLARIS CELESC UFV CEDRO", "CELESC", 2, 100, 2100.5],
      ["", "ALFA SOLARIS LIGHT UFV OPALA", "LIGHT", 1, 100, 1200],
    ]);
  });

  it("UC de pessoa física: só o percentual conta, para a soma da usina; saldo e consumo dela, não", () => {
    const f = lerBase(titular(exportBase(), ALFA, "529.982.247-25", ALFA)).foto;
    expect(f.porUsina.map((u: Usina) => [u.nome, u.linhas, u.comRateio, u.somaPct, u.saldoKwh, u.compensavelKwhMes])).toEqual([
      ["ALFA SOLARIS CELESC UFV CEDRO", 1, 1, 100, 3000, 1200.5],
      ["ALFA SOLARIS LIGHT UFV OPALA", 1, 1, 100, 0, 1200],
    ]);
    expect([f.linhas, f.ucsDistintas, f.compensavelKwhMes]).toEqual([2, 2, 2400.5]);
  });

  it("usina com nome de pessoa entra sem o nome; a de pessoa física não entra", () => {
    const c = exportBase().map((l) => (l[0] === OPALA ? ["#7 - Maria Aparecida da Silva", ...l.slice(1)] : l));
    const semNome = lerBase(c, usinas().slice(0, 2));
    expect(semNome.foto.porUsina.map((u: Usina) => u.nome)).toEqual(["ALFA SOLARIS CELESC UFV CEDRO", "usina com nome de pessoa"]);
    const u = usinas().map((l, i) => [...l, ["CPF", "", "529.982.247-25"][i]]);
    const fisica = lerBase(exportBase(), u);
    expect(fisica.foto.porUsina.map((x: Usina) => x.nome)).toEqual(["ALFA SOLARIS CELESC UFV CEDRO"]);
    expect(JSON.stringify([semNome, fisica])).not.toMatch(/maria|aparecida|52998224725|529\.982/i);
  });

  it("percentual em fração vira p.p., também na usina sem dados", () => {
    const c = exportBase();
    [c[3][5], c[4][5], c[5][5]] = [0.6, 0.4, 1];
    expect(lerBase(c, usinas().slice(0, 2)).foto.porUsina.map((u: Usina) => u.somaPct)).toEqual([100, 100]);
  });

  it("UC nova, sem usina, ainda não está em vigor", () => {
    const r = lerBase([...so(CEDRO), ["", 4, "44.444-4", "LOJA_0200", "B3", 0, 0, 500, "", ""]], usinas().slice(0, 2));
    expect([r.ucs.length, r.foto.linhas, r.foto.compensavelKwhMes]).toEqual([3, 2, 2100.5]);
  });

  it("volta igual no JSON exportado, com as linhas que ficaram de fora", () => {
    const r = lerBase(titular(exportBase(), ALFA, "529.982.247-25", ALFA), usinas().slice(0, 2));
    expect(lerJson(JSON.stringify({ entrada: { competencia: COMP, ...r } })).foto).toEqual(r.foto);
  });

  it("JSON mexido à mão: nome de pessoa e texto solto não entram pela foto", () => {
    const { usinas: u, ucs, foto } = lerBase();
    const porUsina = [{ ...foto.porUsina[0], nome: "Maria Aparecida da Silva" }, { ...foto.porUsina[1], id: "", nome: "Maria Aparecida da Silva", distribuidora: "maria@casa.com", linhas: "2", cpf: "529.982.247-25" }];
    const volta = lerJson(JSON.stringify({ entrada: { competencia: COMP, usinas: u, ucs, foto: { ...foto, dono: "Maria", porUsina } } })).foto;
    expect(volta.porUsina.map((x: Usina) => [x.id, x.nome, x.distribuidora, x.linhas])).toEqual([
      ["usina-1", "ALFA SOLARIS CELESC UFV CEDRO", "CELESC", 2],
      ["", "usina com nome de pessoa", "", 2],
    ]);
    expect(JSON.stringify(volta)).not.toMatch(/maria|529\.982/i);
  });

  it("JSON sem foto, de antes dela: sai das UCs", () => {
    const { usinas: u, ucs, foto } = lerBase();
    expect(lerJson(JSON.stringify({ entrada: { competencia: COMP, usinas: u, ucs } })).foto).toEqual(foto);
  });
});
