import { describe, expect, it } from "vitest";
import { baseSimulada, competenciaAnterior, EMPRESAS_SIMULADAS, MESES_FOTO } from "../src/modules/rateio-gd/simulado";
import { entradaDoBanco } from "../src/modules/rateio-gd/banco";
import { motor } from "../src/modules/rateio-gd/motor";

const HOJE = new Date(Date.UTC(2026, 11, 15));

describe("carteira simulada", () => {
  it("é determinística e tem as duas empresas fictícias", () => {
    const a = baseSimulada(HOJE);
    expect(a.ultima).toBe("2026-11");
    expect(a.fotos.size).toBe(MESES_FOTO);
    for (const e of EMPRESAS_SIMULADAS) expect(a.usinas.some((u) => u.nome?.startsWith(`${e} `))).toBe(true);
    const b = baseSimulada(new Date(Date.UTC(2026, 11, 20)));
    expect(b).toBe(a);
  });

  it("toda usina da foto soma 100% e tem contrato", () => {
    const base = baseSimulada(HOJE);
    const soma = new Map<number, number>();
    for (const u of base.fotos.get(base.ultima)!) soma.set(u.id_usina, (soma.get(u.id_usina) ?? 0) + (u.percentual ?? 0));
    for (const [id, s] of soma) {
      expect(base.contratos.get(id)).toBeGreaterThan(0);
      // usinas que recebem a UC duplicada passam de 100% (cadastro duplicado de propósito)
      expect(s).toBeGreaterThanOrEqual(99.99);
    }
  });
});

describe("pipeline com a carteira simulada", () => {
  it("monta a entrada, aplica as regras de qualidade e roda o motor sem erro de validação de soma", async () => {
    const comp = competenciaAnterior();
    const d = await entradaDoBanco(comp, "ALFA");
    expect(d.entrada?.ucs.length).toBeGreaterThan(500);
    const textos = d.avisos.map((a) => a.texto).join("\n");
    expect(textos).toMatch(/dados simulados/);
    expect(textos).toMatch(/Faturas paradas/);
    expect(textos).toMatch(/sem injeção/);
    expect(d.previsao.length).toBe(d.entrada!.usinas.length);
    const m = await motor();
    const r = m.calcular({ ...d.entrada!, params: m.params() });
    expect(r.usinas.length).toBe(d.entrada!.usinas.length);
    expect(r.validacoes.filter((v) => v.severidade === "erro" && /soma/i.test(v.descricao ?? ""))).toEqual([]);
  }, 120_000);

  it("competência já fechada antes da primeira foto usa o saldo das faturas", async () => {
    const base = baseSimulada();
    const primeira = [...base.fotos.keys()].sort()[0];
    const [a, m] = primeira.split("-").map(Number);
    const antes = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
    const d = await entradaDoBanco(antes, "ALFA");
    expect(d.avisos.some((x) => /já fechada/.test(x.texto))).toBe(true);
  }, 60_000);

  it("todas as empresas: UCs novas ficam de fora (mesmo titular) e a entrada avisa", async () => {
    const comp = competenciaAnterior();
    const [alfa, beta, todas] = await Promise.all([entradaDoBanco(comp, "ALFA"), entradaDoBanco(comp, "BETA"), entradaDoBanco(comp, "*")]);
    const novas = (d: typeof alfa) => d.entrada!.ucs.filter((u) => !u.usinaId).length;
    expect(novas(alfa) + novas(beta)).toBeGreaterThan(0);
    expect(novas(todas)).toBe(0);
    expect(todas.avisos.some((x) => /Todas as empresas: .* UCs novas ficam de fora/.test(x.texto))).toBe(true);
    expect(alfa.avisos.some((x) => /Todas as empresas/.test(x.texto))).toBe(false);
  }, 60_000);
});
