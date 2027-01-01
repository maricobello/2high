import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import JSZip from "jszip";
import { beforeAll, describe, expect, it } from "vitest";
import { calcularRateio, gerarDemo, initSync, paramsPadrao } from "../public/rateio-gd/pkg/rateio_core.js";
import { emailEmWord, pacoteDoMes } from "../public/rateio-gd/pacote.js";
import { planilhaDaUsina } from "../public/rateio-gd/planilha-usina.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const XLSX = createRequire(import.meta.url)("../public/rateio-gd/vendor/xlsx.full.min.js");
const comprimir = XLSX.CFB.utils._deflateRaw;
const QUANDO = new Date(2026, 11, 27, 14, 30);

beforeAll(() => {
  initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
});
const usina = (id: string, nome: string, distribuidora = "LIGHT") => ({
  id, nome, distribuidora, cliente: "ALFA", contratadaKwhMes: 10000, geradaMediaKwh: 9000, injetadaMediaKwh: 8000, periodoMedia: "jan–nov/26",
  potenciaKw: 0, modalidade: "autoconsumo_remoto", titularCnpjRaiz: "12345678", injetadaPrevistaKwh: [],
});
const uc = (instalacao: string, usinaId: string, distribuidora = "LIGHT") => ({
  instalacao, apelido: "LOJA", usinaId, pctAtual: 100, saldoKwh: 0, compensavelKwhMes: 9000, distribuidora, ativa: true, temFatura: true, subgrupo: "B3",
  tarifaRsKwh: 0.9, fixaZero: false, titularCnpjRaiz: "12345678", historicoCompensavelKwh: [],
});
const pedido = (usinas: any[], ucs: any[]) => {
  const entrada = { competencia: "2026-12", params: { ...JSON.parse(paramsPadrao()), metodo: "classico" }, usinas, ucs };
  return { entrada, res: JSON.parse(calcularRateio(JSON.stringify(entrada))), comprimir, quando: QUANDO };
};
const abrir = (bytes: Uint8Array) => JSZip.loadAsync(bytes, { checkCRC32: true });
const desfaz = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const textos = (xml: string) => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => desfaz(m[1]));
const linhasDaTabela = (xml: string) => [...xml.matchAll(/<w:tr>.*?<\/w:tr>/gs)].map((r) => [...r[0].matchAll(/<w:tc>.*?<\/w:tc>/gs)].map((c) => textos(c[0]).join("")));

describe("pacote do mês", () => {
  it("uma pasta de planilhas por concessão, um e-mail por concessão e todos juntos, sem nome repetido nem símbolo proibido", async () => {
    const p = pedido([usina("u1", "UFV Água/Boa"), usina("u2", "UFV ÁGUA BOA"), usina("u3", "UFV Rio", "ENEL SP")], [uc("0010001", "u1"), uc("0010002", "u2"), uc("0010003", "u3", "ENEL SP")]);
    const z = await abrir(pacoteDoMes(p));
    expect(Object.keys(z.files)).toEqual([
      "Planilhas/LIGHT/UFV Água Boa - rateio 2026-12.xlsx", "Planilhas/LIGHT/UFV ÁGUA BOA (2) - rateio 2026-12.xlsx", "Planilhas/ENEL SP/UFV Rio - rateio 2026-12.xlsx",
      "Emails/Todas as concessões - e-mails 2026-12.docx", "Emails/Por concessão/LIGHT - e-mail 2026-12.docx", "Emails/Por concessão/ENEL SP - e-mail 2026-12.docx",
      "Controle/Controle do rateio 2026-12.xlsx",
    ]);
    const wb = XLSX.read(await z.file("Planilhas/ENEL SP/UFV Rio - rateio 2026-12.xlsx")!.async("uint8array"));
    expect(wb.Sheets["Resumo do rateio"].A1.v).toBe("UFV Rio");
  });

  it("com uma concessão só não repete o e-mail", async () => {
    const z = await abrir(pacoteDoMes(pedido([usina("u1", "UFV A")], [uc("0010001", "u1")])));
    expect(Object.keys(z.files)).toEqual(["Planilhas/LIGHT/UFV A - rateio 2026-12.xlsx", "Emails/Por concessão/LIGHT - e-mail 2026-12.docx", "Controle/Controle do rateio 2026-12.xlsx"]);
  });

  it("o arquivo avulso é igual ao do pacote, com o mesmo nome", async () => {
    const p = pedido([usina("u1", "UFV Água/Boa"), usina("u2", "UFV ÁGUA BOA")], [uc("0010001", "u1"), uc("0010002", "u2")]), z = await abrir(pacoteDoMes(p));
    const planilha = planilhaDaUsina({ ...p, id: "u2" }), email = emailEmWord({ ...p, concessao: p.res.concessoes[0] });
    expect([planilha.nome, email.nome]).toEqual(["UFV ÁGUA BOA (2) - rateio 2026-12.xlsx", "LIGHT - e-mail 2026-12.docx"]);
    expect(await z.file(`Planilhas/LIGHT/${planilha.nome}`)!.async("uint8array")).toEqual(planilha.bytes);
    expect(await z.file(`Emails/Por concessão/${email.nome}`)!.async("uint8array")).toEqual(email.bytes);
  });

  it("e-mails e planilhas dizem o mesmo número, posição a posição, e todo anexo citado está no pacote", async () => {
    const entrada = JSON.parse(gerarDemo(7)), nf = (casas: number) => new Intl.NumberFormat("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas, signDisplay: "negative" });
    const kwh = (x: any) => nf(0).format(x), pct = (x: any) => `${nf(1).format(x * 100)}%`;
    /** linha do e-mail → linha do Resumo, coluna da usina e coluna do total da concessão */
    const ONDE: [string, number, string, string, (x: any) => string][] = [
      ["Energia contratada (kWh/mês)", 5, "B", "D", kwh], ["Energia gerada, média (kWh/mês)", 6, "B", "D", kwh], ["Energia injetada, média (kWh/mês)", 7, "B", "D", kwh],
      ["UCs no rateio", 16, "B", "D", kwh], ["UCs no rateio, situação futura", 16, "C", "E", kwh], ["Consumo compensável (kWh/mês)", 10, "B", "D", kwh], ["Consumo compensável, situação futura (kWh/mês)", 10, "C", "E", kwh],
      ["Atendimento do contrato", 11, "B", "D", pct], ["Atendimento do contrato, situação futura", 11, "C", "E", pct], ["Saldo de créditos (kWh)", 13, "B", "D", kwh], ["Saldo de créditos, situação futura (kWh)", 13, "C", "E", kwh], ["UCs excluídas", 18, "C", "E", kwh],
    ];
    let conferidos = 0;
    for (const metodo of ["classico", "personalizado"]) {
      const res = JSON.parse(calcularRateio(JSON.stringify({ ...entrada, params: { ...entrada.params, metodo } }))), z = await abrir(pacoteDoMes({ res, entrada, comprimir, quando: QUANDO })), arquivos = Object.keys(z.files);
      const juntos = await (await abrir(await z.file("Emails/Todas as concessões - e-mails " + res.competencia + ".docx")!.async("uint8array"))).file("word/document.xml")!.async("string");
      for (const c of res.concessoes) {
        const xml = await (await abrir(await z.file(`Emails/Por concessão/${c.distribuidora} - e-mail ${res.competencia}.docx`)!.async("uint8array"))).file("word/document.xml")!.async("string");
        const linhas = linhasDaTabela(xml), usinas = linhas[0].slice(1, -1), depois = textos(xml).slice(textos(xml).lastIndexOf("Anexos") + 1);
        expect(depois).toHaveLength(usinas.length);
        for (let i = 0; i < usinas.length; i++) {
          const caminho = `Planilhas/${c.distribuidora}/${depois[i]}`;
          expect(arquivos).toContain(caminho);
          const ws = XLSX.read(await z.file(caminho)!.async("uint8array")).Sheets["Resumo do rateio"];
          expect(ws.A1.v).toBe(usinas[i]);
          for (const [rotulo, n, daUsina, doTotal, texto] of ONDE) {
            const l = linhas.find((x) => x[0] === rotulo)!;
            expect([rotulo, l[1 + i].replace(" (proxy)", ""), l.at(-1)]).toEqual([rotulo, texto(ws[daUsina + n].v), texto(ws[doTotal + n].v)]);
            conferidos += 2;
          }
        }
        // o arquivo com todos traz as mesmas linhas
        for (const l of linhas) expect(linhasDaTabela(juntos).map((x) => x.join("|"))).toContain(l.join("|"));
      }
    }
    expect(conferidos).toBeGreaterThan(200);
  });
});
