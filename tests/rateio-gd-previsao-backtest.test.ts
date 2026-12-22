/**
 * Backtest com frota SINTÉTICA (nenhum dado real de UC/usina): gera 24 meses de injeção por usina
 * com física simplificada por tipo e local, esconde os últimos 6 ou 12 meses e compara o método
 * clássico (estimada × performance / mesmo mês do ano anterior) com o modelo por tipo × local.
 *
 * Para não ser circular, a "verdade" de cada usina NÃO é a climatologia do modelo: a forma mensal
 * é perturbada por usina (±5% solar, ±12% hidro), a inclinação/rastreador muda a amplitude solar,
 * há defasagem de faturamento, ano seco/úmido persistente (AR(1)) nas CGHs, paradas, outliers e
 * pares zerado + acumulado.
 */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DIAS_MES, ENA_SUBSISTEMA, FC_EOLICO, GHI_REGIAO } from "@/modules/rateio-gd/clima";
import { backtestPrevisao, type MetricasBacktest } from "@/modules/rateio-gd/previsao-backtest";
import type { CadastroUsina } from "@/modules/rateio-gd/previsao-tipo";
import { regiaoDaUf, ufDaUsina, type Regiao } from "@/modules/rateio-gd/tipo-usina";
import type { LinhaEnergia } from "@/modules/rateio-gd/entrada";

function rng(semente: number) {
  let s = semente >>> 0;
  const u = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(u() || 1e-12)) * Math.cos(2 * Math.PI * u());
  const entre = (a: number, b: number) => a + (b - a) * u();
  return { u, normal, entre };
}

const MESES = Array.from({ length: 24 }, (_, i) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
const norm = (v: number[]) => {
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return v.map((x) => x / m);
};

interface Frota {
  linhas: LinhaEnergia[];
  cadastro: CadastroUsina[];
}

/** Aplica paradas, pares zerado + acumulado e estimada; devolve as linhas da usina. */
function finalizar(id: number, g: number[], est: (number | null)[], r: ReturnType<typeof rng>, pParada: number, inicio = 0): LinhaEnergia[] {
  const v = g.map((x) => (r.u() < pParada ? x * r.entre(0.3, 0.8) : x));
  for (let t = inicio; t < 22; t++) {
    if (r.u() < 0.03) {
      v[t + 1] += v[t];
      v[t] = 0;
      t++;
    }
  }
  return MESES.map((m, t) => ({
    id_usina: id,
    competencia: `${m}-01`,
    injetada_kwh: t < inicio ? 0 : Math.round(v[t]),
    estimada_kwh: est[t] == null ? null : Math.round(est[t]!),
  }));
}

function frotaSintetica(semente = 20261222): Frota {
  const r = rng(semente);
  const linhas: LinhaEnergia[] = [];
  const cadastro: CadastroUsina[] = [];
  let id = 100;
  const solares = ["CEMIG", "CPFL PAULISTA", "COELBA", "CELPE", "ENEL CE", "COPEL", "CELESC", "RGE", "EMT", "EMS", "EQUATORIAL PA", "EQUATORIAL GO", "LIGHT", "COSERN", "ELEKTRO"];
  for (let i = 0; i < 45; i++) {
    const dist = solares[i % solares.length];
    const reg = regiaoDaUf(ufDaUsina(dist)) as Regiao;
    const ghi = GHI_REGIAO[reg];
    const mg = ghi.reduce((a, b) => a + b, 0) / 12;
    const alfa = r.entre(0.4, 1.1); // inclinação fixa × rastreador
    const lag = r.entre(0, 0.5); // defasagem leitura/faturamento
    const base = norm(ghi.map((x, m) => (1 + alfa * (x / mg - 1)) * Math.exp(0.05 * r.normal()) * DIAS_MES[m]));
    const forma = base.map((x, m) => (1 - lag) * x + lag * base[(m + 11) % 12]);
    const nivel = r.entre(20000, 150000);
    const anoAnom = [Math.exp(0.03 * r.normal()), Math.exp(0.03 * r.normal())];
    const g = MESES.map((_, t) => nivel * forma[t % 12] * (1 - 0.006) ** (t / 12) * anoAnom[Math.floor(t / 12)] * Math.exp(0.06 * r.normal()));
    const tipoEst = r.u();
    const fatorContrato = r.entre(0.95, 1.15);
    const pvsyst = norm(ghi.map((x, m) => (1 + 0.8 * (x / mg - 1)) * DIAS_MES[m]));
    const est = MESES.map((_, t) => (tipoEst < 0.45 ? nivel * fatorContrato : tipoEst < 0.8 ? nivel * fatorContrato * pvsyst[t % 12] : null));
    const inicio = r.u() < 0.12 ? Math.floor(r.entre(1, 4)) : 0;
    linhas.push(...finalizar(id, g, est, r, 0.04, inicio));
    cadastro.push({ id_usina: id, nome: `ALFA SINT${i} ${dist} UFV USINA ${i}`, distribuidora: dist });
    id++;
  }
  const hidros: [string, keyof typeof ENA_SUBSISTEMA][] = [
    ["CEMIG", "SE_CO"], ["CEMIG", "SE_CO"], ["ELEKTRO", "SE_CO"], ["EDP ES", "SE_CO"], ["EQUATORIAL GO", "SE_CO"], ["CELESC", "S"],
    ["RGE", "S"], ["COPEL", "S"], ["CELPE", "NE_ORIENTAL"], ["COELBA", "NE"], ["EQUATORIAL PA", "N"], ["CEMIG", "SE_CO"], ["LIGHT", "SE_CO"], ["CELESC", "S"],
  ];
  hidros.forEach(([dist, sub], i) => {
    const ena = ENA_SUBSISTEMA[sub];
    const beta = r.entre(-0.4, 0.4); // fase da bacia (adianta/atrasa a cheia)
    const q = norm(ena.map((x, m) => {
      const viz = beta >= 0 ? ena[(m + 11) % 12] : ena[(m + 1) % 12];
      return ((1 - Math.abs(beta)) * x + Math.abs(beta) * viz) * Math.exp(0.12 * r.normal());
    }));
    const cap = r.entre(1.0, 1.6);
    const nivel = r.entre(50000, 400000);
    let z = 0.2 * r.normal();
    const g = MESES.map((_, t) => {
      z = 0.85 * z + 0.13 * r.normal();
      return nivel * Math.min(q[t % 12] * Math.exp(z), cap) * (DIAS_MES[t % 12] / 30.4) * Math.exp(0.05 * r.normal());
    });
    const flat = r.u() < 0.6;
    const est = MESES.map(() => (flat ? nivel * 0.9 : null));
    linhas.push(...finalizar(id, g, est, r, 0.04));
    cadastro.push({ id_usina: id, nome: `ALF0${i}_CGH - Rio ${i}`, distribuidora: dist });
    id++;
  });
  for (let i = 0; i < 6; i++) {
    const dist = ["COELBA", "COSERN", "ENEL CE", "RGE", "COSERN", "EPB"][i];
    const fc = FC_EOLICO[dist === "RGE" ? "S" : "NE"];
    const forma = norm(fc.map((x, m) => x * DIAS_MES[m] * Math.exp(0.08 * r.normal())));
    const nivel = r.entre(80000, 300000);
    const anoAnom = [Math.exp(0.06 * r.normal()), Math.exp(0.06 * r.normal())];
    const g = MESES.map((_, t) => nivel * forma[t % 12] * anoAnom[Math.floor(t / 12)] * Math.exp(0.1 * r.normal()));
    const est = MESES.map(() => (i % 2 ? nivel : null));
    linhas.push(...finalizar(id, g, est, r, 0.04));
    cadastro.push({ id_usina: id, nome: `ALFA VENTO ${dist} EOL PARQUE ${i}`, distribuidora: dist });
    id++;
  }
  for (let i = 0; i < 6; i++) {
    const dist = ["COPEL", "CPFL PAULISTA", "CEMIG", "CELESC", "EMS", "COELBA"][i];
    const nivel = r.entre(40000, 200000);
    const g = MESES.map((_, t) => (nivel * DIAS_MES[t % 12]) / 30.4 * Math.exp(0.07 * r.normal()));
    const est = MESES.map(() => (r.u() < 0.7 ? nivel : null));
    linhas.push(...finalizar(id, g, est, r, 0.08));
    cadastro.push({ id_usina: id, nome: `ALFA BIOGAS ${dist} UTE ATERRO ${i}`, distribuidora: dist });
    id++;
  }
  return { linhas, cadastro };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(7);
function tabela(titulo: string, r: { porTipo: Record<string, MetricasBacktest>; geral: MetricasBacktest }) {
  const linhas = [
    titulo,
    "tipo      usinas pontos  WAPE ant  WAPE novo  MAPE ant  MAPE novo  cob80 ant  cob80 novo",
    ...[...Object.entries(r.porTipo).sort(), ["GERAL", r.geral] as const].map(
      ([t, m]) =>
        `${String(t).padEnd(9)} ${String(m.usinas).padStart(6)} ${String(m.pontos).padStart(6)}  ${pct(m.wapeAntigo)}   ${pct(m.wapeNovo)}   ${pct(m.mapeAntigo)}   ${pct(m.mapeNovo)}    ${pct(m.coberturaAntiga)}     ${pct(m.coberturaNova)}`,
    ),
  ];
  return linhas.join("\n");
}

describe("backtest da previsão (frota sintética, 24 meses)", () => {
  const frota = frotaSintetica();
  const r12 = backtestPrevisao(frota.linhas, frota.cadastro, { meses: 12 });
  const r6 = backtestPrevisao(frota.linhas, frota.cadastro, { meses: 6 });
  // BACKTEST_LOG=/caminho/arquivo.txt grava as tabelas (antigo × novo) para conferência
  if (process.env.BACKTEST_LOG) {
    writeFileSync(
      process.env.BACKTEST_LOG,
      `${tabela("Backtest 12 meses (12 de histórico → 12 previstos)", r12)}\n\n${tabela("Backtest 6 meses (18 de histórico → 6 previstos)", r6)}\n`,
    );
  }

  it("avalia todos os tipos", () => {
    expect(Object.keys(r12.porTipo).sort()).toEqual(["eolica", "hidro", "solar", "termica"]);
    expect(r12.geral.usinas).toBeGreaterThanOrEqual(60);
  });

  it("modelo novo erra menos que o clássico no geral e em solar/hidro/eólica (12 e 6 meses)", () => {
    for (const r of [r12, r6]) {
      expect(r.geral.wapeNovo).toBeLessThan(r.geral.wapeAntigo);
      for (const t of ["solar", "hidro", "eolica"]) expect(r.porTipo[t].wapeNovo).toBeLessThan(r.porTipo[t].wapeAntigo);
      // térmica (sem sazonalidade): não pode piorar de forma relevante
      expect(r.porTipo.termica.wapeNovo).toBeLessThan(r.porTipo.termica.wapeAntigo * 1.1);
    }
  });

  // o fator da faixa é calibrado nos dados reais (≈ 80% lá); a frota sintética é mais comportada,
  // então aqui a faixa só precisa cobrir pelo menos o alvo e não ser inútil de tão larga
  it("faixa p10–p90: cobre pelo menos ~80% na frota sintética", () => {
    for (const r of [r12, r6]) {
      expect(r.geral.coberturaNova).toBeGreaterThan(0.75);
      expect(r.geral.coberturaNova).toBeLessThan(0.995);
    }
  });

  it("ganho não depende da semente da frota (outras 5 frotas)", () => {
    for (const semente of [1, 7, 42, 2024, 99999]) {
      const f = frotaSintetica(semente);
      const r = backtestPrevisao(f.linhas, f.cadastro, { meses: 12 });
      expect(r.geral.wapeNovo).toBeLessThan(r.geral.wapeAntigo);
      expect(r.porTipo.solar.wapeNovo).toBeLessThan(r.porTipo.solar.wapeAntigo);
      expect(r.porTipo.hidro.wapeNovo).toBeLessThan(r.porTipo.hidro.wapeAntigo);
      expect(r.geral.coberturaNova).toBeGreaterThan(0.75);
      expect(r.geral.coberturaNova).toBeLessThan(0.995);
    }
  });

  it("determinístico (mesma semente → mesmo resultado)", () => {
    const de_novo = backtestPrevisao(frotaSintetica().linhas, frota.cadastro, { meses: 12 });
    expect(de_novo.geral).toEqual(r12.geral);
  });
});
