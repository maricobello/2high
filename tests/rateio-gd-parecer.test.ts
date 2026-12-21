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
    expect(p.manchete).toContain("reduz o consumo pago sem crédito");
  });

  it("ordena as recomendações por prioridade e impacto, e aponta o método melhor", () => {
    const c = curvaAgressoras(r, alt);
    const p: any = parecerExecutivo(r, c);
    const ordem = { alta: 0, media: 1, baixa: 2 } as const;
    const prios = p.recomendacoes.map((x: any) => ordem[x.prioridade as keyof typeof ordem]);
    expect([...prios].sort((a, b) => a - b)).toEqual(prios);
    expect(p.recomendacoes[0].titulo).toBe("Protocolar o novo rateio nas distribuidoras");
    if (c.metodoMelhor) expect(p.recomendacoes.some((x: any) => x.titulo.startsWith("Usar o método"))).toBe(true);
  });

  it("erro de validação vem primeiro e bloqueia", () => {
    const comErro = { ...r, validacoes: [...r.validacoes, { codigo: "V08", severidade: "erro", descricao: "Ponte do saldo não fecha", detalhe: "" }] };
    const p: any = parecerExecutivo(comErro, curvaAgressoras(comErro, null));
    expect(p.recomendacoes[0].titulo).toMatch(/^Corrigir 1 erro/);
    expect(p.kpis[3].valor).toBe("Não");
  });

  it("usina abaixo da carga mínima vira recomendação de captar UCs", () => {
    const u = { ...r.usinas[0], cargaNova: 0.5, contratadaKwhMes: 100000 };
    const r2 = { ...r, usinas: [u, ...r.usinas.slice(1)] };
    const p: any = parecerExecutivo(r2, curvaAgressoras(r2, null));
    const rec = p.recomendacoes.find((x: any) => x.titulo.startsWith("Captar UCs novas"));
    expect(rec).toBeTruthy();
    expect(rec.impacto).toBe("40 MWh/mês");
  });
});
