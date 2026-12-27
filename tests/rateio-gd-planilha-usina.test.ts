import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { beforeAll, describe, expect, it } from "vitest";
import { calcularRateio, gerarDemo, initSync, paramsPadrao } from "../public/rateio-gd/pkg/rateio_core.js";
import { pacoteDePlanilhas, planilhaDaUsina } from "../public/rateio-gd/planilha-usina.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const XLSX = createRequire(import.meta.url)("../public/rateio-gd/vendor/xlsx.full.min.js");
const comprimir = XLSX.CFB.utils._deflateRaw;
const QUANDO = new Date(2026, 11, 27, 14, 30);
const R = "Resumo do rateio", A = "Análise do Rateio", N = "Notas";

beforeAll(() => {
  initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
});

const usina = (id: string, nome: string, x = {}) => ({
  id, nome, distribuidora: "LIGHT", cliente: "ALFA", contratadaKwhMes: 10000, geradaMediaKwh: 9000, injetadaMediaKwh: 8000, periodoMedia: "jan–nov/26",
  potenciaKw: 0, modalidade: "autoconsumo_remoto", titularCnpjRaiz: "12345678", injetadaPrevistaKwh: [], ...x,
});
const uc = (instalacao: string, usinaId: string | null, pctAtual: number, saldoKwh: number, compensavelKwhMes: number, x = {}) => ({
  instalacao, apelido: `LOJA ${instalacao.slice(-2)}`, usinaId, pctAtual, saldoKwh, compensavelKwhMes, distribuidora: "LIGHT", ativa: true, temFatura: true, subgrupo: "B3",
  tarifaRsKwh: 0.9, fixaZero: false, titularCnpjRaiz: "12345678", historicoCompensavelKwh: [], ...x,
});
/** Uma usina: duas UCs que ficam (a 02 com saldo), uma com 30 meses de saldo, uma nova sem saldo e duas que já estavam em 0%. */
const carteira = () => ({
  usinas: [usina("u1", "UFV PEDRA CLARA")],
  ucs: [
    uc("0010001", "u1", 50, 0, 4000), uc("0010002", "u1", 30, 2000, 3000), uc("0010003", "u1", 20, 30000, 1000), uc("0010004", "u1", 0, 500, 0),
    uc("0010005", null, 0, 0, 2500), uc("0010006", "u1", 0, 9000, 1000),
  ],
});
function rodar(base: { usinas: any[]; ucs: any[] }, metodo: string, params = {}) {
  const entrada = { competencia: "2026-12", params: { ...JSON.parse(paramsPadrao()), metodo, ...params }, ...base };
  return { entrada, res: JSON.parse(calcularRateio(JSON.stringify(entrada))) };
}
/** Aba lida pelo leitor do próprio app. O ExcelJS, que lê o estilo, perde o resultado zero das fórmulas. */
type Aba = Record<string, any>;
const ler = (bytes: Uint8Array, aba: string): Aba => XLSX.read(bytes).Sheets[aba];
const gerar = (metodo = "classico", base = carteira(), id = "u1", x = {}) => {
  const { entrada, res } = rodar(base, metodo);
  const { bytes } = planilhaDaUsina({ res, entrada, id, comprimir, quando: QUANDO, ...x });
  return { res, entrada, bytes, aba: (nome: string) => ler(bytes, nome) };
};
/** Valor guardado (o que se vê sem recalcular) e fórmula de uma célula. */
const v = (ws: Aba, ref: string) => ws[ref]?.v ?? null;
const f = (ws: Aba, ref: string) => ws[ref]?.f;
const linha = (ws: Aba, n: number, de: string, ate: string) => {
  const saida = [];
  for (let c = de.charCodeAt(0); c <= ate.charCodeAt(0); c++) saida.push(v(ws, String.fromCharCode(c) + n));
  return saida;
};

describe("planilha da usina: Análise do Rateio", () => {
  it("usa as posições do modelo da equipe: médias em E6 a E8, máximo compensável em M8, totais na 15 e UCs a partir da 17", async () => {
    const ws = gerar().aba(A);
    expect(v(ws, "A3")).toBe("UFV PEDRA CLARA");
    expect([v(ws, "E4"), v(ws, "E5"), v(ws, "E6"), v(ws, "E7"), v(ws, "E8")]).toEqual(["jan–nov/26", "12/2026", 10000, 9000, 8000]);
    expect([v(ws, "M4"), v(ws, "M5"), v(ws, "M6"), v(ws, "M7"), v(ws, "M8")]).toEqual([0.3, 12, 0.9, 0.8, 0.1]);
    expect(linha(ws, 16, "A", "J")).toEqual(["Nome da Usina", "Nº", "N° de Instalação", "Apelido da Unidade", "Subgrupo", "% do Rateio", "Saldo kWh", "Consumo Compensável kWh", "Zerar Saldo (meses)", "Crédito atual kWh"]);
    expect(linha(ws, 16, "L", "T")).toEqual(["Saldo a Compensar utilizado", "Máximo Compensável para Rateio", "Novo Rateio Sugerido", "Injeção projetada", "Máximo Créditos Utilizados", "Compensação Total", "Ação", "Motivo", "Ajuste (p.p.)"]);
    expect(linha(ws, 17, "A", "H")).toEqual(["UFV PEDRA CLARA", 1, "0010001", "LOJA 01", "B3", 0.5, 0, 4000]);
    expect(linha(ws, 18, "A", "H")).toEqual(["UFV PEDRA CLARA", 2, "0010005", "LOJA 05", "B3", 0, 0, 2500]);
    expect(linha(ws, 19, "A", "H")).toEqual(["UFV PEDRA CLARA", 3, "0010002", "LOJA 02", "B3", 0.3, 2000, 3000]);
    expect(linha(ws, 20, "A", "H")).toEqual(["UFV PEDRA CLARA", 4, "0010003", "LOJA 03", "B3", 0.2, 30000, 1000]);
    expect(v(ws, "A21")).toBeNull();
  });

  it("fórmula clássica viva: 30% do saldo só quando o consumo passa da injetada, e o novo rateio é M ÷ ΣM", async () => {
    const ws = gerar().aba(A);
    // 4.000 + 2.500 + 3.000 = 9.500 de consumo para 8.000 de injeção: a UC 02 gasta 600 (30% de 2.000) e pede 2.400
    expect(linha(ws, 19, "L", "O")).toEqual([600, 2400, 0.2697, expect.closeTo(2157.6, 6)]);
    expect(linha(ws, 17, "L", "O")).toEqual([0, 4000, 0.4494, expect.closeTo(3595.2, 6)]);
    expect(linha(ws, 18, "L", "O")).toEqual([0, 2500, 0.2809, expect.closeTo(2247.2, 6)]);
    expect(f(ws, "L19")).toBe("IF(G19>0,IF($E$10+$E$13>$E$8,G19*$M$4,0),0)");
    expect(f(ws, "M19")).toBe('IF(OR(R19="Zerar",G19>$M$5*H19),0,IF(L19>H19,H19*$M$8,H19-L19))');
    expect(f(ws, "N19")).toBe('IF(R19="Zerar",0,ROUND(IFERROR(M19/$M$15,0),4)+T19/100)');
    expect(f(ws, "O19")).toBe("N19*$K$16");
    expect(f(ws, "P19")).toBe("IF(G19>0,H19-O19,0)");
    expect(f(ws, "Q19")).toBe("O19+P19");
    // saldo de 30 meses: sai do rateio (M e N zerados) e gasta o próprio saldo. O L do modelo não olha a ação: 30% de 30.000
    expect(linha(ws, 20, "L", "T")).toEqual([9000, 0, 0, 0, 1000, 1000, "Zerar", "Saldo de 30,0 meses de consumo (> 12): consome o próprio saldo", 0]);
    expect([v(ws, "R17"), v(ws, "R18"), v(ws, "R19")]).toEqual(["Manter", "Incluir", "Manter"]);
    expect([v(ws, "S17"), v(ws, "S18")]).toEqual(["Permanece na usina", "UC nova sem saldo (base de faturas)"]);
    expect([v(ws, "T17"), v(ws, "T18"), v(ws, "T19")]).toEqual([0, 0, 0]);
  });

  it("cabeçalho e totais são contas das linhas", async () => {
    const ws = gerar().aba(A);
    expect([v(ws, "F7"), v(ws, "F8"), v(ws, "E9"), v(ws, "F9"), v(ws, "E10"), v(ws, "F10"), v(ws, "E11"), v(ws, "E12"), v(ws, "E13"), v(ws, "F13")])
      .toEqual([0.9, 0.8, 8000, 0.8, 7000, 1.1875, 32000, 2000, 2500, 0.95]);
    expect([f(ws, "E9"), f(ws, "E10"), f(ws, "E11"), f(ws, "E12"), f(ws, "E13")]).toEqual(['SUMIF(F17:F20,">0",H17:H20)', 'SUMIF(R17:R20,"Manter",H17:H20)', "G15", "MAX(0,E6*M6-E10)", 'SUMIF(R17:R20,"Incluir",H17:H20)']);
    expect(linha(ws, 15, "F", "J")).toEqual([1, 32000, 10500, expect.closeTo(32000 / 10500, 9), 8000]);
    expect(linha(ws, 15, "L", "Q")).toEqual([9600, 8900, 1, expect.closeTo(8000, 6), expect.closeTo(1842.4, 6), expect.closeTo(9842.4, 6)]);
    expect([f(ws, "M15"), f(ws, "N15"), v(ws, "K15"), v(ws, "K16"), f(ws, "K16")]).toEqual(["SUM(M17:M20)", "SUM(N17:N20)", "Injeção Média", 8000, "E8"]);
    expect([v(ws, "N14"), f(ws, "N14")]).toEqual(["fecha 100%", 'IF(N15=0,"sem UC no rateio",IF(ABS(N15-1)<0.00005,"fecha 100%","não fecha 100%"))']);
  });

  it("no método personalizado N é o rateio proposto e a coluna T mostra quanto ele se afasta da fórmula", async () => {
    const { aba, res } = gerar("personalizado"), ws = aba(A);
    expect(res.linhas.map((l: any) => l.pctNovo)).toEqual([49.23, 30.77, 20, 0]);
    expect([v(ws, "N17"), v(ws, "N18"), v(ws, "N19"), v(ws, "N20")].map((x) => +x.toFixed(6))).toEqual([0.4923, 0.3077, 0.2, 0]);
    expect([v(ws, "T17"), v(ws, "T18"), v(ws, "T19"), v(ws, "T20")]).toEqual([4.29, 2.68, -6.97, 0]);
    expect([v(ws, "R14"), v(ws, "A2")]).toEqual(["Ajuste: o que o método personalizado muda na fórmula", "LIGHT · competência 12/2026 · método Personalizado"]);
  });

  it("na fórmula clássica o ajuste é só o arredondamento que fecha 100%", async () => {
    const tres = { usinas: [usina("u1", "UFV PEDRA CLARA", { contratadaKwhMes: 9000 })], ucs: ["0010001", "0010002", "0010003"].map((i) => uc(i, "u1", 33.33, 0, 3000)) };
    const { aba, res } = gerar("classico", tres), ws = aba(A);
    expect(res.linhas.map((l: any) => l.pctNovo).sort()).toEqual([33.33, 33.33, 33.34]);
    expect([v(ws, "T17"), v(ws, "T18"), v(ws, "T19")]).toEqual([0.01, 0, 0]);
    expect(v(ws, "N15")).toBeCloseTo(1, 12);
    expect(v(ws, "R14")).toBe("Ajuste: arredondamento para fechar 100%");
  });

  it("dá para trabalhar nela: filtro, títulos congelados e repetidos na impressão, lista de ações e saldo parado visível", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(gerar().bytes.slice().buffer as ArrayBuffer);
    const ws = wb.getWorksheet(A)!;
    expect(ws.views[0]).toMatchObject({ state: "frozen", xSplit: 4, ySplit: 16, topLeftCell: "E17", zoomScale: 90 });
    expect(ws.autoFilter).toBeTruthy();
    expect(ws.getCell("R20").dataValidation).toMatchObject({ type: "list", formulae: ['"Incluir,Manter,Zerar"'] });
    expect(ws.pageSetup).toMatchObject({ orientation: "landscape", fitToWidth: 1, printTitlesRow: "15:16" });
    expect([ws.getCell("F17").numFmt, ws.getCell("N17").numFmt, ws.getCell("H17").numFmt]).toEqual(['0.00%;-0.00%;"–"', '0.00%;-0.00%;"–"', '#,##0;-#,##0;"–"']);
  });

  it("UC de 0% que volta com saldo gasta o saldo em 3 meses: a fórmula dela mostra isso, sem ajuste", async () => {
    // carga 80%: a UC 02 volta para completar os 90%. Ela pede 1.000 − 2.000 ÷ 3 = 333,33; com 8.000 da UC 01, dá 4%
    const base = { usinas: [usina("u1", "UFV A")], ucs: [uc("0010001", "u1", 100, 0, 8000), uc("0010002", "u1", 0, 2000, 1000)] };
    const ws = gerar("classico", base).aba(A);
    expect([v(ws, "K9"), v(ws, "M9")]).toEqual(["Saldo da reincluída (meses)", 3]);
    expect(f(ws, "L18")).toBe("MIN(H18*(1-$M$8),G18/$M$9)");
    expect(linha(ws, 18, "L", "N")).toEqual([expect.closeTo(666.6667, 3), expect.closeTo(333.3333, 3), 0.04]);
    expect([v(ws, "N17"), v(ws, "R18"), v(ws, "T17"), v(ws, "T18")]).toEqual([0.96, "Incluir", 0, 0]);
    // sem UC nessa situação, o parâmetro não aparece
    expect(v(gerar().aba(A), "K9")).toBeNull();
  });

  it("a coluna do nome acompanha o maior texto, e o que pode ser mudado à mão fica em amarelo", async () => {
    const base = { usinas: [usina("u1", "UFV PEDRA CLARA DO RIO NOVO")], ucs: [uc("0010001", "u1", 60, 0, 4000, { apelido: "LOJA CENTRO COMERCIAL NORTE" }), uc("0010002", "u1", 40, 0, 3000)] };
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(gerar("classico", base).bytes.slice().buffer as ArrayBuffer);
    const ws = wb.getWorksheet(A)!, amarelo = (ref: string) => (ws.getCell(ref).fill as any)?.fgColor?.argb === "FFFFF7D6";
    expect([ws.getColumn(1).width, ws.getColumn(4).width]).toEqual([28, 28]);
    // a performance mínima não entra em nenhuma conta desta aba
    expect(["E6", "E7", "E8", "M4", "M5", "M6", "M7", "M8", "F17", "N17", "T17"].filter(amarelo)).toEqual(["E6", "E7", "E8", "M4", "M5", "M6", "M8", "T17"]);
  });

  it("usina sem contrato ou sem nenhuma UC não quebra a planilha", async () => {
    const semContrato = gerar("classico", { usinas: [usina("u1", "UFV A", { contratadaKwhMes: 0 })], ucs: [uc("0010001", "u1", 100, 0, 4000)] }).aba(A);
    expect([v(semContrato, "F7"), v(semContrato, "F13")]).toEqual(["–", "–"]);
    const vazia = gerar("classico", { usinas: [usina("u1", "UFV A")], ucs: [] }).aba(A);
    expect([v(vazia, "A17"), v(vazia, "M15"), f(vazia, "M15"), v(vazia, "N15"), v(vazia, "N14")]).toEqual([null, 0, "SUM(M17:M17)", 0, "sem UC no rateio"]);
    // todas as UCs saem: a soma é zero, e não um erro de fechamento
    const zerada = gerar("classico", { usinas: [usina("u1", "UFV A")], ucs: [uc("0010001", "u1", 100, 90000, 1000)] }).aba(A);
    expect([v(zerada, "R17"), v(zerada, "N15"), v(zerada, "N14")]).toEqual(["Zerar", 0, "sem UC no rateio"]);
  });
});

describe("planilha da usina: Resumo do rateio", () => {
  it("atual, novo e total da concessão, ligados à aba da análise", async () => {
    const { aba, bytes } = gerar(), ws = aba(R);
    expect(XLSX.read(bytes).SheetNames).toEqual([R, A, N]);
    expect([v(ws, "A1"), v(ws, "A2")]).toEqual(["UFV PEDRA CLARA", "LIGHT · competência 12/2026 · método Fórmula clássica"]);
    expect(linha(ws, 3, "A", "F")).toEqual(["", "Atual", "Novo rateio", "Total concessão atual", "Total concessão novo", "Leitura"].map((x) => x || null));
    const tabela = Array.from({ length: 13 }, (_, i) => linha(ws, 4 + i, "A", "F"));
    expect(tabela).toEqual([
      ["Geração × contrato", null, null, null, null, null],
      ["Energia contratada (kWh/mês)", 10000, null, 10000, null, null],
      ["Energia gerada, média jan–nov/26 (kWh/mês)", 9000, null, 9000, null, null],
      ["Energia injetada, média (kWh/mês)", 8000, null, 8000, null, null],
      ["Performance (gerada ÷ contratada)", 0.9, null, 0.9, null, "Dentro do mínimo de 80%"],
      ["Consumo e carga", null, null, null, null, null],
      ["Consumo compensável (kWh/mês)", 8000, 9500, 8000, 9500, "+1.500 kWh/mês"],
      ["Carga do contrato (compensável ÷ contratada)", 0.8, 0.95, 0.8, 0.95, "Dentro do mínimo de 90%"],
      ["Saldo de créditos", null, null, null, null, null],
      ["Saldo das UCs do rateio (kWh)", 32000, 2000, 32000, 2000, "30.000 kWh saem com as UCs retiradas"],
      ["Saldo em 6 meses (kWh)", 33600, 0, 33600, 0, "33.600 kWh a menos do que no rateio atual"],
      ["Movimentação de UCs", null, null, null, null, null],
      ["UCs no rateio", 3, 3, 3, 3, null],
    ]);
    expect([linha(ws, 17, "A", "F"), linha(ws, 18, "A", "F")]).toEqual([
      ["Incluídas", null, 1, null, 1, "2.500 kWh/mês de consumo, sem saldo"],
      ["Retiradas", null, 1, null, 1, "1.000 kWh/mês de consumo e 30.000 kWh de saldo: saldo > 12 meses"],
    ]);
    expect([f(ws, "B5"), f(ws, "C10"), f(ws, "C11"), f(ws, "C13"), f(ws, "C16"), f(ws, "C18"), f(ws, "D10")]).toEqual([
      "'Análise do Rateio'!E6", `SUMIF('Análise do Rateio'!N17:N20,">0",'Análise do Rateio'!H17:H20)`, 'IF(B5>0,C10/B5,"–")', `SUMIF('Análise do Rateio'!N17:N20,">0",'Análise do Rateio'!G17:G20)`,
      `COUNTIF('Análise do Rateio'!N17:N20,">0")`, `COUNTIF('Análise do Rateio'!R17:R20,"Zerar")`, undefined,
    ]);
  });

  it("saldo mês a mês em MWh, com o gráfico ligado à tabela", async () => {
    const { aba, bytes } = gerar(), ws = aba(R);
    expect(v(ws, "A19")).toBe("Saldo mês a mês (MWh)");
    expect(Array.from({ length: 6 }, (_, i) => linha(ws, 20 + i, "A", "E").map((x) => (typeof x === "number" ? +x.toFixed(3) : x)))).toEqual([
      ["jan/27", 32, 1.4, 32, 1.4], ["fev/27", 32, 0.558, 32, 0.558], ["mar/27", 32, 0, 32, 0], ["abr/27", 32.4, 0, 32.4, 0], ["mai/27", 33, 0, 33, 0], ["jun/27", 33.6, 0, 33.6, 0],
    ]);
    expect(f(ws, "B14")).toBe("B25*1000");
    const xml = await (await JSZip.loadAsync(bytes)).file("xl/charts/chart1.xml")!.async("string");
    expect(xml).toContain("Evolução do saldo de créditos em 6 meses (jan/27 a jun/27): rateio atual × novo rateio (MWh)");
    expect([...xml.matchAll(/<c:f>([^<]+)<\/c:f>/g)].map((m) => m[1])).toEqual(["$B$3", "$A$20:$A$25", "$B$20:$B$25", "$C$3", "$A$20:$A$25", "$C$20:$C$25"].map((x) => `'Resumo do rateio'!${x}`));
  });

  it("leitura comprida ganha altura para as linhas que ocupa: nada cortado nem embaixo do gráfico", async () => {
    const alturas = async (base: any) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(gerar("classico", base).bytes.slice().buffer as ArrayBuffer);
      const ws = wb.getWorksheet(R)!;
      return [11, 16, 18].map((n) => ws.getRow(n).height ?? null);
    };
    expect(await alturas(carteira())).toEqual([null, null, null]);
    // a frase da carga passa de uma linha
    const pouca = { usinas: [usina("u1", "UFV A", { geradaMediaKwh: 7000 })], ucs: [uc("0010001", "u1", 100, 0, 4000)] };
    expect(await alturas(pouca)).toEqual([28, null, null]);
  });

  it("os alertas da usina viram leitura, cada um na sua linha", async () => {
    const ruim = { usinas: [usina("u1", "UFV A", { geradaMediaKwh: 7000, injetadaMediaKwh: 0 })], ucs: [uc("0010001", "u1", 60, 0, 4000), uc("0010002", "u1", 38.5, 0, 3000)] };
    const ws = gerar("classico", ruim).aba(R);
    expect([v(ws, "F7"), v(ws, "F8"), v(ws, "F11"), v(ws, "F16")]).toEqual([
      "Sem fatura da usina: injetada = 100% da gerada (proxy)", "Performance 70,0% < 80%: carga limitada a 90% do contrato",
      "Carga 70,0% abaixo do mínimo de 90%: faltam 2.000 kWh/mês de UCs sem saldo na concessão", "Rateio atual na base soma 98,50%",
    ]);
  });

  it("imprime inteiro em uma página, com o gráfico", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(gerar().bytes.slice().buffer as ArrayBuffer);
    expect(wb.getWorksheet(R)!.pageSetup).toMatchObject({ orientation: "landscape", fitToWidth: 1, fitToHeight: 1 });
    expect(wb.getWorksheet(A)!.pageSetup).toMatchObject({ orientation: "landscape", fitToWidth: 1, fitToHeight: 0 });
  });

  it("diz quando os dados são fictícios", async () => {
    const { aba } = gerar("classico", carteira(), "u1", { aviso: "dados fictícios" });
    expect(v(aba(R), "A2")).toBe("LIGHT · competência 12/2026 · método Fórmula clássica · dados fictícios");
    expect(v(aba(A), "A2")).toBe("LIGHT · competência 12/2026 · método Fórmula clássica · dados fictícios");
  });
});

describe("planilha da usina: Notas", () => {
  const linhasDe = (ws: Aba) => Array.from({ length: XLSX.utils.decode_range(ws["!ref"]).e.r + 1 }, (_, i) => linha(ws, i + 1, "A", "J")).filter((l) => l.some((x) => x !== null));

  it("lista quem sai, quem tem saldo sem consumo e quem já estava em 0%: nenhuma UC da base some", async () => {
    const ws = gerar().aba(N);
    const linhas = linhasDe(ws);
    const cab = ["Nome da Usina", "Nº", "N° de Instalação", "Apelido da Unidade", "Subgrupo", "% do Rateio", "Saldo kWh", "Consumo Compensável kWh", "Zerar Saldo (meses)", "Motivo"];
    const so = (t: string) => [t, null, null, null, null, null, null, null, null, null];
    expect(linhas).toEqual([
      so("Unidades com novo rateio zero"), cab,
      ["UFV PEDRA CLARA", 4, "0010003", "LOJA 03", "B3", 0.2, 30000, 1000, 30, "Saldo de 30,0 meses de consumo (> 12): consome o próprio saldo"],
      ["Total", 1, null, null, null, 0.2, 30000, 1000, null, null],
      so("Unidades com consumo compensável zero com saldo"), cab,
      ["UFV PEDRA CLARA", null, "0010004", "LOJA 04", "B3", 0, 500, 0, 0, "Já estava em 0%"],
      ["Total", 1, null, null, null, 0, 500, 0, null, null],
      so("Unidades que já estavam em 0% e continuam fora"), cab,
      ["UFV PEDRA CLARA", null, "0010006", "LOJA 06", "B3", 0, 9000, 1000, 9, "Já estava em 0%"],
      ["UFV PEDRA CLARA", null, "0010004", "LOJA 04", "B3", 0, 500, 0, 0, "Já estava em 0%"],
      ["Total", 2, null, null, null, 0, 9500, 1000, null, null],
    ]);
  });

  it("bloco sem UC diz que não há nenhuma", async () => {
    const ws = gerar("classico", { usinas: [usina("u1", "UFV A")], ucs: [uc("0010001", "u1", 100, 0, 9000)] }).aba(N);
    expect(linhasDe(ws).map((l) => l[0])).toEqual(["Unidades com novo rateio zero", "Nenhuma", "Unidades com consumo compensável zero com saldo", "Nenhuma"]);
  });
});

describe("planilhas de todas as usinas", () => {
  it("em qualquer método os números guardados são os do app, e o novo rateio fecha 100%", async () => {
    const entrada = JSON.parse(gerarDemo(7));
    for (const metodo of ["classico", "otimizado", "personalizado"]) {
      const res = JSON.parse(calcularRateio(JSON.stringify({ ...entrada, params: { ...entrada.params, metodo } })));
      for (const u of res.usinas) {
        const { bytes } = planilhaDaUsina({ res, entrada, id: u.id, comprimir, quando: QUANDO }), a = ler(bytes, A), s = ler(bytes, R);
        const ls = res.linhas.filter((l: any) => l.usinaId === u.id);
        ls.forEach((l: any, i: number) => {
          expect(v(a, `C${17 + i}`)).toBe(l.instalacao);
          expect(v(a, `N${17 + i}`)).toBeCloseTo(l.pctNovo / 100, 10);
        });
        expect(v(a, "N14")).toBe("fecha 100%");
        expect([v(s, "B10"), v(s, "C10"), v(s, "B13"), v(s, "C13"), v(s, "B16"), v(s, "C16"), v(s, "C17"), v(s, "C18")]).toEqual(
          [u.compensavelAtualKwh, u.compensavelNovoKwh, u.saldoAtualKwh, u.saldoNovoKwh, u.ucsAtual, u.ucsNovo, u.incluidas, u.zeradas].map((x) => expect.closeTo(x, 6)));
        // na clássica a fórmula é a do app: o ajuste nunca passa de um centésimo
        if (metodo === "classico") for (let i = 0; i < ls.length; i++) expect(Math.abs(v(a, `T${17 + i}`))).toBeLessThanOrEqual(0.01);
      }
    }
  });

  it("um .zip com uma pasta por concessão e um arquivo por usina, sem nome repetido nem símbolo proibido", async () => {
    const base = { usinas: [usina("u1", "UFV Água/Boa"), usina("u2", "UFV ÁGUA BOA"), usina("u3", "UFV Rio", { distribuidora: "ENEL SP" })], ucs: [uc("0010001", "u1", 100, 0, 9000), uc("0010002", "u2", 100, 0, 9000), uc("0010003", "u3", 100, 0, 9000, { distribuidora: "ENEL SP" })] };
    const { entrada, res } = rodar(base, "classico");
    const z = await JSZip.loadAsync(pacoteDePlanilhas({ res, entrada, comprimir, quando: QUANDO }), { checkCRC32: true });
    expect(Object.keys(z.files)).toEqual(["Planilhas/LIGHT/UFV Água Boa - rateio 2026-12.xlsx", "Planilhas/LIGHT/UFV ÁGUA BOA (2) - rateio 2026-12.xlsx", "Planilhas/ENEL SP/UFV Rio - rateio 2026-12.xlsx"]);
    expect(v(ler(await z.file("Planilhas/ENEL SP/UFV Rio - rateio 2026-12.xlsx")!.async("uint8array"), R), "A1")).toBe("UFV Rio");
  });
});
