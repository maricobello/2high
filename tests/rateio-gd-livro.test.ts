import { createRequire } from "node:module";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { criarAba, montarLivro } from "../public/rateio-gd/livro.js";
import { zipar } from "../public/rateio-gd/zip.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const XLSX = createRequire(import.meta.url)("../public/rateio-gd/vendor/xlsx.full.min.js");
const QUANDO = new Date(Date.UTC(2026, 11, 27, 14, 30));
type Abas = ReturnType<typeof criarAba>[];
const gravar = (abas: Abas, titulo = "Teste") => zipar(montarLivro({ titulo, abas, quando: QUANDO }), { quando: QUANDO });
async function reabrir(abas: Abas, titulo?: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(gravar(abas, titulo).buffer as ArrayBuffer);
  return wb;
}

describe("livro do Excel: células", () => {
  it("texto, número e fórmula com o resultado já guardado", async () => {
    const a = criarAba("Dados");
    a.por("A1", "Instalação").por("B1", 1234.5).por("C3", { f: "B1*2", v: 2469 }).por("D3", { f: 'IF(B1>0,"sim","não")', v: "sim" }).por("E3", 0);
    const ws = (await reabrir([a])).getWorksheet("Dados")!;
    expect(ws.getCell("A1").value).toBe("Instalação");
    expect(ws.getCell("B1").value).toBe(1234.5);
    expect(ws.getCell("C3").value).toEqual({ formula: "B1*2", result: 2469 });
    expect(ws.getCell("D3").value).toEqual({ formula: 'IF(B1>0,"sim","não")', result: "sim" });
    expect(ws.getCell("E3").value).toBe(0);
    // quem só lê o valor guardado (visualizador, o próprio app) também enxerga
    const lido = XLSX.read(gravar([a]));
    expect(XLSX.utils.sheet_to_json(lido.Sheets.Dados, { header: 1, defval: null, blankrows: false })).toEqual([["Instalação", 1234.5, null, null, null], [null, null, 2469, "sim", 0]]);
  });

  it("texto que parece fórmula continua texto, e símbolo ou caractere de controle não quebra o arquivo", async () => {
    const a = criarAba("Dados");
    a.por("A1", "=1+1").por("A2", 'Loja <Sé> & "Cia"').por("A3", "a\u0001b\u000bc").por("A4", "  com espaço  ").por("A5", "_x0041_").por("A6", "linha 1\nlinha 2");
    const ws = (await reabrir([a])).getWorksheet("Dados")!;
    expect(ws.getCell("A1").value).toBe("=1+1");
    expect(ws.getCell("A2").value).toBe('Loja <Sé> & "Cia"');
    expect(ws.getCell("A3").value).toBe("abc");
    expect(ws.getCell("A4").value).toBe("  com espaço  ");
    expect(ws.getCell("A5").value).toBe("_x0041_");
    expect(ws.getCell("A6").value).toBe("linha 1\nlinha 2");
  });

  it("vazio ou número que não existe fica em branco, com o estilo", async () => {
    const a = criarAba("Dados");
    a.por("A1", null, { fundo: "FFFFCC" }).por("A2", NaN).por("A3", Infinity).por("A4", undefined);
    const ws = (await reabrir([a])).getWorksheet("Dados")!;
    expect([1, 2, 3, 4].map((n) => ws.getCell(`A${n}`).value)).toEqual([null, null, null, null]);
    expect((ws.getCell("A1").fill as any).fgColor.argb).toBe("FFFFFFCC");
  });

  it("estilo: fonte, fundo, formato do número, alinhamento e borda", async () => {
    const a = criarAba("Dados");
    a.por("A1", 0.1234, { negrito: true, cor: "FFFFFF", tam: 12, fundo: "0F4C5C", fmt: "0.00%", h: "center", v: "center", quebra: true, borda: "C8CDD2" }).por("B1", 1);
    const ws = (await reabrir([a])).getWorksheet("Dados")!;
    const c = ws.getCell("A1");
    expect(c.font).toMatchObject({ name: "Calibri", size: 12, bold: true, color: { argb: "FFFFFFFF" } });
    expect((c.fill as any).fgColor.argb).toBe("FF0F4C5C");
    expect(c.numFmt).toBe("0.00%");
    expect(c.alignment).toMatchObject({ horizontal: "center", vertical: "middle", wrapText: true });
    expect(c.border.left).toMatchObject({ style: "thin", color: { argb: "FFC8CDD2" } });
    expect(ws.getCell("B1").font?.bold).toBeFalsy();
  });
});

describe("livro do Excel: aba", () => {
  it("larguras, altura, faixa mesclada, painel congelado, filtro, lista de opções e impressão", async () => {
    const a = criarAba("Análise do Rateio", { colunas: [24, 5], congelar: "C3", filtro: "A2:B4", opcoes: [{ faixa: "B3:B4", lista: ["Incluir", "Manter", "Zerar"] }], repetir: "2:2", rodape: "Sol & Cia" });
    a.faixa("A1:B1", "Título", { fundo: "0F4C5C" }).por("A2", "Usina").por("B2", "Ação").por("A3", "X").por("B3", "Manter").altura(2, 45);
    const ws = (await reabrir([a])).getWorksheet("Análise do Rateio")!;
    expect([ws.getColumn(1).width, ws.getColumn(2).width]).toEqual([24, 5]);
    expect(ws.getRow(2).height).toBe(45);
    expect(ws.getCell("B1").master.address).toBe("A1");
    expect((ws.getCell("B1").fill as any).fgColor.argb).toBe("FF0F4C5C");
    expect(ws.views[0]).toMatchObject({ state: "frozen", xSplit: 2, ySplit: 2, topLeftCell: "C3" });
    expect(ws.autoFilter).toBe("A2:B4");
    expect(ws.getCell("B3").dataValidation).toMatchObject({ type: "list", formulae: ['"Incluir,Manter,Zerar"'] });
    expect(ws.pageSetup).toMatchObject({ orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "2:2" });
    expect(ws.headerFooter.oddFooter).toBe("&LSol && Cia&RPágina &P de &N");
  });

  it("a cor pela regra acompanha o que a pessoa editar, e o número de instalação em texto não ganha aviso", async () => {
    const a = criarAba("Dados", { regras: [{ faixa: "A1:B2", formula: '$B1="Zerar"', estilo: { cor: "8A9299" } }], textoNumerico: "A1:A2" });
    a.por("A1", "7770001").por("B1", "Zerar");
    const z = await JSZip.loadAsync(gravar([a]));
    const xml = await z.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(xml).toContain('<cfRule type="expression" dxfId="0" priority="1"><formula>$B1="Zerar"</formula></cfRule>');
    expect(xml).toContain('<ignoredError sqref="A1:A2" numberStoredAsText="1"/>');
    expect(await z.file("xl/styles.xml")!.async("string")).toContain('<dxf><font><color rgb="FF8A9299"/></font></dxf>');
  });

  it("várias abas na ordem, a primeira aberta, com título e autor nas propriedades", async () => {
    const abas = ["Resumo do rateio", "Análise do Rateio", "Notas"].map((n) => criarAba(n).por("A1", n));
    const wb = await reabrir(abas, "Rateio UFV Teste & Cia");
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Resumo do rateio", "Análise do Rateio", "Notas"]);
    expect(wb.worksheets.map((w) => w.getCell("A1").value)).toEqual(["Resumo do rateio", "Análise do Rateio", "Notas"]);
    expect([wb.title, wb.creator, wb.lastModifiedBy]).toEqual(["Rateio UFV Teste & Cia", "AFERI", "AFERI"]);
    expect(wb.created.toISOString()).toBe("2026-12-27T14:30:00.000Z");
  });
});

describe("livro do Excel: gráfico", () => {
  it("colunas agrupadas ligadas às células, com os valores guardados, legenda embaixo e título", async () => {
    const a = criarAba("Resumo do rateio", {
      grafico: {
        de: "A6", ate: "D20", titulo: "Saldo: atual × novo (MWh)", categorias: "A2:A3",
        series: [{ nome: "B1", valores: "B2:B3", cor: "257DE0" }, { nome: "C1", valores: "C2:C3", cor: "F6811B" }],
      },
    });
    a.por("B1", "Rateio atual").por("C1", "Novo rateio").por("A2", "dez/26").por("B2", 10).por("C2", 8).por("A3", "jan/27").por("B3", { f: "B2+1", v: 11 }).por("C3", 6);
    const z = await JSZip.loadAsync(gravar([criarAba("Outra").por("A1", 1), a]));
    const xml = await z.file("xl/charts/chart1.xml")!.async("string");
    expect(xml).toContain("Saldo: atual × novo (MWh)");
    expect(xml).toContain("<c:f>'Resumo do rateio'!$B$2:$B$3</c:f>");
    expect([...xml.matchAll(/<c:v>([^<]*)<\/c:v>/g)].map((m) => m[1])).toEqual(["Rateio atual", "dez/26", "jan/27", "10", "11", "Novo rateio", "dez/26", "jan/27", "8", "6"]);
    expect(xml).toContain('<c:legendPos val="b"/>');
    expect([...xml.matchAll(/<c:ser>.*?<a:srgbClr val="(\w+)"/g)].map((m) => m[1])).toEqual(["257DE0", "F6811B"]);
    // só a aba do gráfico aponta para ele
    expect(z.file("xl/worksheets/_rels/sheet1.xml.rels")).toBeNull();
    expect(await z.file("xl/worksheets/_rels/sheet2.xml.rels")!.async("string")).toContain("../drawings/drawing1.xml");
    expect(await z.file("[Content_Types].xml")!.async("string")).toContain("/xl/charts/chart1.xml");
  });
});
