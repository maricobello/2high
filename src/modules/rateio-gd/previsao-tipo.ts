/**
 * Previsão da injeção mensal por usina usando o TIPO de geração e o LOCAL (UF/região), para os
 * próximos meses (padrão 12). Função pura, sem banco; mesma saída de preverInjecao (previsao.ts)
 * com campos a mais (tipo, uf, regiao, pesoHistorico, fonteClimatologia).
 *
 * Modelo, por usina (todas as razões em escala log):
 *  1. Tipo pelo nome/fonte (tipo-usina.ts) e UF pela distribuidora → perfil a priori
 *     (clima.ts, CLIMATOLOGIA DE REFERÊNCIA, não dado medido). Se a estimada da base tem forma
 *     sazonal (contrato feito com simulação do local), o a priori é a média geométrica dela com a
 *     climatologia; estimada plana (mesmo kWh todo mês) não informa forma e só entra no nível.
 *  2. Limpeza igual à do método clássico (início sem operação, zerado + acumulado, zeros isolados).
 *  3. Perfil próprio (≥ 12 meses válidos): dessazonaliza pelo a priori, tira o nível local
 *     (média de uma janela de 12 meses) e mede o desvio de cada mês do ano; outliers por MAD.
 *     Encolhimento bayesiano: peso do mês m = n_m·τ² / (n_m·τ² + σ²), com τ = incerteza da
 *     climatologia do tipo e σ = ruído mês a mês da usina; mais anos de histórico → mais peso.
 *  4. Nível = mediana dos últimos 12 meses dessazonalizados; solar com degradação de 0,5%/ano.
 *     Anomalia recente (últimos 3 meses contra o esperado) persiste com decaimento por tipo:
 *     forte em hidro (ano seco/úmido: a vazão da bacia tem memória), fraco em solar; numa queda
 *     sustentada (3 últimos < 85%, possível defeito) a persistência sobe para ao menos 0,6.
 *  5. Faixa p10–p90 lognormal: ruído da usina + incerteza do nível + incerteza do perfil não
 *     coberta pelo histórico + deriva com o horizonte, × fator calibrado no backtest.
 */
import type { LinhaEnergia } from "./entrada";
import { perfilClimatologico } from "./clima";
import {
  FATOR_MAX,
  FATOR_MIN,
  chaveMes,
  estimadaPara,
  houveQueda,
  indicesOutliers,
  limparSerie,
  mediana,
  mesDoAno,
  montarSeries,
  rotulo,
  somarMeses,
  type MesPrevisto,
  type MetodoPrevisao,
  type PontoSerie,
  type PrevisaoUsina,
} from "./previsao";
import { regiaoDaUf, tipoDaUsina, ufDaUsina, type Regiao, type TipoUsina } from "./tipo-usina";

export interface CadastroUsina {
  id_usina: number;
  nome?: string | null;
  distribuidora?: string | null;
  /** Fonte de geração, se o cadastro trouxer (tem prioridade sobre a sigla do nome). */
  fonte?: string | null;
  /** UF, se conhecida (tem prioridade sobre a distribuidora). */
  uf?: string | null;
  /** Apelido da usina na base ("ALF092_UFV - Morro Verde 3"): sigla do tipo quando o nome não tem. */
  apelido?: string | null;
}

/** z de 80% bicaudal (quantis 10% e 90% da normal). */
const Z80 = 1.2816;
/**
 * Multiplicador da largura da faixa, calibrado no backtest com os dados REAIS da base (22/12/2026:
 * 68 usinas, nov/2025–nov/2026, esconde os últimos 3 e 6 meses): cobertura p10–p90 de 82% e 80%.
 * Na frota sintética (mais comportada) o mesmo fator dá faixa mais larga que 80%.
 */
export const CALIBRACAO_FAIXA = 2.0;
export const DEGRADACAO_SOLAR_ANO = 0.005;
/** Persistência mensal da anomalia recente (fração que sobra a cada mês). */
const PERSISTENCIA: Record<TipoUsina, number> = { solar: 0.3, hidro: 0.75, eolica: 0.4, termica: 0.5, desconhecido: 0.3 };
/** Ruído mensal típico (log) quando o histórico é curto para medir o da usina. */
const RUIDO_PADRAO: Record<TipoUsina, number> = { solar: 0.07, hidro: 0.25, eolica: 0.12, termica: 0.08, desconhecido: 0.1 };
/** Pseudo-meses do ruído padrão na mistura com o ruído medido. */
const PESO_RUIDO_PADRAO = 6;
const JANELA_NIVEL = 12;
const MAX_HISTORICO = 36;
/** Deriva do nível por mês à frente (log): calibrada no backtest real para a faixa p10–p90 cobrir ≈ 80% em 3, 6 e 12 meses (83/82/80%; com 0,015 caía a 76% em 12). */
const DERIVA_MES = 0.03;

// ---------- utilidades ----------

const arred = (x: number) => Math.round(x);
const media = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const mesesEntre = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
function normalizar(v: number[]): number[] {
  const m = media(v);
  return v.map((x) => x / m);
}
/** Desvio-padrão robusto (MAD normalizado). */
function dpRobusto(v: number[]): number {
  if (v.length < 2) return NaN;
  const med = mediana(v);
  return mediana(v.map((x) => Math.abs(x - med))) * 1.4826;
}
/** Outliers (MAD) de valores em log, avaliados como razões centradas em 1; queda sustentada não é outlier. */
function foraSemQueda(logs: number[]): Set<number> {
  const med = mediana(logs);
  const razoes = logs.map((l) => Math.exp(l - med));
  const fora = indicesOutliers(razoes);
  if (houveQueda(razoes)) for (let i = logs.length - 3; i < logs.length; i++) fora.delete(i);
  return fora;
}

/** Meses mínimos seguidos no patamar novo, por tipo (hidro exige mais: seca/cheia não é patamar). */
const MIN_PATAMAR: Record<TipoUsina, number> = { solar: 3, hidro: 6, eolica: 4, termica: 3, desconhecido: 3 };
/**
 * Mudança de patamar recente (ampliação, perda de inversor, troca de medidor…): os últimos k meses,
 * todos do mesmo lado e além do limite em relação à mediana dos anteriores, com dispersão interna
 * pequena. Devolve o maior k e o salto (log), ou null. Os logs já vêm sem a sazonalidade.
 */
function patamarRecente(logs: number[], tipo: TipoUsina): { k: number; salto: number } | null {
  const lim = Math.max(Math.log(1.15), 2 * RUIDO_PADRAO[tipo]);
  const n = logs.length;
  for (let k = Math.min(JANELA_NIVEL, n - 6); k >= MIN_PATAMAR[tipo]; k--) {
    const anteriores = logs.slice(0, n - k);
    const ant = mediana(anteriores);
    const ruido = dpRobusto(anteriores);
    const limUsina = Math.max(lim, Number.isFinite(ruido) ? 2.5 * ruido : 0);
    const d = logs.slice(n - k).map((v) => v - ant);
    const mesmoLado = d.every((x) => x > limUsina) || d.every((x) => x < -limUsina);
    if (!mesmoLado) continue;
    const salto = mediana(d);
    const disp = dpRobusto(d);
    if (Number.isFinite(disp) && disp > Math.abs(salto) / 2) continue;
    return { k, salto };
  }
  return null;
}

/** Estimada por mês do ano (a mais recente de cada mês, incluindo a futura) — null se faltar. */
function estimadaPorMesDoAno(historico: PontoSerie[], futura: Map<string, number>): (number | null)[] {
  const est: (number | null)[] = Array(12).fill(null);
  for (const p of historico) if (p.estimadaKwh != null && p.estimadaKwh > 0) est[mesDoAno(p.competencia)] = p.estimadaKwh;
  for (const [m, v] of [...futura.entries()].sort()) est[mesDoAno(m)] = v;
  return est;
}

/** Forma sazonal da estimada (média 1) se ela variar de verdade entre os meses; senão null. */
function formaDaEstimada(est: (number | null)[], clima: number[]): number[] | null {
  const conhecidas = est.filter((v): v is number => v != null);
  if (conhecidas.length < 10) return null;
  const m = media(conhecidas);
  const cv = Math.sqrt(media(conhecidas.map((v) => (v / m - 1) ** 2)));
  if (cv < 0.04) return null;
  const nivel = media(est.map((v, i) => (v != null ? v / clima[i] : null)).filter((v): v is number => v != null));
  return normalizar(est.map((v, i) => v ?? nivel * clima[i]));
}

// ---------- modelo ----------

interface Contexto {
  tipo: TipoUsina;
  uf: string | null;
  regiao: string | null;
  perfilClima: number[];
  incerteza: number;
  fonte: string;
}

/** Correlação de Pearson (vetores do mesmo tamanho). */
function correlacao(a: number[], b: number[]): number {
  const ma = a.reduce((x, y) => x + y, 0) / a.length, mb = b.reduce((x, y) => x + y, 0) / b.length;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

/** Correlação mínima do perfil observado com a climatologia para aceitar o tipo inferido. */
export const CORRELACAO_TIPO_MINIMA = 0.6;

/**
 * Tipo pela forma da geração, para a usina sem sigla no nome: com ≥ 10 meses do ano observados, o
 * tipo cuja climatologia da região mais se parece com o perfil mensal da usina (correlação ≥ 0,6).
 */
export function inferirTipoPeloPerfil(serie: PontoSerie[], regiao: Regiao | null, uf: string | null): { tipo: TipoUsina; correlacao: number } | null {
  const porMes: number[][] = Array.from({ length: 12 }, () => []);
  for (const p of serie) if (p.injetadaKwh != null && p.injetadaKwh > 0 && !p.acumulada) porMes[Number(p.competencia.slice(5, 7)) - 1].push(p.injetadaKwh);
  const idx = porMes.map((v, i) => (v.length ? i : -1)).filter((i) => i >= 0);
  if (idx.length < 10) return null;
  const obs = idx.map((i) => Math.log(porMes[i].reduce((a, b) => a + b, 0) / porMes[i].length));
  let melhor: { tipo: TipoUsina; correlacao: number } | null = null;
  for (const tipo of ["solar", "hidro", "eolica"] as TipoUsina[]) {
    const ref = perfilClimatologico(tipo, regiao, uf).perfil;
    const r = correlacao(obs, idx.map((i) => Math.log(ref[i])));
    if (!melhor || r > melhor.correlacao) melhor = { tipo, correlacao: r };
  }
  return melhor && melhor.correlacao >= CORRELACAO_TIPO_MINIMA ? melhor : null;
}

function contextoDa(cad: CadastroUsina | undefined, serie: PontoSerie[] = []): Contexto {
  let { tipo } = tipoDaUsina(cad?.nome, cad?.fonte);
  const uf = cad?.uf?.trim().toUpperCase() || ufDaUsina(cad?.distribuidora, cad?.nome);
  const regiao = regiaoDaUf(uf);
  let nota = "";
  if (tipo === "desconhecido" && cad?.apelido) {
    tipo = tipoDaUsina(cad.apelido, null).tipo;
    if (tipo !== "desconhecido") nota = "; tipo pela sigla do apelido na base";
  }
  if (tipo === "desconhecido") {
    const inf = inferirTipoPeloPerfil(serie, regiao, uf);
    if (inf) { tipo = inf.tipo; nota = `; tipo inferido pelo perfil mensal de geração (correlação ${inf.correlacao.toFixed(2)})`; }
  }
  const c = perfilClimatologico(tipo, regiao, uf);
  return { tipo, uf, regiao, perfilClima: c.perfil, incerteza: c.incerteza, fonte: c.fonte + nota };
}

function faixa(prev: number, sigma: number): { p10: number; p90: number } {
  return { p10: prev * Math.exp(-Z80 * sigma), p90: prev * Math.exp(Z80 * sigma) };
}

function preverUsinaTipo(
  idUsina: number,
  serieBruta: PontoSerie[],
  futura: Map<string, number>,
  base: string,
  horizonte: number,
  ctx: Contexto,
): PrevisaoUsina {
  const mesesAlvo = Array.from({ length: horizonte }, (_, k) => somarMeses(base, k + 1));
  const { limpa, alertas } = limparSerie(serieBruta);
  if (ctx.tipo === "desconhecido") alertas.push("tipo de geração não identificado no nome; usado perfil solar");
  if (!ctx.regiao) alertas.push("UF não identificada pela distribuidora; usada climatologia do Sudeste");

  const historicoEst = limpa.length ? limpa : serieBruta;
  const estimadasAlvo = mesesAlvo.map((m) => estimadaPara(m, historicoEst, futura));
  const est12 = estimadaPorMesDoAno(historicoEst, futura);
  const formaEst = formaDaEstimada(est12, ctx.perfilClima);
  const S0 = formaEst ? normalizar(ctx.perfilClima.map((c, i) => Math.sqrt(c * formaEst[i]))) : ctx.perfilClima;
  const tau = ctx.incerteza;
  const comum = { idUsina, tipo: ctx.tipo, uf: ctx.uf, regiao: ctx.regiao, fonteClimatologia: ctx.fonte };

  const validos = limpa.filter((p) => p.injetadaKwh != null && p.injetadaKwh > 0).slice(-MAX_HISTORICO);
  const n = validos.length;

  // ---- sem histórico: contrato com a forma sazonal do tipo × local ----
  if (n === 0) {
    const conhecidas = est12.map((v, i) => (v != null ? [v, S0[i]] : null)).filter((x): x is number[] => x != null);
    // estimada sem forma sazonal = contrato mensal plano: a média dela é o total anual / 12
    const nivel = !conhecidas.length ? 0 : formaEst ? media(conhecidas.map((x) => x[0])) / media(conhecidas.map((x) => x[1])) : media(conhecidas.map((x) => x[0]));
    alertas.push(
      conhecidas.length
        ? "sem histórico de geração; previsão = contrato com perfil sazonal climatológico"
        : "sem histórico de geração e sem estimada; previsão zerada",
    );
    return {
      ...comum,
      metodo: "sem_dados",
      fatorPerformance: null,
      mesesUsados: 0,
      pesoHistorico: 0,
      meses: mesesAlvo.map((competencia, k) => {
        const est = estimadasAlvo[k];
        const prev = formaEst && est != null ? est : nivel * S0[mesDoAno(competencia)];
        return { competencia, previstaKwh: arred(prev), p10Kwh: arred(prev * 0.5), p90Kwh: arred(prev * 1.1), estimadaKwh: est };
      }),
      alertas,
    };
  }
  if (n < 6) alertas.push(`histórico curto (${n} ${n === 1 ? "mês" : "meses"})`);

  const idx = validos.map((p) => mesesEntre(validos[0].competencia, p.competencia));
  const mes = validos.map((p) => mesDoAno(p.competencia));
  const inj = validos.map((p) => p.injetadaKwh!);
  const sigmaPadrao = RUIDO_PADRAO[ctx.tipo];

  // ---- 3. perfil próprio com encolhimento para a climatologia ----
  const pesos = Array(12).fill(0) as number[];
  let S = S0;
  let sigmaRuido: number;
  const logBruto0 = inj.map((v, i) => Math.log(v / S0[mes[i]]));
  // patamar novo: para estimar a forma sazonal, os meses do patamar voltam ao nível antigo
  const patamar = patamarRecente(logBruto0, ctx.tipo);
  const noPatamar = (i: number) => patamar != null && i >= n - patamar.k;
  const logD0 = logBruto0.map((v, i) => (noPatamar(i) ? v - patamar!.salto : v));
  const fora0 = foraSemQueda(logD0);
  const ok0 = logD0.map((_, i) => !fora0.has(i));
  if (n >= 12 && idx[n - 1] - idx[0] >= 11) {
    // nível local: média de uma janela de 12 meses que contém o mês (sempre um ano completo)
    const desvios: number[][] = Array.from({ length: 12 }, () => []);
    for (let i = 0; i < n; i++) {
      if (!ok0[i]) continue;
      const ini = Math.min(Math.max(idx[i] - 6, idx[0]), idx[n - 1] - 11);
      const janela = logD0.filter((_, j) => ok0[j] && idx[j] >= ini && idx[j] <= ini + 11);
      desvios[mes[i]].push(logD0[i] - media(janela));
    }
    const c = desvios.map((d) => (d.length ? media(d) : 0));
    let ss = 0;
    let gl = 0;
    for (const d of desvios) {
      if (d.length < 2) continue;
      const m = media(d);
      ss += d.reduce((a, x) => a + (x - m) ** 2, 0);
      gl += d.length - 1;
    }
    sigmaRuido = Math.sqrt((ss + PESO_RUIDO_PADRAO * sigmaPadrao ** 2) / (gl + PESO_RUIDO_PADRAO));
    for (let m = 0; m < 12; m++) {
      const nm = desvios[m].length;
      pesos[m] = (nm * tau ** 2) / (nm * tau ** 2 + sigmaRuido ** 2);
    }
    S = normalizar(S0.map((s, m) => s * Math.exp(pesos[m] * c[m])));
  } else {
    const obs = logD0.filter((_, i) => ok0[i]);
    const dp = dpRobusto(obs);
    const k = Number.isFinite(dp) ? obs.length : 0;
    sigmaRuido = Math.sqrt(((Number.isFinite(dp) ? dp : 0) ** 2 * k + PESO_RUIDO_PADRAO * sigmaPadrao ** 2) / (k + PESO_RUIDO_PADRAO));
  }
  const pesoHistorico = Math.round(media(pesos) * 1000) / 1000;

  // ---- 4. nível, tendência/degradação e anomalia recente ----
  const logD = inj.map((v, i) => Math.log(v / S[mes[i]]));
  const fora = foraSemQueda(logD.map((v, i) => (noPatamar(i) ? v - patamar!.salto : v)));
  for (const i of fora) alertas.push(`outlier ignorado em ${rotulo(validos[i].competencia)}`);
  const usados = logD.map((v, i) => ({ v, i })).filter(({ i }) => !fora.has(i));
  const queda = !patamar && houveQueda(logD.map(Math.exp));
  // com patamar novo, o nível sai só dos meses do patamar (sem voltar ao antigo)
  const recentes = patamar ? usados.filter(({ i }) => noPatamar(i)) : usados.slice(-JANELA_NIVEL);
  if (patamar) {
    const pct = Math.round((Math.exp(patamar.salto) - 1) * 100);
    alertas.push(`mudança de patamar há ${patamar.k} meses (${pct > 0 ? "+" : ""}${pct}%): previsão no patamar novo`);
  }
  const logNivel = mediana(recentes.map((x) => x.v));
  const idxBase = mesesEntre(validos[0].competencia, base);
  const idade = idxBase - media(recentes.map((x) => idx[x.i]));
  const solar = ctx.tipo === "solar" || ctx.tipo === "desconhecido";
  const degradacao = (meses: number) => (solar ? (1 - DEGRADACAO_SOLAR_ANO) ** (meses / 12) : 1);
  const nivel = Math.exp(logNivel) * degradacao(idade);
  if (queda) alertas.push("queda de geração nos últimos 3 meses");

  let anomalia = 1;
  let nAnomalia = 0;
  if (usados.length >= 6 && !patamar) {
    const ult = usados.slice(-3).filter((x) => idxBase - idx[x.i] <= 4);
    nAnomalia = ult.length;
    if (ult.length) anomalia = Math.min(1.5, Math.max(0.6, Math.exp(media(ult.map((x) => x.v - logNivel)))));
  }
  if (ctx.tipo === "hidro" && Math.abs(anomalia - 1) >= 0.12) {
    const pct = Math.round(Math.abs(anomalia - 1) * 100);
    alertas.push(
      anomalia < 1
        ? `período seco: últimos meses ${pct}% abaixo do esperado; previsão reduzida nos próximos meses`
        : `período úmido: últimos meses ${pct}% acima do esperado; previsão elevada nos próximos meses`,
    );
  }
  if (ctx.tipo === "hidro") {
    const porMes = new Map(validos.map((p) => [p.competencia, p.injetadaKwh!]));
    const pares = validos.slice(-3).map((p) => [p.injetadaKwh!, porMes.get(somarMeses(p.competencia, -12))] as const);
    if (pares.length === 3 && pares.every((p) => p[1] != null)) {
      const r = pares.reduce((a, p) => a + p[0], 0) / pares.reduce((a, p) => a + p[1]!, 0);
      if (r < 0.8 || r > 1.25) alertas.push(`últimos 3 meses ${Math.round(Math.abs(r - 1) * 100)}% ${r < 1 ? "abaixo" : "acima"} do mesmo período do ano anterior`);
    }
  }

  // ---- 5. previsão e faixa ----
  // queda sustentada (possível defeito) tende a persistir mais que uma flutuação de clima
  const rho = queda ? Math.max(PERSISTENCIA[ctx.tipo], 0.6) : PERSISTENCIA[ctx.tipo];
  const nNivel = recentes.length;
  const meses: MesPrevisto[] = mesesAlvo.map((competencia, k) => {
    const m = mesDoAno(competencia);
    const h = k + 1;
    const prev = nivel * S[m] * degradacao(h) * anomalia ** rho ** h;
    // ruído + nível + perfil não coberto pelo histórico + erro da anomalia persistida + deriva
    const varAnomalia = nAnomalia ? (sigmaRuido ** 2 / nAnomalia) * rho ** (2 * h) : 0;
    const sigma =
      CALIBRACAO_FAIXA *
      Math.sqrt(sigmaRuido ** 2 * (1 + 1 / nNivel) + (1 - pesos[m]) * tau ** 2 + varAnomalia + DERIVA_MES ** 2 * h);
    const f = faixa(prev, sigma);
    return { competencia, previstaKwh: arred(prev), p10Kwh: arred(f.p10), p90Kwh: arred(f.p90), estimadaKwh: estimadasAlvo[k] };
  });

  // performance histórica (injetada/estimada) e contra o contrato no horizonte
  const razoes = validos
    .slice(-JANELA_NIVEL)
    .filter((p) => p.estimadaKwh != null && p.estimadaKwh > 0)
    .map((p) => p.injetadaKwh! / p.estimadaKwh!);
  const foraR = indicesOutliers(razoes);
  const razoesOk = razoes.filter((_, i) => !foraR.has(i));
  const fator = razoesOk.length ? Math.min(FATOR_MAX, Math.max(FATOR_MIN, mediana(razoesOk))) : null;
  const comEst = meses.filter((m) => m.estimadaKwh != null && m.estimadaKwh > 0);
  if (comEst.length) {
    const r = comEst.reduce((a, m) => a + m.previstaKwh, 0) / comEst.reduce((a, m) => a + m.estimadaKwh!, 0);
    if (r < 0.8) alertas.push("performance prevista abaixo de 80% do contrato");
  } else if (!razoes.length) {
    alertas.push("sem energia estimada na base; usado histórico próprio");
  }

  const metodo: MetodoPrevisao = n < 12 || pesoHistorico === 0 ? "climatologia_tipo_uf" : pesoHistorico >= 0.5 ? "perfil_proprio" : "misto";
  return {
    ...comum,
    metodo,
    fatorPerformance: fator == null ? null : Math.round(fator * 1000) / 1000,
    mesesUsados: n,
    pesoHistorico,
    meses,
    alertas,
  };
}

/**
 * Prevê a injeção por usina para os `horizonte` meses seguintes à `competenciaBase` ('AAAA-MM'),
 * com o tipo e o local de cada usina vindos do `cadastro` (nome, distribuidora, fonte/UF se houver).
 * Linhas posteriores à base só contribuem com a estimada (contrato futuro).
 */
export function preverInjecaoPorTipo(
  linhas: LinhaEnergia[],
  competenciaBase: string,
  horizonte = 12,
  cadastro: CadastroUsina[] = [],
): Map<number, PrevisaoUsina> {
  const base = chaveMes(competenciaBase);
  const { series, estimadaFutura } = montarSeries(linhas, base);
  const cad = new Map(cadastro.map((c) => [Number(c.id_usina), c]));
  const resultado = new Map<number, PrevisaoUsina>();
  for (const id of [...series.keys()].sort((a, b) => a - b)) {
    resultado.set(id, preverUsinaTipo(id, series.get(id)!, estimadaFutura.get(id)!, base, horizonte, contextoDa(cad.get(id), series.get(id)!)));
  }
  return resultado;
}
