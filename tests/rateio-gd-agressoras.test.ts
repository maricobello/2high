import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { acoesDaUsina, curvaAgressoras, referenciasDeTarifa, tarifaDaUc } from "../public/rateio-gd/agressoras.js";
import { calcularRateio, gerarDemo, initSync } from "../public/rateio-gd/pkg/rateio_core.js";

type Item = { id: string; classe: string; perdaAtualRs: number; perdaNovoRs: number; recuperavelRs: number; acumulado: number; acoes: { regra: string; texto: string }[]; tarifaEstimada: boolean };
type Curva = { itens: Item[]; total: { perdaAtualRs: number; perdaNovoRs: number; perdaAltRs: number | null; recuperavelRs: number }; concentracao: { usinasA: number; fracaoPerda: number }; metodoMelhor: string | null };

let demo: Record<string, unknown>;
const rodar = (metodo: string) => JSON.parse(calcularRateio(JSON.stringify({ ...demo, params: { ...(demo.params as object), metodo } })));

beforeAll(() => {
  initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
  demo = JSON.parse(gerarDemo(1));
});

describe("curva de usinas agressoras (motor real, base de demonstração)", () => {
  it("ordena pela perda, fecha 100% no acumulado e classifica A/B/C em ordem", () => {
    const c: Curva = curvaAgressoras(rodar("classico"));
    expect(c.itens.length).toBeGreaterThan(3);
    for (let i = 1; i < c.itens.length; i++) expect(c.itens[i - 1].perdaAtualRs).toBeGreaterThanOrEqual(c.itens[i].perdaAtualRs);
    expect(c.itens.at(-1)!.acumulado).toBeCloseTo(1, 6);
    const ordem = c.itens.map((x) => x.classe).join("");
    expect(ordem).toMatch(/^A+B*C*$/);
    expect(c.total.perdaAtualRs).toBeCloseTo(c.itens.reduce((a, x) => a + x.perdaAtualRs, 0), 6);
    const t = c.total as unknown as { recuperavelRs: number; semCreditoAtualRs: number; semCreditoNovoRs: number; perdaAtualRs: number };
    expect(t.recuperavelRs).toBeCloseTo(t.semCreditoAtualRs - t.semCreditoNovoRs, 6);
    expect(t.perdaAtualRs).toBeLessThanOrEqual(t.semCreditoAtualRs + 1e-6);
    // totais de caixa pela projeção da concessão (todas as UCs, dentro ou fora do rateio)
    expect((c.total as unknown as { concessoesComProjecao: number }).concessoesComProjecao).toBeGreaterThan(0);
    for (const it of c.itens) expect(it.recuperavelRs).toBeCloseTo(it.perdaAtualRs - it.perdaNovoRs, 6);
    expect(c.concentracao.fracaoPerda).toBeGreaterThan(0);
  });

  it("o novo rateio perde menos que o atual no total", () => {
    const c: Curva = curvaAgressoras(rodar("classico"));
    expect(c.total.perdaNovoRs).toBeLessThan(c.total.perdaAtualRs);
  });

  it("compara com o outro método e aponta o de menor perda", () => {
    const cl = rodar("classico");
    const ot = rodar("otimizado");
    const c: Curva = curvaAgressoras(cl, ot);
    expect(c.total.perdaAltRs).not.toBeNull();
    if (c.total.perdaAltRs! < c.total.perdaNovoRs * 0.995) expect(c.metodoMelhor).toBe("otimizado");
    const d: Curva = curvaAgressoras(ot, cl);
    expect(d.metodoMelhor === null || d.metodoMelhor === "classico").toBe(true);
  });
});

describe("conta conferível à mão", () => {
  const base = {
    params: { cargaMinima: 0.9, performanceMinima: 0.8, saldoMesesMax: 12 },
    usinas: [
      { id: "1", nome: "U1", distribuidora: "CEMIG", contratadaKwhMes: 1000, injetadaMediaKwh: 700, performance: 0.7, cargaAtual: 1.0, cargaNova: 0.9, compensavelNovoKwh: 900, injetadaProxy: false },
      { id: "2", nome: "U2", distribuidora: "", contratadaKwhMes: 1000, injetadaMediaKwh: 1000, performance: 1, cargaAtual: 0.5, cargaNova: 0.6, compensavelNovoKwh: 600, injetadaProxy: false },
    ],
    linhas: [
      { usinaId: "1", pctAtual: 100, pctNovo: 100, tarifaRsKwh: 1.0, compensavelKwhMes: 100, saldoKwh: 0 },
      { usinaId: "2", pctAtual: 50, pctNovo: 50, tarifaRsKwh: 0.5, compensavelKwhMes: 100, saldoKwh: 2000 },
      { usinaId: "2", pctAtual: 50, pctNovo: 50, tarifaRsKwh: 0.8, compensavelKwhMes: 300, saldoKwh: 0 },
    ],
    projecoes: [
      { escopo: "1", pontos: [{ sobraAtualKwh: 0, sobraNovoKwh: 0, descobertoAtualKwh: 100, descobertoNovoKwh: 50 }, { sobraAtualKwh: 0, sobraNovoKwh: 0, descobertoAtualKwh: 100, descobertoNovoKwh: 50 }] },
      { escopo: "2", pontos: [{ sobraAtualKwh: 400, sobraNovoKwh: 300, descobertoAtualKwh: 100, descobertoNovoKwh: 50 }, { sobraAtualKwh: 400, sobraNovoKwh: 300, descobertoAtualKwh: 100, descobertoNovoKwh: 50 }] },
    ],
  };

  it("perda evitável = mín(sobra, sem crédito) × tarifa; economia = sem crédito a menos × tarifa", () => {
    const c: Curva = curvaAgressoras(base);
    const u2 = c.itens.find((x) => x.id === "2")!;
    // tarifa U2 = (0,5×100 + 0,8×300) / 400 = 0,725
    // perda evitável atual = mín(400, 100) × 0,725 = 72,5; nova = mín(300, 50) × 0,725 = 36,25
    // economia = (100 − 50) × 0,725 = 36,25
    expect(u2.perdaAtualRs).toBeCloseTo(72.5, 6);
    expect(u2.perdaNovoRs).toBeCloseTo(36.25, 6);
    expect(u2.recuperavelRs).toBeCloseTo(36.25, 6);
    const u1 = c.itens.find((x) => x.id === "1")!;
    // U1 não tem sobra: os 100 kWh sem crédito são falta de geração (perda evitável 0, redução 0);
    // sem projeção da concessão, o total de caixa soma as usinas: economia 50 × 1,0 + 36,25
    expect(u1.perdaAtualRs).toBeCloseTo(0, 6);
    expect((u1 as unknown as { faltaGeracaoAtualKwh: number }).faltaGeracaoAtualKwh).toBeCloseTo(100, 6);
    expect(u1.recuperavelRs).toBeCloseTo(0, 6);
    expect(c.total.recuperavelRs).toBeCloseTo(86.25, 6);
    expect(c.itens.map((x) => x.id)).toEqual(["2", "1"]);
    expect(c.itens[0].classe).toBe("A");
    expect(c.itens[1].classe).toBe("C");
  });

  it("UC zerada continua consumindo: a economia de caixa vem da concessão, não da soma das usinas", () => {
    // na usina 1 o sem crédito cai de 100 para 0 só porque a UC saiu do rateio; na concessão CEMIG
    // ela segue consumindo 100 sem crédito nos dois cenários: economia de caixa 0
    const r = {
      ...base,
      usinas: [base.usinas[0]],
      linhas: [base.linhas[0]],
      projecoes: [
        { escopo: "CEMIG", pontos: [{ sobraAtualKwh: 0, sobraNovoKwh: 0, descobertoAtualKwh: 100, descobertoNovoKwh: 100 }] },
        { escopo: "1", pontos: [{ sobraAtualKwh: 0, sobraNovoKwh: 0, descobertoAtualKwh: 100, descobertoNovoKwh: 0 }] },
      ],
    };
    const t = curvaAgressoras(r).total as unknown as { recuperavelRs: number; semCreditoNovoRs: number; faltaGeracaoAtualKwh: number; concessoesComProjecao: number };
    expect(t.concessoesComProjecao).toBe(1);
    expect(t.recuperavelRs).toBeCloseTo(0, 6);
    expect(t.semCreditoNovoRs).toBeCloseTo(100, 6);
    expect(t.faltaGeracaoAtualKwh).toBeCloseTo(100, 6);
  });

  it("ações pelas regras do rateio", () => {
    const c: Curva = curvaAgressoras(base);
    const regras = (id: string) => c.itens.find((x) => x.id === id)!.acoes.map((a) => a.regra);
    expect(regras("1")).toEqual(expect.arrayContaining(["performance"]));
    // U2: carga 60% < 90%, saldo 2000 > 12 × 100, sobra 300 > 5% de 1000, 50 sem crédito > 5% de 600, sem distribuidora
    expect(regras("2")).toEqual(["carga", "saldo", "sobra", "descoberto", "cadastro"]);
    // os dados podem ter vindo de uma planilha: o texto não diz "na base" nem "da base"
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const textos = acoesDaUsina({ contratadaKwhMes: 100, performance: 1, cargaNova: 1, injetadaProxy: true } as any, { distribuidora: "", ucsTarifaCorrigida: 2, tarifabase: 9 } as any).map((a: any) => a.texto);
    expect(textos).toHaveLength(3);
    textos.forEach((t: string) => expect(t).not.toMatch(/ [nd]a base/));
  });

  it("consumo sem crédito: na fórmula clássica, o personalizado resolve; com um otimizador em uso, só liberando UCs", () => {
    const texto = (metodo: string) => (curvaAgressoras({ ...base, params: { ...base.params, metodo } }) as Curva).itens.find((x) => x.id === "2")!.acoes.find((a) => a.regra === "descoberto")!.texto;
    expect(texto("classico")).toBe("0,1 MWh/mês de consumo sem crédito: usar o método personalizado ou liberar UCs para outra usina da concessão.");
    expect(texto("personalizado")).toBe("0,1 MWh/mês de consumo sem crédito: liberar UCs para outra usina da concessão.");
    expect(texto("otimizado")).toBe(texto("personalizado"));
  });

  it("sem tarifa na usina usa a mediana geral e marca como estimada", () => {
    const sem = { ...base, linhas: [{ ...base.linhas[0], tarifaRsKwh: 0 }, ...base.linhas.slice(1)] };
    const u1 = (curvaAgressoras(sem) as Curva).itens.find((x) => x.id === "1")!;
    expect(u1.tarifaEstimada).toBe(true);
  });

  it("nenhuma UC com tarifa: vale a padrão do motor, não R$ 0", () => {
    const c = curvaAgressoras({ ...base, linhas: base.linhas.map((l) => ({ ...l, tarifaRsKwh: 0 })) });
    expect(c.itens.map((x: { tarifa: number; tarifaEstimada: boolean }) => [x.tarifa, x.tarifaEstimada])).toEqual([[0.85, true], [0.85, true]]);
    expect(c.tarifaReferencia).toBe(0.85);
    expect(c.total.semCreditoAtualRs).toBeGreaterThan(0);
    expect(readFileSync(path.join(process.cwd(), "engine/rateio-core/src/projecao.rs"), "utf8")).toContain("TARIFA_PADRAO: f64 = 0.85;");
  });

  it("acoesDaUsina não inventa ação para usina saudável", () => {
    const u = { contratadaKwhMes: 1000, performance: 0.95, cargaNova: 0.95, compensavelNovoKwh: 950, injetadaProxy: false };
    const it = { naoEntregueKwh: 0, saldoOciosoKwh: 0, injetadaKwh: 1000, sobraNovoKwh: 10, descobertoNovoKwh: 5, distribuidora: "CEMIG" };
    expect(acoesDaUsina(u, it)).toEqual([]);
  });
});

describe("tarifa implausível da base (só no nosso cálculo)", () => {
  // 6 UCs normais da ENEL CE (~0,48) + 2 com R$/kWh absurdo vindo da fatura (16,82 e 0,002)
  const normais = [0.45, 0.47, 0.48, 0.48, 0.5, 0.52].map((t, i) => ({ usinaId: "1", distribuidora: "ENEL CE", pctAtual: 10, pctNovo: 10, tarifaRsKwh: t, compensavelKwhMes: 100, saldoKwh: 0, i }));
  const r = {
    params: { cargaMinima: 0.9, performanceMinima: 0.8, saldoMesesMax: 12 },
    usinas: [{ id: "1", nome: "Monte Sereno", distribuidora: "ENEL CE", contratadaKwhMes: 1000, injetadaMediaKwh: 1000, performance: 1, cargaAtual: 1, cargaNova: 1, compensavelNovoKwh: 1000, injetadaProxy: false }],
    linhas: [
      ...normais,
      { usinaId: "1", distribuidora: "ENEL CE", pctAtual: 20, pctNovo: 20, tarifaRsKwh: 16.82, compensavelKwhMes: 4000, saldoKwh: 0 },
      { usinaId: "1", distribuidora: "ENEL CE", pctAtual: 20, pctNovo: 20, tarifaRsKwh: 0.002, compensavelKwhMes: 100, saldoKwh: 0 },
    ],
    projecoes: [{ escopo: "1", pontos: [{ sobraAtualKwh: 100, sobraNovoKwh: 0, descobertoAtualKwh: 150, descobertoNovoKwh: 0 }] }],
  };

  it("troca a tarifa fora da faixa pela mediana da distribuidora e avisa", () => {
    const c = curvaAgressoras(r);
    const u = c.itens[0];
    // mediana ENEL CE das plausíveis = 0,48; as duas absurdas passam a valer 0,48
    expect(u.ucsTarifaCorrigida).toBe(2);
    expect(u.kwhTarifaCorrigida).toBe(4100);
    const esperada = (0.45 + 0.47 + 0.48 + 0.48 + 0.5 + 0.52) * 100 / 4700 + (0.48 * 4100) / 4700;
    expect(u.tarifa).toBeCloseTo(esperada, 6);
    expect(u.tarifa).toBeLessThan(0.6);
    expect(u.tarifabase).toBeGreaterThan(14);
    expect(u.perdaAtualRs).toBeCloseTo(100 * esperada, 6);
    expect(c.total.ucsTarifaCorrigida).toBe(2);
    expect(u.acoes.map((a: { regra: string }) => a.regra)).toContain("dados");
    expect(u.acoes.find((a: { regra: string }) => a.regra === "dados").texto).toMatch(/2 UCs com tarifa implausível/);
  });

  it("não mexe em tarifa plausível nem em UC sem tarifa", () => {
    expect(tarifaDaUc(0.9, 0.48)).toEqual({ valor: 0.9, corrigida: false });
    expect(tarifaDaUc(1.6, 0.48)).toEqual({ valor: 0.48, corrigida: true });
    expect(tarifaDaUc(0.12, 0.48)).toEqual({ valor: 0.48, corrigida: true });
    expect(tarifaDaUc(3, 0.9)).toEqual({ valor: 0.9, corrigida: true });
    expect(tarifaDaUc(0, 0.48)).toEqual({ valor: 0, corrigida: false });
  });

  it("distribuidora com poucas UCs usa a mediana geral", () => {
    const refs = referenciasDeTarifa([...normais, { usinaId: "9", distribuidora: "LIGHT", tarifaRsKwh: 1.2 }]);
    expect(refs.de("enel ce")).toBeCloseTo(0.48, 6);
    expect(refs.de("LIGHT")).toBe(refs.geral);
  });
});

describe("grafias diferentes da mesma distribuidora", () => {
  it("'ENEL-SP' e 'Enel SP' viram uma concessão só, e a economia não muda com a grafia", () => {
    const e = JSON.parse(gerarDemo(7));
    const d0 = e.usinas[0].distribuidora;
    const iguais = e.usinas.filter((u: { distribuidora: string }) => u.distribuidora === d0);
    if (iguais.length < 2) return;
    const res1 = JSON.parse(calcularRateio(JSON.stringify(e)));
    const e2 = structuredClone(e);
    const outra = d0.toLowerCase().replace(/ /g, "-");
    e2.usinas[e2.usinas.findIndex((u: { distribuidora: string }) => u.distribuidora === d0 && u !== e2.usinas[0])].distribuidora = outra;
    const res2 = JSON.parse(calcularRateio(JSON.stringify(e2)));
    const c1 = curvaAgressoras(res1, null), c2 = curvaAgressoras(res2, null);
    expect(c2.total.concessoesComProjecao).toBe(c1.total.concessoesComProjecao);
    expect(c2.total.recuperavelRs).toBeCloseTo(c1.total.recuperavelRs, 0);
  });
});
