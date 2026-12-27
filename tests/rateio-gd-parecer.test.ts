import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { parecerExecutivo } from "../public/rateio-gd/parecer.js";
import { curvaAgressoras } from "../public/rateio-gd/agressoras.js";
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
  });
});

describe("parecer: ressalvas e casos vazios", () => {
  it("alerta de concessão não conferida (V18) vira 'Com ressalvas'", () => {
    const r2 = { ...r, validacoes: [...r.validacoes.filter((v: any) => v.severidade !== "erro"), { codigo: "V18", severidade: "alerta", descricao: "x", detalhe: "" }] };
    const p: any = parecerExecutivo(r2, curvaAgressoras(r2, null));
    expect(p.kpis[3].valor).toBe("Com ressalvas");
    expect(p.kpis[3].apoio).toBe("V18");
  });
  it("beneficiária de outro titular sem a modalidade da usina (V13) é ressalva: a distribuidora pode recusar", () => {
    const r2 = { ...r, validacoes: [{ codigo: "V13", severidade: "alerta", descricao: "x", detalhe: "" }] };
    expect(parecerExecutivo(r2, curvaAgressoras(r2)).kpis[3]).toMatchObject({ valor: "Com ressalvas", apoio: "V13" });
  });

  it("alerta da planilha importada (linha de fora, situação desconhecida) também é ressalva; informação não", () => {
    const daPlanilha = [
      { codigo: "P03", severidade: "alerta", descricao: "x", detalhe: "" },
      { codigo: "P07", severidade: "info", descricao: "x", detalhe: "" },
    ];
    const r2 = { ...r, validacoes: [...daPlanilha, ...r.validacoes.filter((v: any) => v.severidade === "ok")] };
    const p: any = parecerExecutivo(r2, curvaAgressoras(r2, null));
    expect(p.kpis[3].valor).toBe("Com ressalvas");
    expect(p.kpis[3].apoio).toBe("P03");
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
