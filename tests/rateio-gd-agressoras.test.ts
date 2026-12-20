import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { acoesDaUsina, curvaAgressoras, referenciasDeTarifa, tarifaDaUc } from "../public/rateio-gd/agressoras.js";
import { calcularRateio, gerarDemo, initSync } from "../public/rateio-gd/pkg/rateio_core.js";

type Item = { id: string; classe: string; perdaAtualRs: number; perdaNovoRs: number; recuperavelRs: number; acumulado: number; acoes: { regra: string }[]; tarifaEstimada: boolean };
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
    expect(c.total.recuperavelRs).toBeCloseTo(c.total.perdaAtualRs - c.total.perdaNovoRs, 6);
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
      { escopo: "2", pontos: [{ sobraAtualKwh: 400, sobraNovoKwh: 300, descobertoAtualKwh: 0, descobertoNovoKwh: 0 }, { sobraAtualKwh: 400, sobraNovoKwh: 300, descobertoAtualKwh: 0, descobertoNovoKwh: 0 }] },
    ],
  };

  it("perda = (sobra + descoberto) × tarifa média ponderada pelo compensável", () => {
    const c: Curva = curvaAgressoras(base);
    const u2 = c.itens.find((x) => x.id === "2")!;
    // tarifa U2 = (0,5×100 + 0,8×300) / 400 = 0,725; perda atual = 400 × 0,725 = 290; novo = 300 × 0,725 = 217,5
    expect(u2.perdaAtualRs).toBeCloseTo(290, 6);
    expect(u2.perdaNovoRs).toBeCloseTo(217.5, 6);
    expect(u2.recuperavelRs).toBeCloseTo(72.5, 6);
    const u1 = c.itens.find((x) => x.id === "1")!;
    expect(u1.perdaAtualRs).toBeCloseTo(100, 6);
    expect(c.itens.map((x) => x.id)).toEqual(["2", "1"]);
    expect(c.itens[0].classe).toBe("A");
  });

  it("ações pelas regras ALFA", () => {
    const c: Curva = curvaAgressoras(base);
    const regras = (id: string) => c.itens.find((x) => x.id === id)!.acoes.map((a) => a.regra);
    expect(regras("1")).toEqual(expect.arrayContaining(["performance"]));
    // U2: carga 60% < 90%, saldo 2000 > 12 × 100, sobra 300 > 5% de 1000, sem distribuidora
    expect(regras("2")).toEqual(["carga", "saldo", "sobra", "cadastro"]);
  });

  it("sem tarifa na usina usa a mediana geral e marca como estimada", () => {
    const sem = { ...base, linhas: [{ ...base.linhas[0], tarifaRsKwh: 0 }, ...base.linhas.slice(1)] };
    const u1 = (curvaAgressoras(sem) as Curva).itens.find((x) => x.id === "1")!;
    expect(u1.tarifaEstimada).toBe(true);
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
    projecoes: [{ escopo: "1", pontos: [{ sobraAtualKwh: 100, sobraNovoKwh: 0, descobertoAtualKwh: 0, descobertoNovoKwh: 0 }] }],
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
