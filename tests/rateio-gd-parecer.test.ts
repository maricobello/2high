import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { parecerExecutivo } from "../public/rateio-gd/parecer.js";
import { curvaAgressoras } from "../public/rateio-gd/agressoras.js";
import { dadosDoDossie } from "../public/rateio-gd/dossie.js";
import { RESSALVAS } from "../public/rateio-gd/planilha.js";
import { calcularRateio, gerarDemo, initSync } from "../public/rateio-gd/pkg/rateio_core.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
let r: any;
let alt: any;
beforeAll(() => {
  initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
  const e = JSON.parse(gerarDemo(7));
  r = JSON.parse(calcularRateio(JSON.stringify({ ...e, params: { ...e.params, metodo: "classico" } })));
  alt = JSON.parse(calcularRateio(JSON.stringify({ ...e, params: { ...e.params, metodo: "otimizado" } })));
});

describe("parecer executivo", () => {
  it("traz os 4 números que decidem, tirados do motor e da curva", () => {
    const c = curvaAgressoras(r, alt);
    const p: any = parecerExecutivo(r, c);
    expect(p.kpis.map((k: any) => k.k)).toEqual(["economia", "semCredito", "carga", "validacao"]);
    expect(p.kpis[0].valor).toBe(`R$ ${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 }).format(Math.round(c.total.recuperavelRs))}`);
    expect(p.kpis[3].valor).toBe("Sim");
    expect(p.manchete).toContain("economiza");
  });

  it("rótulos curtos (até 3 palavras), manchete de uma linha e explicação no ⓘ", () => {
    const p: any = parecerExecutivo(r, curvaAgressoras(r, alt));
    for (const k of p.kpis) {
      expect(k.rotulo.split(/\s+/).length).toBeLessThanOrEqual(3);
      expect(k.ajuda.length).toBeGreaterThan(20);
    }
    expect(p.manchete.length).toBeLessThanOrEqual(60);
    expect(p.manchete).not.toMatch(/\(/);
  });

  it("não cita a empresa fictícia: o texto vale para a planilha de qualquer empresa", () => {
    const p: any = parecerExecutivo(r, curvaAgressoras(r, alt), { importada: true });
    expect(p.kpis.map((k: any) => k.ajuda).join(" ")).not.toMatch(/ALFA|BETA/);
    expect(p.kpis[2].ajuda).toMatch(/Mínimo do contrato: 90,0%\./);
  });

  it("ordena as recomendações por prioridade e impacto, e aponta o método melhor", () => {
    const c = curvaAgressoras(r, alt);
    const p: any = parecerExecutivo(r, c);
    const ordem = { alta: 0, media: 1, baixa: 2 } as const;
    const prios = p.recomendacoes.map((x: any) => ordem[x.prioridade as keyof typeof ordem]);
    expect([...prios].sort((a, b) => a - b)).toEqual(prios);
    expect(p.recomendacoes[0].titulo).toBe("Protocolar o novo rateio");
    if (c.metodoMelhor) expect(p.recomendacoes.some((x: any) => x.titulo.startsWith("Usar o método"))).toBe(true);
  });

  it("erro de validação vem primeiro e bloqueia", () => {
    const comErro = { ...r, validacoes: [...r.validacoes, { codigo: "V08", severidade: "erro", descricao: "Ponte do saldo não fecha", detalhe: "" }] };
    const p: any = parecerExecutivo(comErro, curvaAgressoras(comErro, null));
    expect(p.recomendacoes[0].titulo).toBe("Corrigir 1 erro de validação");
    expect(p.kpis[3].valor).toBe("Não");
    // enquanto houver erro, protocolar não é ação
    expect(p.recomendacoes.map((x: any) => x.titulo)).not.toContain("Protocolar o novo rateio");
  });

  it("auditoria LGPD: texto apagado não impede protocolar; UC de pessoa física fora do cálculo, sim", () => {
    const com = (codigo: string, severidade: string) => {
      const r2 = { ...r, validacoes: [...r.validacoes, { codigo, severidade, descricao: "", detalhe: "" }] };
      return (parecerExecutivo(r2, curvaAgressoras(r2, null)) as any).kpis[3].valor;
    };
    expect(com("L03", "alerta")).toBe("Sim");
    expect(com("L01", "erro")).toBe("Não");
  });

  it("usina abaixo da carga mínima vira recomendação de captar UCs", () => {
    const u = { ...r.usinas[0], cargaNova: 0.5, contratadaKwhMes: 100000 };
    const r2 = { ...r, usinas: [u, ...r.usinas.slice(1)] };
    const p: any = parecerExecutivo(r2, curvaAgressoras(r2, null));
    const rec = p.recomendacoes.find((x: any) => x.titulo.startsWith("Captar UCs"));
    expect(rec).toBeTruthy();
    expect(rec.impacto).toBe("40 MWh/mês");
    // falta pequena não vira "0 MWh/mês"
    const impacto = (cargaNova: number) => {
      const r3 = { ...r, usinas: [{ ...u, cargaNova }] };
      return (parecerExecutivo(r3, curvaAgressoras(r3, null)) as any).recomendacoes.find((x: any) => x.titulo.startsWith("Captar UCs")).impacto;
    };
    expect(impacto(0.898)).toBe("0,2 MWh/mês");
    expect(impacto(0.8994)).toBe("0,1 MWh/mês");
  });
});

describe("cobrança da geradora", () => {
  // três usinas de 100 MWh: 60% e 75% de performance (abaixo de 80%) e uma de 90%, que não se cobra
  const usinas = () => [0.6, 0.75, 0.9].map((performance, i) => ({ ...r.usinas[0], id: `u${i}`, nome: `UFV ${i}`, contratadaKwhMes: 100000, injetadaMediaKwh: 100000 * performance, performance, abaixoPerformance: performance < 0.8 }));

  it("o número é o que as usinas abaixo do mínimo deixaram de entregar, e não a falta de crédito da carteira", () => {
    const r2 = { ...r, usinas: usinas() };
    const rec = (parecerExecutivo(r2, curvaAgressoras(r2, null)) as any).recomendacoes.find((x: any) => x.titulo.startsWith("Cobrar geração"));
    expect(rec).toMatchObject({ titulo: "Cobrar geração de 2 usinas (performance < 80,0%)", impacto: "65 MWh/mês" });
  });

  it("o PDF cobra o mesmo número", () => {
    const d: any = dadosDoDossie({ res: { ...r, usinas: usinas() } });
    expect(d.problemas.find((x: any) => x.cod === "GD-01")).toMatchObject({ n: 2, conduta: "Carga limitada a 90,0% do contrato; cobrar da geradora 65 MWh/mês não entregues." });
  });
});

describe("parecer: ressalvas e casos vazios", () => {
  it("alerta de concessão não conferida (V18) vira 'Com ressalvas'", () => {
    const r2 = { ...r, validacoes: [...r.validacoes.filter((v: any) => v.severidade !== "erro"), { codigo: "V18", severidade: "alerta", descricao: "x", detalhe: "" }] };
    const p: any = parecerExecutivo(r2, curvaAgressoras(r2, null));
    expect(p.kpis[3].valor).toBe("Com ressalvas");
    expect(p.kpis[3].apoio).toBe("sem distribuidora");
  });
  it("beneficiária de outro titular sem a modalidade da usina (V13) é ressalva: a distribuidora pode recusar", () => {
    const r2 = { ...r, validacoes: [{ codigo: "V13", severidade: "alerta", descricao: "x", detalhe: "" }] };
    expect(parecerExecutivo(r2, curvaAgressoras(r2)).kpis[3]).toMatchObject({ valor: "Com ressalvas", apoio: "CNPJ diferente" });
  });

  it("alerta da planilha importada (linha de fora, situação desconhecida) também é ressalva; informação não", () => {
    const daPlanilha = [
      { codigo: "P03", severidade: "alerta", descricao: "x", detalhe: "" },
      { codigo: "P07", severidade: "info", descricao: "x", detalhe: "" },
    ];
    const r2 = { ...r, validacoes: [...daPlanilha, ...r.validacoes.filter((v: any) => v.severidade === "ok")] };
    const p: any = parecerExecutivo(r2, curvaAgressoras(r2, null));
    expect(p.kpis[3].valor).toBe("Com ressalvas");
    expect(p.kpis[3].apoio).toBe("linha sem dados");
  });
  it("ressalva vem escrita, não em código: até duas, e quantas mais", () => {
    const apoio = (...codigos: string[]) => {
      const r2 = { ...r, validacoes: codigos.map((codigo) => ({ codigo, severidade: "alerta", descricao: "Descrição longa da verificação", detalhe: "" })) };
      return (parecerExecutivo(r2, curvaAgressoras(r2, null)) as any).kpis[3].apoio;
    };
    expect(apoio("V13", "P12")).toBe("CNPJ diferente · sem tarifa");
    // a mais importante primeiro, na ordem que for: arquivo cortado, depois o que a distribuidora pode recusar
    expect(apoio("P12", "P04", "V13", "P06")).toBe("CNPJ diferente · valor que não é número · mais 2");
    expect(apoio("V13", "P16")).toBe("total não bate · CNPJ diferente");
    // toda ressalva da planilha tem nome curto
    for (const [codigo, [severidade]] of Object.entries(RESSALVAS)) if (codigo[0] === "P" && severidade === "alerta") expect(apoio(codigo), codigo).toMatch(/^[a-zA-Zçãõáéíóúâê ]{8,26}$/);
    expect(apoio("V14")).toBe("GD III, titular ≥ 25%");
  });
  it("erro ou ressalva leva à Validação, onde está o detalhe", () => {
    const kpi = (...validacoes: object[]) => (parecerExecutivo({ ...r, validacoes }, curvaAgressoras(r, null)) as any).kpis[3];
    expect(kpi({ codigo: "V08", severidade: "erro", descricao: "x", detalhe: "" }).aba).toBe("validacao");
    expect(kpi({ codigo: "P12", severidade: "alerta", descricao: "x", detalhe: "" }).aba).toBe("validacao");
    expect(kpi().aba).toBeUndefined();
  });
  it("valor em MWh no lugar de kWh (P18): a manchete não elogia nem promete economia", () => {
    const comErro = (codigo: string) => ({ ...r, validacoes: [...r.validacoes, { codigo, severidade: "erro", descricao: "x", detalhe: "" }] });
    const manchete = (codigo: string) => (parecerExecutivo(comErro(codigo), curvaAgressoras(comErro(codigo), null)) as any).manchete;
    expect(manchete("P18")).toBe("Confira se a planilha está em kWh ou MWh");
    expect(manchete("P01")).toContain("economiza");
  });
  it("usina sem injetada: na base falta a fatura; na planilha, falta preencher a coluna", () => {
    const r2 = { ...r, usinas: r.usinas.map((u: any, i: number) => ({ ...u, injetadaProxy: i < 2 })) };
    const item = (opcoes?: object) => (parecerExecutivo(r2, curvaAgressoras(r2, null), opcoes) as any).recomendacoes.find((x: any) => x.impacto === "qualidade do dado");
    expect(item()).toMatchObject({ titulo: "Faturas de 2 usinas faltando na base", detalhe: "Injetada estimada pela gerada" });
    expect(item({ importada: true })).toMatchObject({ titulo: "Injetada de 2 usinas em branco na planilha", detalhe: "Vale a gerada até preencher" });
  });
  it("sem usinas nem UCs não mostra NaN nem -0", () => {
    const vazio = { ...r, usinas: [], linhas: [], projecoes: [], kpis: { ...r.kpis, cargaNova: 0, cargaAtual: 0, incluidas: 0, zeradas: 0, realocadas: 0 } };
    const p: any = parecerExecutivo(vazio, curvaAgressoras(vazio, null));
    const txt = JSON.stringify(p);
    expect(txt).not.toMatch(/NaN|undefined|-0,0/);
  });
});
