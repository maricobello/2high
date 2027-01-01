import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import JSZip from "jszip";
import { beforeAll, describe, expect, it } from "vitest";
import { calcularRateio, gerarDemo, initSync, paramsPadrao } from "../public/rateio-gd/pkg/rateio_core.js";
import { emailDaConcessao, htmlDoEmail, observacoes } from "../public/rateio-gd/email.js";
import { documentoDosEmails } from "../public/rateio-gd/email-word.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const XLSX = createRequire(import.meta.url)("../public/rateio-gd/vendor/xlsx.full.min.js");
const comprimir = XLSX.CFB.utils._deflateRaw;
const QUANDO = new Date(2026, 11, 27, 14, 30);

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
/** Duas usinas na mesma concessão: a UC 01 está nas duas, a 03 tem 30 meses de saldo, a 04 e a 07 voltam do 0% e a 05 é nova. */
const carteira = () => ({
  usinas: [
    usina("u1", "UFV PEDRA CLARA"), usina("u2", "UFV LAGO AZUL", { contratadaKwhMes: 20000, geradaMediaKwh: 21000, injetadaMediaKwh: 21000, periodoMedia: "fev–nov/26" }),
    usina("u3", "UFV RIO", { distribuidora: "ENEL SP", injetadaMediaKwh: 0 }),
  ],
  ucs: [
    uc("0010001", "u1", 50, 0, 4000), uc("0010002", "u1", 30, 2000, 3000), uc("0010003", "u1", 20, 30000, 1000), uc("0010004", "u1", 0, 1500, 3000), uc("0010005", null, 0, 0, 2500),
    uc("0010006", "u2", 70, 0, 14000), uc("0010001", "u2", 30, 0, 4000), uc("0010007", "u2", 0, 0, 600),
    uc("0010009", "u3", 100, 0, 9000, { distribuidora: "ENEL SP" }),
  ],
});
function rodar(base: { usinas: any[]; ucs: any[] }, metodo = "classico") {
  const entrada = { competencia: "2026-12", params: { ...JSON.parse(paramsPadrao()), metodo }, ...base };
  return { entrada, res: JSON.parse(calcularRateio(JSON.stringify(entrada))) };
}
const email = (distribuidora = "LIGHT", base = carteira()) => {
  const { entrada, res } = rodar(base);
  return emailDaConcessao({ res, entrada, concessao: res.concessoes.find((c: any) => c.distribuidora === distribuidora) });
};
/** A tabela como a pessoa lê: rótulo, uma coluna por usina e o total. */
const tabela = (e: any) => e.linhas.map((l: any) => [l.rotulo, ...l.valores, l.total]);

describe("e-mail da concessão: o que ele diz", () => {
  it("assunto com cliente, concessão e competência", () => {
    expect(email().assunto).toBe("Novo rateio GD · ALFA · LIGHT · competência 12/2026");
  });

  it("sem cliente ou sem distribuidora, o assunto não fica com pedaço vazio", () => {
    const base = { usinas: [usina("u1", "UFV RIO", { distribuidora: "", cliente: "" })], ucs: [uc("0010001", "u1", 100, 0, 9000, { distribuidora: "" })] };
    expect(email("", base).assunto).toBe("Novo rateio GD · competência 12/2026");
  });

  it("tabela por usina com TOTAL: UC em duas usinas conta uma vez, e UC que só muda de usina não é excluída", () => {
    const e = email();
    expect(e.usinas).toEqual(["UFV PEDRA CLARA", "UFV LAGO AZUL"]);
    expect(tabela(e)).toEqual([
      ["Energia contratada (kWh/mês)", "10.000", "20.000", "30.000"],
      ["Período da média", "jan–nov/26", "fev–nov/26", ""],
      ["Energia gerada, média (kWh/mês)", "9.000", "21.000", "30.000"],
      ["Energia injetada, média (kWh/mês)", "8.000", "21.000", "29.000"],
      ["UCs no rateio", "3", "2", "4"],
      ["UCs no rateio, situação futura", "3", "3", "6"],
      ["Consumo compensável (kWh/mês)", "8.000", "18.000", "22.000"],
      ["Consumo compensável, situação futura (kWh/mês)", "7.600", "19.500", "27.100"],
      ["Atendimento do contrato", "80,0%", "90,0%", "73,3%"],
      ["Atendimento do contrato, situação futura", "76,0%", "97,5%", "90,3%"],
      ["Saldo de créditos (kWh)", "32.000", "0", "32.000"],
      ["Saldo de créditos, situação futura (kWh)", "2.000", "1.500", "3.500"],
      ["UCs excluídas", "1", "1", "1"],
      ["UCs excluídas: consumo compensável (kWh/mês)", "1.000", "4.000", "1.000"],
      ["UCs excluídas: saldo de créditos (kWh)", "30.000", "0", "30.000"],
    ]);
    expect(e.linhas.filter((l: any) => l.futura).map((l: any) => l.rotulo)).toEqual([
      "UCs no rateio, situação futura", "Consumo compensável, situação futura (kWh/mês)", "Atendimento do contrato, situação futura", "Saldo de créditos, situação futura (kWh)",
    ]);
  });

  it("observações no formato aprovado", () => {
    expect(email().observacoes).toEqual([
      { usina: "UFV PEDRA CLARA", blocos: [
        { titulo: "UCs Retiradas:", texto: "saldo > 12 meses.", itens: ["1 UC, com 1,0 MWh/mês de consumo compensável e 30,0 MWh de créditos."] },
        { titulo: "UCs Reincluídas, que estavam em 0%:", itens: ["1 UC, com 0,6 MWh/mês de consumo compensável e sem saldo de créditos."] },
        { titulo: "Atendimento do contrato:", itens: ["Percentual de energia consumida pela contratada: 80,0% → 76,0%."] },
      ] },
      { usina: "UFV LAGO AZUL", blocos: [
        { titulo: "UCs Retiradas:", texto: "duplicidade (2 usinas).", itens: ["1 UC, com 4,0 MWh/mês de consumo compensável e sem saldo de créditos."] },
        { titulo: "UCs adicionadas:", itens: ["1 nova UC, com 2,5 MWh/mês de consumo compensável."] },
        { titulo: "UCs Reincluídas, que estavam em 0%:", itens: ["1 UC, com 3,0 MWh/mês de consumo compensável e 1,5 MWh de créditos."] },
        { titulo: "UCs Transferidas, em duplicidade de alocação em usinas:", itens: ["1 UC, com 4,0 MWh/mês de energia compensável, sem saldo de créditos, de UFV LAGO AZUL para UFV PEDRA CLARA."] },
        { titulo: "Atendimento do contrato:", itens: ["Percentual de energia consumida pela contratada: 90,0% → 97,5%."] },
      ] },
    ]);
  });

  it("UC retirada por não ter consumo: diz isso, e não '0,0 MWh/mês'", () => {
    const frase = (...saldos: number[]) => observacoes({ nome: "UFV X", cargaAtual: 1, cargaNova: 1 } as any, { ls: [], novas: [], ret: saldos.map((saldoKwh) => ({ motivo: "semConsumoCompensavel", compensavelKwhMes: 0, saldoKwh })) } as any)[0].itens[0];
    expect(frase(0)).toBe("1 UC, sem consumo compensável e sem saldo de créditos.");
    expect(frase(0, 2500)).toBe("2 UCs, sem consumo compensável e com 2,5 MWh de créditos.");
  });

  it("em qualquer usina, o que as observações contam explica a mudança do número de UCs", () => {
    const entrada = JSON.parse(gerarDemo(7)), n = (blocos: any[], t: RegExp) => Number(blocos.find((b) => t.test(b.titulo))?.itens[0].split(" ")[0].replace(".", "") || 0);
    // metade das UCs que ficam passa a estar em 0% na base: são as que voltam
    entrada.ucs.forEach((x: any, i: number) => { if (x.usinaId && i % 9 === 0) x.pctAtual = 0; });
    const res = JSON.parse(calcularRateio(JSON.stringify(entrada)));
    expect(res.linhas.filter((l: any) => l.motivo === "reativada").length).toBeGreaterThan(20);
    for (const c of res.concessoes) {
      const e = emailDaConcessao({ res, entrada, concessao: c });
      e.observacoes.forEach(({ blocos }: any, i: number) => {
        const u = res.usinas.find((x: any) => x.nome === e.usinas[i]);
        expect(u.ucsAtual - n(blocos, /^UCs Retiradas/) + n(blocos, /^UCs adicionadas/) + n(blocos, /^UCs Reincluídas/) + n(blocos, /de outras usinas/)).toBe(u.ucsNovo);
      });
    }
  });

  it("saldo mês a mês em MWh, atual e novo", () => {
    const s = email().saldo!;
    expect(s.titulo).toBe("Evolução do saldo de créditos em 6 meses (jan/27 a jun/27): rateio atual × novo rateio (MWh)");
    expect(s.meses).toEqual(["jan/27", "fev/27", "mar/27", "abr/27", "mai/27", "jun/27"]);
    expect(s.atual.map((x: number) => +x.toFixed(3))).toEqual([39, 46, 53, 60.4, 68, 75.6]);
    expect(s.novo.map((x: number) => +x.toFixed(3))).toEqual([8.4, 10.536, 12.673, 14.809, 16.946, 19.082]);
  });

  it("injetada sem fatura sai marcada como proxy", () => {
    expect(tabela(email("ENEL SP"))[3]).toEqual(["Energia injetada, média (kWh/mês)", "9.000 (proxy)", "9.000"]);
  });

  it("anexos com o nome exato dos arquivos, mesmo com usinas de nome igual", () => {
    expect(email().anexos).toEqual(["UFV PEDRA CLARA - rateio 2026-12.xlsx", "UFV LAGO AZUL - rateio 2026-12.xlsx"]);
    const base = { usinas: [usina("a", "UFV Água/Boa"), usina("b", "UFV ÁGUA BOA")], ucs: [uc("0010001", "a", 100, 0, 9000), uc("0010002", "b", 100, 0, 9000)] };
    expect(email("LIGHT", base).anexos).toEqual(["UFV Água Boa - rateio 2026-12.xlsx", "UFV ÁGUA BOA (2) - rateio 2026-12.xlsx"]);
  });
});

describe("e-mail da concessão: para colar (HTML)", () => {
  it("leva tabela, saldo, observações e anexos, com o texto protegido", () => {
    const base = carteira();
    base.usinas[0].nome = "UFV <A&B>";
    const html = htmlDoEmail(email("LIGHT", base));
    expect(html).toContain("<b>Assunto:</b> Novo rateio GD · ALFA · LIGHT · competência 12/2026");
    expect(html).toContain("UFV &lt;A&amp;B&gt;</th>");
    expect(html).not.toContain("<A&B>");
    expect(html).toContain("<b>UCs Retiradas:</b> saldo &gt; 12 meses.<br>&nbsp;&nbsp;– 1 UC, com 1,0 MWh/mês de consumo compensável e 30,0 MWh de créditos.");
    expect(html).toMatch(/Novo rateio<\/td><td[^>]*>8,4<\/td><td[^>]*>10,5<\/td>/);
    expect(html).toContain("<b>Anexos</b>");
    expect(html).toContain("– UFV LAGO AZUL - rateio 2026-12.xlsx");
  });
});

// ---------------------------------------------------------------- Word
const desfaz = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const textos = (xml: string) => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => desfaz(m[1])).join("");
const pedacos = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<w:${tag}[ >].*?</w:${tag}>`, "gs"))].map((m) => m[0]);
const tabelas = (xml: string) => pedacos(xml, "tbl").map((t) => pedacos(t, "tr").map((r) => pedacos(r, "tc").map(textos)));
async function abrir(bytes: Uint8Array) {
  const z = await JSZip.loadAsync(bytes, { checkCRC32: true }), xml = await z.file("word/document.xml")!.async("string");
  return { z, xml, parte: (nome: string) => z.file(nome)!.async("string") };
}
const word = (emails: any[], x = {}) => abrir(documentoDosEmails(emails, { titulo: "E-mails", comprimir, quando: QUANDO, ...x }));

describe("e-mail da concessão: Word", () => {
  it("a tabela é a do e-mail, posição a posição", async () => {
    const e = email(), { xml } = await word([e]);
    expect(tabelas(xml)).toEqual([[["", "UFV PEDRA CLARA", "UFV LAGO AZUL", "TOTAL"], ...tabela(e)]]);
  });

  it("assunto, tabela, nota, gráfico, observações e anexos, nesta ordem", async () => {
    const { xml } = await word([email()]);
    const ordem = ["Assunto: Novo rateio GD · ALFA · LIGHT · competência 12/2026", "Energia contratada (kWh/mês)", "Saldo da situação futura = saldo atual", "Evolução do saldo de créditos em 6 meses (jan/27 a jun/27)", "<c:chart", "Observações", "UCs Retiradas:", "Anexos", "UFV LAGO AZUL - rateio 2026-12.xlsx"].map((t) => xml.indexOf(t));
    expect(ordem.every((x) => x > 0)).toBe(true);
    expect([...ordem].sort((a, b) => a - b)).toEqual(ordem);
    expect([...xml.matchAll(/<w:pStyle w:val="(Heading\d)"\/>.*?<w:t[^>]*>([^<]*)</gs)].map((m) => `${m[1]} ${m[2]}`)).toEqual([
      "Heading1 Assunto: Novo rateio GD · ALFA · LIGHT · competência 12/2026", "Heading2 Observações", "Heading3 UFV PEDRA CLARA", "Heading3 UFV LAGO AZUL", "Heading2 Anexos",
    ]);
  });

  it("o gráfico é do próprio Word: mostra os valores e abre a planilha dele para editar", async () => {
    const { z, xml, parte } = await word([email()]);
    const grafico = await parte("word/charts/chart1.xml");
    // o título vai no texto, acima do gráfico: dentro dele cobriria os números das colunas
    expect(grafico).toContain('<c:autoTitleDeleted val="1"/>');
    expect(grafico).not.toContain("<c:title>");
    // e no mesmo parágrafo do gráfico, que não se parte: senão o título fica numa folha e o gráfico na outra
    const p = pedacos(xml, "p").find((x) => x.includes("<c:chart"))!;
    expect([textos(p), p.includes("<w:keepLines/>")]).toEqual(["Evolução do saldo de créditos em 6 meses (jan/27 a jun/27): rateio atual × novo rateio (MWh)", true]);
    const serie = (n: number) => [...grafico.split("<c:ser>")[n].split("<c:val>")[1].matchAll(/<c:v>([^<]*)<\/c:v>/g)].map((m) => +(+m[1]).toFixed(3));
    expect(serie(1)).toEqual([39, 46, 53, 60.4, 68, 75.6]);
    expect(serie(2)).toEqual([8.4, 10.536, 12.673, 14.809, 16.946, 19.082]);
    expect(grafico).toContain('<c:externalData r:id="rId1">');
    expect(await parte("word/charts/_rels/chart1.xml.rels")).toContain('Target="../embeddings/saldo1.xlsx"');
    const wb = XLSX.read(await z.file("word/embeddings/saldo1.xlsx")!.async("uint8array"));
    expect(XLSX.utils.sheet_to_json(wb.Sheets.Saldo, { header: 1 }).map((l: any[]) => l.map((x) => (typeof x === "number" ? +x.toFixed(3) : x))).slice(0, 3)).toEqual([["Mês", "Rateio atual", "Novo rateio"], ["jan/27", 39, 8.4], ["fev/27", 46, 10.536]]);
  });

  it("muitas usinas: a folha deita e a tabela se divide, com TOTAL só na última", async () => {
    const muitas = (n: number) => ({ usinas: Array.from({ length: n }, (_, i) => usina(`u${i}`, `UFV ${i + 1}`)), ucs: Array.from({ length: n }, (_, i) => uc(`00200${10 + i}`, `u${i}`, 100, 0, 9000)) });
    const largura = (xml: string) => pedacos(xml, "tbl").map((t) => [...t.matchAll(/<w:gridCol w:w="(\d+)"/g)].reduce((s, m) => s + +m[1], 0));
    const quatro = (await word([email("LIGHT", muitas(4))])).xml, cinco = (await word([email("LIGHT", muitas(5))])).xml, onze = (await word([email("LIGHT", muitas(11))])).xml;
    expect(quatro).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
    expect(cinco).toContain('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>');
    expect(tabelas(onze).map((t) => t[0])).toEqual([["", "UFV 1", "UFV 2", "UFV 3", "UFV 4", "UFV 5", "UFV 6"], ["", "UFV 7", "UFV 8", "UFV 9", "UFV 10", "UFV 11", "TOTAL"]]);
    expect(Math.max(...largura(quatro))).toBeLessThanOrEqual(11906 - 2 * 1080);
    expect(Math.max(...largura(cinco), ...largura(onze))).toBeLessThanOrEqual(16838 - 2 * 1080);
  });

  it("vários e-mails num arquivo: cada concessão começa em outra folha, com o gráfico dela", async () => {
    const { z, xml } = await word([email("LIGHT"), email("ENEL SP")], { aviso: "dados fictícios" });
    expect(pedacos(xml, "sectPr")).toHaveLength(2);
    expect(Object.keys(z.files).filter((n) => /charts\/chart\d|embeddings/.test(n)).sort()).toEqual(["word/charts/chart1.xml", "word/charts/chart2.xml", "word/embeddings/saldo1.xlsx", "word/embeddings/saldo2.xlsx"]);
    expect(tabelas(xml).map((t) => t[0])).toEqual([["", "UFV PEDRA CLARA", "UFV LAGO AZUL", "TOTAL"], ["", "UFV RIO", "TOTAL"]]);
    expect(xml.match(/Dados fictícios/g)).toHaveLength(2);
  });

  it("nome com símbolo não quebra o arquivo", async () => {
    const base = carteira();
    base.usinas[0].nome = 'UFV <A&B> "C"';
    const { xml } = await word([email("LIGHT", base)]);
    expect(tabelas(xml)[0][0][1]).toBe('UFV <A&B> "C"');
    expect(xml).not.toContain("<A&B>");
  });
});
