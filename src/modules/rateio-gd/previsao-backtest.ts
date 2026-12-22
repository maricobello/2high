/**
 * Backtest da previsão de injeção: para cada usina com histórico suficiente, esconde os últimos
 * `meses` meses, prevê com o que havia antes (a estimada futura do contrato continua visível, como
 * na operação) e compara método clássico (previsao.ts) × modelo por tipo × local (previsao-tipo.ts).
 * Métricas por tipo: WAPE = Σ|erro| / Σreal; MAPE = média de |erro|/real; cobertura = fração dos
 * meses reais dentro de p10–p90 (alvo ≈ 80%). Função pura, sem banco.
 */
import type { LinhaEnergia } from "./entrada";
import { chaveMes, preverInjecao, somarMeses, type PrevisaoUsina } from "./previsao";
import { preverInjecaoPorTipo, type CadastroUsina } from "./previsao-tipo";
import { tipoDaUsina } from "./tipo-usina";

export interface MetricasBacktest {
  usinas: number;
  pontos: number;
  wapeAntigo: number;
  wapeNovo: number;
  mapeAntigo: number;
  mapeNovo: number;
  coberturaAntiga: number;
  coberturaNova: number;
}

export interface ResultadoBacktest {
  porTipo: Record<string, MetricasBacktest>;
  geral: MetricasBacktest;
  /** Usinas avaliadas, com a origem da previsão e o erro de cada método. */
  usinas: { idUsina: number; tipo: string; origem: string; wapeAntigo: number; wapeNovo: number }[];
}

interface Ponto {
  real: number;
  antigo: number;
  novo: number;
  dentroAntigo: boolean;
  dentroNovo: boolean;
}

function metricas(pontos: Ponto[], usinas: number): MetricasBacktest {
  const soma = (f: (p: Ponto) => number) => pontos.reduce((a, p) => a + f(p), 0);
  const real = soma((p) => p.real) || 1;
  const n = pontos.length || 1;
  return {
    usinas,
    pontos: pontos.length,
    wapeAntigo: soma((p) => Math.abs(p.antigo - p.real)) / real,
    wapeNovo: soma((p) => Math.abs(p.novo - p.real)) / real,
    mapeAntigo: soma((p) => Math.abs(p.antigo - p.real) / p.real) / n,
    mapeNovo: soma((p) => Math.abs(p.novo - p.real) / p.real) / n,
    coberturaAntiga: soma((p) => (p.dentroAntigo ? 1 : 0)) / n,
    coberturaNova: soma((p) => (p.dentroNovo ? 1 : 0)) / n,
  };
}

/**
 * @param fim último mês com dados reais (padrão: o último mês com injetada > 0 de cada usina)
 * @param meses meses escondidos e previstos (6–12)
 * @param minimoHistorico meses (calendário) de histórico antes da origem exigidos para avaliar a usina
 */
export function backtestPrevisao(
  linhas: LinhaEnergia[],
  cadastro: CadastroUsina[],
  opcoes: { fim?: string; meses?: number; minimoHistorico?: number } = {},
): ResultadoBacktest {
  const meses = opcoes.meses ?? 12;
  const minimo = opcoes.minimoHistorico ?? 12;
  const nomes = new Map(cadastro.map((c) => [Number(c.id_usina), c]));
  const porUsina = new Map<number, LinhaEnergia[]>();
  for (const l of linhas) porUsina.set(l.id_usina, [...(porUsina.get(l.id_usina) ?? []), l]);

  const pontosPorTipo = new Map<string, Ponto[]>();
  const usinasPorTipo = new Map<string, number>();
  const usinas: ResultadoBacktest["usinas"] = [];
  for (const [id, ls] of [...porUsina.entries()].sort((a, b) => a[0] - b[0])) {
    const reais = new Map<string, number | null>();
    for (const l of ls) reais.set(chaveMes(l.competencia), l.injetada_kwh);
    const comGeracao = [...reais.entries()].filter(([, v]) => v != null && v > 0).map(([m]) => m).sort();
    if (!comGeracao.length) continue;
    const fim = opcoes.fim ? chaveMes(opcoes.fim) : comGeracao[comGeracao.length - 1];
    const origem = somarMeses(fim, -meses);
    if (comGeracao[0] > somarMeses(origem, -(minimo - 1))) continue;
    const historico = ls.map((l) => (chaveMes(l.competencia) > origem ? { ...l, injetada_kwh: null } : l));
    const cad = nomes.get(id);
    const antigo = preverInjecao(historico, origem, meses).get(id);
    const novo = preverInjecaoPorTipo(historico, origem, meses, cad ? [cad] : []).get(id);
    if (!antigo || !novo) continue;
    const tipo = novo.tipo ?? tipoDaUsina(cad?.nome, cad?.fonte).tipo;
    const pts: Ponto[] = [];
    const doMes = (p: PrevisaoUsina, m: string) => p.meses.find((x) => x.competencia === m)!;
    for (let k = 1; k <= meses; k++) {
      const m = somarMeses(origem, k);
      const real = reais.get(m);
      const anterior = reais.get(somarMeses(m, -1));
      // mês zerado/sem fatura e o mês seguinte (possível acumulado) não entram na conta
      if (real == null || real <= 0 || anterior === 0) continue;
      const a = doMes(antigo, m);
      const b = doMes(novo, m);
      pts.push({
        real,
        antigo: a.previstaKwh,
        novo: b.previstaKwh,
        dentroAntigo: real >= a.p10Kwh && real <= a.p90Kwh,
        dentroNovo: real >= b.p10Kwh && real <= b.p90Kwh,
      });
    }
    if (!pts.length) continue;
    pontosPorTipo.set(tipo, [...(pontosPorTipo.get(tipo) ?? []), ...pts]);
    usinasPorTipo.set(tipo, (usinasPorTipo.get(tipo) ?? 0) + 1);
    const m = metricas(pts, 1);
    usinas.push({ idUsina: id, tipo, origem, wapeAntigo: m.wapeAntigo, wapeNovo: m.wapeNovo });
  }
  const porTipo: Record<string, MetricasBacktest> = {};
  for (const [t, pts] of pontosPorTipo) porTipo[t] = metricas(pts, usinasPorTipo.get(t)!);
  const todos = [...pontosPorTipo.values()].flat();
  return { porTipo, geral: metricas(todos, usinas.length), usinas };
}
