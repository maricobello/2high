import { readFileSync } from "node:fs";
import path from "node:path";
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import { extractText, getDocumentProxy } from "unpdf";
import { beforeAll, describe, expect, it } from "vitest";
import { curvaAgressoras } from "../public/rateio-gd/agressoras.js";
import { cenarios, dadosDoDossie, exames, limpa, montarDossie, nomeArquivoDossie, numeroProntuario, prognostico, resumoExecutivo, triagemDaUsina } from "../public/rateio-gd/dossie.js";
import { calcularRateio, gerarDemo, initSync } from "../public/rateio-gd/pkg/rateio_core.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const raiz = process.cwd();
const fonte = (n: string) => readFileSync(path.join(raiz, "public/rateio-gd/vendor/fontes", n)).toString("base64");
let entrada: any;
let cl: any;
let ot: any;

beforeAll(() => {
  initSync({ module: readFileSync(path.join(raiz, "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
  entrada = JSON.parse(gerarDemo(7));
  cl = JSON.parse(calcularRateio(JSON.stringify({ ...entrada, params: { ...entrada.params, metodo: "classico" } })));
  ot = JSON.parse(calcularRateio(JSON.stringify({ ...entrada, params: { ...entrada.params, metodo: "otimizado" } })));
});

async function textoDoPdf(doc: any) {
  const pdf = await getDocumentProxy(new Uint8Array(doc.output("arraybuffer")));
  const { text } = await extractText(pdf, { mergePages: true });
  return { text: text as string, paginas: pdf.numPages };
}

describe("dossiê do rateio (prontuário em PDF)", () => {
  it("põe cada método no seu lugar, com qualquer um em uso", () => {
    expect(cenarios(cl, ot).cl).toBe(cl);
    expect(cenarios(cl, ot).ot).toBe(ot);
    expect(cenarios(ot, cl).cl).toBe(cl);
    expect(cenarios(ot, cl).ot).toBe(ot);
    expect(cenarios(cl, null).ot).toBeNull();
  });

  it("exames trazem atual, clássico e otimizado dos indicadores do motor", () => {
    const d = dadosDoDossie({ res: cl, alt: ot, empresa: "ALFA" });
    const L = exames(d).filter((l: any) => !l.grupo);
    const ef = L.find((l: any) => l.nome.startsWith("Eficiência"));
    expect(ef.v).toEqual([cl.kpis.eficienciaAtual, cl.kpis.eficienciaNova, ot.kpis.eficienciaNova]);
    const carga = L.find((l: any) => l.nome.startsWith("Carga ("));
    expect(carga.v).toEqual([cl.kpis.cargaAtual, cl.kpis.cargaNova, ot.kpis.cargaNova]);
    const sem = L.find((l: any) => l.nome.startsWith("Consumo sem crédito"));
    expect(sem.v).toEqual([cl.kpis.descobertoAtualKwh, cl.kpis.descobertoNovoKwh, ot.kpis.descobertoNovoKwh]);
    // a mesma tabela com o otimizado em uso não muda os números
    const d2 = dadosDoDossie({ res: ot, alt: cl, empresa: "ALFA" });
    expect(exames(d2).filter((l: any) => !l.grupo).find((l: any) => l.nome.startsWith("Eficiência")).v).toEqual(ef.v);
  });

  it("recomenda o método que deixa menos a pagar à distribuidora, como a tela, mesmo com eficiência menor", () => {
    const e = JSON.parse(gerarDemo(1)), roda = (metodo: string) => JSON.parse(calcularRateio(JSON.stringify({ ...e, params: { ...e.params, metodo } })));
    const c = roda("classico"), pe = roda("personalizado"), pago = (r: any) => (curvaAgressoras(r) as any).total.semCreditoNovoRs;
    expect(pe.kpis.eficienciaNova).toBeLessThan(c.kpis.eficienciaNova);
    expect(pago(pe)).toBeLessThan(pago(c));
    const ganho = `R$ ${Math.round(pago(c) - pago(pe)).toLocaleString("pt-BR")}/mês a menos`;
    for (const d of [dadosDoDossie({ res: pe, alt: c }), dadosDoDossie({ res: c, alt: pe })]) expect(prognostico(d).at(-1)!.s).toContain(`Recomendado: método personalizado, ${ganho} pagos à distribuidora do que na fórmula clássica`);
    // o contrário também: se a clássica paga menos, é ela
    const trocado = (r: any, metodo: string) => ({ ...r, params: { ...r.params, metodo } });
    expect(prognostico(dadosDoDossie({ res: trocado(pe, "classico"), alt: trocado(c, "personalizado") })).at(-1)!.s).toContain(`Recomendado: fórmula clássica, ${ganho} pagos à distribuidora do que no método personalizado`);
  });

  it("métodos empatados: diz que a fórmula clássica basta, sem citar a empresa fictícia", () => {
    const igual = { ...cl, params: { ...cl.params, metodo: "otimizado" } };
    const frase = prognostico(dadosDoDossie({ res: cl, alt: igual, importada: true })).at(-1)!.s;
    expect(frase).toMatch(/^Os dois métodos deixam o mesmo valor a pagar: a fórmula clássica, a da planilha de rateio, basta\.$/);
  });

  it("classificação de risco segue a curva e as regras do rateio", () => {
    const p = { cargaMinima: 0.9, performanceMinima: 0.8 };
    const base = { contratadaKwh: 1000, performance: 0.95, cargaNova: 0.95, saldoOciosoKwh: 0, acoes: [] as unknown[], classe: "C" };
    expect(triagemDaUsina({ ...base, classe: "A", performance: 0.7 }, p)).toBe("vermelho");
    expect(triagemDaUsina({ ...base, classe: "A" }, p)).toBe("laranja");
    expect(triagemDaUsina({ ...base, performance: 0.7 }, p)).toBe("laranja");
    expect(triagemDaUsina({ ...base, classe: "B" }, p)).toBe("amarelo");
    expect(triagemDaUsina({ ...base, cargaNova: 0.85 }, p)).toBe("amarelo");
    expect(triagemDaUsina({ ...base, acoes: [{}] }, p)).toBe("verde");
    expect(triagemDaUsina(base, p)).toBe("azul");
    const d = dadosDoDossie({ res: cl, alt: ot, empresa: "ALFA" });
    expect(Object.values(d.porTriagem).reduce((a: number, b: any) => a + b, 0)).toBe(cl.usinas.length);
  });

  it("resumo e prognóstico citam os três cenários e recomendam um método", () => {
    const d = dadosDoDossie({ res: cl, alt: ot, empresa: "ALFA" });
    const r = resumoExecutivo(d).join(" ");
    expect(r).toMatch(/fórmula clássica/);
    expect(r).toMatch(/^Carteira com 5 usinas e 814 UCs no rateio atual/);
    // a última frase diz o mesmo que "Protocolar" na tela: sim, com ressalvas ou não
    const envio = (...vs: [string, string][]) => resumoExecutivo(dadosDoDossie({ res: { ...cl, validacoes: vs.map(([codigo, severidade]) => ({ codigo, severidade, descricao: codigo, detalhe: "", fonte: "" })) }, alt: ot })).at(-1);
    expect(envio(["V01", "ok"])).toBe("Validação: nenhum erro; lote apto para envio à distribuidora.");
    expect(envio(["V13", "alerta"], ["V11", "alerta"])).toBe("Validação: nenhum erro, mas confira antes do envio à distribuidora: CNPJ diferente (detalhe na seção de validação).");
    expect(envio(["V02", "erro"], ["V13", "alerta"])).toBe("Validação: 1 erro a corrigir antes do envio à distribuidora.");
    expect(resumoExecutivo(dadosDoDossie({ res: { ...cl, usinas: cl.usinas.slice(0, 1) }, alt: ot }))[0]).toMatch(/^Carteira com 1 usina e 814 UCs/);
    expect(r).toMatch(/otimizado/);
    const pr = prognostico(d);
    expect(pr.map((x: any) => x.k)).toEqual(["atual", "classico", "otimizado", null]);
    expect(pr.at(-1)!.s).toMatch(/^Recomendado: /);
  });

  it("número do prontuário é estável e o nome do arquivo é limpo", () => {
    expect(numeroProntuario(cl, "ALFA")).toBe(numeroProntuario(cl, "ALFA"));
    expect(numeroProntuario(cl, "ALFA")).toMatch(/^RGD-ALFA-202611-[0-9A-Z]{7}$/);
    expect(numeroProntuario(cl, "ALFA")).not.toBe(numeroProntuario(ot, "ALFA"));
    expect(nomeArquivoDossie("ALFA", "2026-11")).toBe("prontuario_rateio_alfa_2026-11.pdf");
    expect(nomeArquivoDossie("*", "2026-11")).toBe("prontuario_rateio_todas_2026-11.pdf");
    expect(limpa("Σ novo rateio ✓")).toBe("soma do novo rateio ok");
    expect(limpa("N = M ÷ ΣM")).toBe("N = M ÷ soma do M");
  });

  it("gera o PDF com todas as seções, os três cenários e as folhas numeradas", async () => {
    const doc = montarDossie({ jsPDF, autoTable, fontes: { regular: fonte("Geist-Regular.ttf"), negrito: fonte("Geist-SemiBold.ttf") } }, { res: cl, alt: ot, empresa: "ALFA", origem: "Dados fictícios (demonstração)", emissao: new Date("2026-12-20T14:05:00") });
    const { text, paginas } = await textoDoPdf(doc);
    expect(paginas).toBeGreaterThanOrEqual(8);
    for (const s of ["PRONTUÁRIO DO RATEIO GD", "IDENTIFICAÇÃO", "CLASSIFICAÇÃO DE RISCO", "SINAIS VITAIS", "RESUMO EXECUTIVO", "CONDUTA PRIORITÁRIA", "PROGNÓSTICO", "EXAMES", "EXAMES DE IMAGEM", "HIPÓTESES DIAGNÓSTICAS", "PRESCRIÇÃO", "VALIDAÇÃO DO LOTE", "EVOLUÇÃO", "ANEXO I", "MÉTODO, FONTES E RESPONSABILIDADE"]) expect(text).toContain(s);
    for (const s of ["Rateio atual", "Novo · clássico", "Novo · otimizado", "Saldo de créditos projetado", "Curva ABC", `Folha ${paginas} de ${paginas}`, numeroProntuario(cl, "ALFA"), "somente leitura"]) expect(text).toContain(s);
    expect(text).not.toMatch(/\bIA\b|intelig[eê]ncia artificial/i);
  });

  it("com planilha importada, as fontes são a planilha, lida só na memória, e não a base", async () => {
    const lib = { jsPDF, autoTable, fontes: { regular: fonte("Geist-Regular.ttf"), negrito: fonte("Geist-SemiBold.ttf") } };
    const texto = async (e: object) => (await textoDoPdf(montarDossie(lib, { res: cl, alt: ot, empresa: "ALFA", ...e }))).text.replace(/\s+/g, " ");
    const daBase = await texto({ origem: "base · foto 11/2026" }), daPlanilha = await texto({ origem: "Importado: carteira.xlsx", importada: true });
    expect(daBase).toContain("lidos da base em modo somente leitura");
    expect(daBase).toContain("dados da base em somente leitura");
    expect(daPlanilha).toContain("lidos da planilha importada, só na memória do computador (nada foi gravado nem enviado)");
    expect(daPlanilha).toContain("Dado pessoal reconhecido foi descartado na leitura e titular pessoa física ficou fora do cálculo (LGPD).");
    expect(daPlanilha).toContain("dados da planilha importada");
    expect(daPlanilha).not.toMatch(/média da base|foto da base|lidos? da base|dados da base|histórico de injeção da base/);
  });

  it("chama o método pelo nome do que foi calculado: com o personalizado, o PDF não fala em otimizado", async () => {
    const lib = { jsPDF, autoTable, fontes: { regular: fonte("Geist-Regular.ttf"), negrito: fonte("Geist-SemiBold.ttf") } };
    const texto = async (res: object, alt: object) => (await textoDoPdf(montarDossie(lib, { res, alt, empresa: "ALFA" }))).text.replace(/\s+/g, " ");
    const pe = JSON.parse(calcularRateio(JSON.stringify({ ...entrada, params: { ...entrada.params, metodo: "personalizado" } })));
    for (const t of [await texto(pe, cl), await texto(cl, pe)]) {
      expect(t.match(/.{40}\botim(iz|\.).{20}/i)?.[0]).toBeUndefined();
      for (const s of ["(fórmula clássica e personalizado)", "% no personalizado", "person. ", "Novo · personalizado", "Novo rateio personalizado: saldo", "método personalizado ("]) expect(t).toContain(s);
    }
    const comOtimizado = await texto(ot, cl);
    expect(comOtimizado.match(/.{40}\bperson(aliz|\.).{20}/i)?.[0]).toBeUndefined();
    for (const s of ["(fórmula clássica e otimizado)", "Novo rateio otimizado: saldo", "método otimizado ("]) expect(comOtimizado).toContain(s);
  });

  it("as propriedades do arquivo não citam a empresa fictícia", async () => {
    const doc = montarDossie({ jsPDF, autoTable, fontes: { regular: fonte("Geist-Regular.ttf"), negrito: fonte("Geist-SemiBold.ttf") } }, { res: cl, alt: ot, origem: "Importado: carteira.xlsx", importada: true });
    const { info } = (await (await getDocumentProxy(new Uint8Array(doc.output("arraybuffer")))).getMetadata()) as { info: any };
    expect(info.Keywords).toBe("rateio, GD, prontuário");
    expect(JSON.stringify(info)).not.toMatch(/ALFA/);
  });

  it("sem o outro método e com previsão: não quebra e mostra a previsão", async () => {
    const meses = ["2026-12", "2027-01"];
    const previsao = [{ nome: "U1", metodo: "estimada", fatorPerformance: 0.9, mesesUsados: 12, alertas: [], meses: meses.map((m) => ({ competencia: m, previstaKwh: 1000, p10Kwh: 900, p90Kwh: 1100, estimadaKwh: 0 })) }];
    const doc = montarDossie({ jsPDF, autoTable, fontes: { regular: fonte("Geist-Regular.ttf"), negrito: fonte("Geist-SemiBold.ttf") } }, { res: ot, alt: null, empresa: "*", previsao });
    const { text } = await textoDoPdf(doc);
    expect(text).toContain("Previsão de injeção");
    expect(text).toContain("Todas as empresas");
  });
});
