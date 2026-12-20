import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { calcularRateio, gerarDemo, initSync } from "../public/rateio-gd/pkg/rateio_core.js";
import { detalheUsina, resumoAgressoras, resumoKpis, resumoRateio } from "@/modules/rateio-gd/resumo-mcp";

vi.mock("server-only", () => ({}));

let demo: Record<string, unknown>;
const rodar = (metodo: string) => JSON.parse(calcularRateio(JSON.stringify({ ...demo, params: { ...(demo.params as object), metodo } })));

beforeAll(() => {
  initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
  demo = JSON.parse(gerarDemo(1));
});

describe("resumos do MCP (motor real, base de demonstração)", () => {
  it("indicadores em % com 1 casa e kWh arredondado", () => {
    expect(resumoKpis({ cargaNova: 0.91234, saldoNovoKwh: 1234.567, usinasAbaixoCarga: 5, eficienciaAtual: 0.871 })).toEqual({ cargaNova: 91.2, saldoNovoKwh: 1234.6, usinasAbaixoCarga: 5, eficienciaAtual: 87.1 });
  });

  it("rateio da competência: usinas, validação, concessões e o outro método", () => {
    const r = rodar("classico");
    const o = resumoRateio(r, rodar("otimizado"), { maxUsinas: 3 });
    expect(o.metodo).toBe("classico");
    expect(o.outro_metodo?.metodo).toBe("otimizado");
    expect(o.total_usinas).toBe(r.usinas.length);
    expect(o.usinas).toHaveLength(3);
    expect(o.usinas_omitidas).toBe(r.usinas.length - 3);
    expect(o.usinas[0].carga_nova_pct).toBeGreaterThan(1); // em %, não fração
    const sev = (s: string) => r.validacoes.filter((v: { severidade: string }) => v.severidade === s).length;
    expect(o.validacao.erros).toBe(sev("erro"));
    expect(o.validacao.alertas).toBe(sev("alerta"));
    expect(o.validacao.ok).toBe(sev("ok"));
    expect(o.concessoes.length).toBeGreaterThan(0);
    expect(JSON.stringify(o).length).toBeLessThan(60_000);
  });

  it("agressoras: totais batem com a soma, ordem pela perda e ações em texto", () => {
    const o = resumoAgressoras(rodar("classico"), rodar("otimizado"), 5);
    expect(o.usinas).toHaveLength(Math.min(5, o.total_usinas));
    for (let i = 1; i < o.usinas.length; i++) expect((o.usinas[i - 1] as { perda_evitavel_hoje_rs_mes: number }).perda_evitavel_hoje_rs_mes).toBeGreaterThanOrEqual(o.usinas[i].perda_evitavel_hoje_rs_mes);
    // economia = consumo sem crédito a menos (caixa pago à distribuidora)
    expect(Math.abs(o.total.economia_novo_rateio_rs_mes - (o.total.consumo_sem_credito_hoje_rs_mes - o.total.consumo_sem_credito_novo_rs_mes))).toBeLessThanOrEqual(1);
    // a perda evitável nunca passa do consumo pago sem crédito
    expect(o.total.perda_evitavel_hoje_rs_mes).toBeLessThanOrEqual(o.total.consumo_sem_credito_hoje_rs_mes + 1);
    expect(o.usinas.every((u: { classe: string; acoes: unknown }) => ["A", "B", "C"].includes(u.classe) && Array.isArray(u.acoes))).toBe(true);
    expect(o.metodologia).toMatch(/80%/);
  });

  it("detalhe da usina: UCs com ação e contagem que fecha; usina inexistente = null", () => {
    const r = rodar("classico");
    const id = String(r.usinas[0].id);
    const d = detalheUsina(r, null, id, 5)!;
    expect(d.usina.id).toBe(r.usinas[0].id);
    const linhas = r.linhas.filter((l: { usinaId: string }) => String(l.usinaId) === id);
    expect(d.total_ucs).toBe(linhas.length);
    expect(d.acoes.incluir + d.acoes.manter + d.acoes.zerar).toBe(linhas.length);
    expect(d.ucs.length).toBeLessThanOrEqual(5);
    expect(d.agressora?.classe).toMatch(/^[ABC]$/);
    expect(detalheUsina(r, null, "nao-existe")).toBeNull();
  });
});

describe("chave do MCP", () => {
  it("sai do AUTH_SECRET, confere no cabeçalho ou no caminho e recusa o resto", async () => {
    vi.resetModules();
    vi.doMock("@/lib/env", () => ({ env: { authSecret: "segredo-de-teste-1234567890" } }));
    delete process.env.MCP_TOKEN;
    const { chaveMcp, chaveConfere } = await import("@/modules/rateio-gd/mcp-chave");
    const k = chaveMcp()!;
    expect(k).toHaveLength(40);
    const req = (h?: string) => new Request("https://x/api/mcp", { headers: h ? { authorization: h } : {} });
    expect(chaveConfere(req(`Bearer ${k}`))).toBe(true);
    expect(chaveConfere(req(), k)).toBe(true);
    expect(chaveConfere(req("Bearer errada"))).toBe(false);
    expect(chaveConfere(req(), k.slice(0, -1))).toBe(false);
    expect(chaveConfere(req())).toBe(false);
    process.env.MCP_TOKEN = "outra-chave-fixa-com-mais-de-24";
    expect(chaveMcp()).toBe("outra-chave-fixa-com-mais-de-24");
    expect(chaveConfere(req(`Bearer ${k}`))).toBe(false);
    delete process.env.MCP_TOKEN;
  });

  it("sem AUTH_SECRET não há chave e nada passa", async () => {
    vi.resetModules();
    vi.doMock("@/lib/env", () => ({ env: { authSecret: "" } }));
    const { chaveMcp, chaveConfere } = await import("@/modules/rateio-gd/mcp-chave");
    expect(chaveMcp()).toBeNull();
    expect(chaveConfere(new Request("https://x", { headers: { authorization: "Bearer " } }), "")).toBe(false);
  });
});
