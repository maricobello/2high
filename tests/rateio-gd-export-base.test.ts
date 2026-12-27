import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { abrirExcel, ErroPlanilha, ErroSemUsinas, lerJson, lerPlanilha } from "../public/rateio-gd/planilha.js";

// Export da base (Unidade Rateio GD) lido direto, sem renomear aba nem coluna. Dados fictícios.
type Celula = string | number | boolean;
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
