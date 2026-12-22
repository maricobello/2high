/**
 * Previsão da energia injetada (kWh/mês) por usina GD para os próximos meses, a partir do
 * histórico mensal que o robô guarda da base (injetada e estimada/contratada).
 * Função pura, sem banco: testável isoladamente.
 *
 * Método (robusto e explicável), por usina:
 *  1. Limpeza: só meses até a base; descarta meses iniciais sem operação (zero ou vazio);
 *     par "mês zerado + mês acumulado" é dividido igualmente entre os dois; zeros isolados
 *     (parada ou fatura pendente) ficam fora do cálculo.
 *  2. perfil_estimado: fator de performance = mediana de injetada/estimada nos últimos 12 meses
 *     válidos (outliers por MAD removidos), limitado a [0,3; 1,5]. Previsão = estimada do mês × fator.
 *  3. mesmo_mes_ano_anterior: sem estimada, usa o mesmo mês do ano anterior × tendência recente
 *     (últimos 3 meses contra os mesmos meses do ano anterior, limitada a [0,7; 1,3]).
 *  4. indice_sazonal: nível dessazonalizado (mediana de injetada/índice) × índice sazonal do Sudeste.
 *  5. Faixa de 80% (p10/p90): quantis 10% e 90% da dispersão dos meses em torno do centro
 *     (razões injetada/estimada ou injetada/índice), com largura mínima maior em histórico curto.
 */
import type { LinhaEnergia } from "./entrada";

export type MetodoPrevisao =
  | "perfil_estimado"
  | "mesmo_mes_ano_anterior"
  | "indice_sazonal"
  | "sem_dados"
  // modelo por tipo × local (previsao-tipo.ts)
  | "perfil_proprio"
  | "climatologia_tipo_uf"
  | "misto";

export interface MesPrevisto {
  /** AAAA-MM */
  competencia: string;
  previstaKwh: number;
  p10Kwh: number;
  p90Kwh: number;
  estimadaKwh: number | null;
}

export interface PrevisaoUsina {
  idUsina: number;
  metodo: MetodoPrevisao;
  fatorPerformance: number | null;
  mesesUsados: number;
  meses: MesPrevisto[];
  alertas: string[];
  /** Campos do modelo por tipo × local (previsao-tipo.ts); ausentes no método clássico. */
  tipo?: "solar" | "hidro" | "eolica" | "termica" | "desconhecido";
  uf?: string | null;
  regiao?: string | null;
  /** Peso médio do perfil sazonal próprio (0 = só climatologia; 1 = só histórico). */
  pesoHistorico?: number;
  /** Origem do perfil sazonal a priori (climatologia de referência, não dado medido). */
  fonteClimatologia?: string;
}

export interface PontoSerie {
  /** AAAA-MM */
  competencia: string;
  injetadaKwh: number | null;
  estimadaKwh: number | null;
  acumulada?: boolean;
}

/** Índice sazonal solar padrão (Sudeste do Brasil), jan..dez, normalizado para média 1. */
export const INDICE_SAZONAL_SUDESTE: readonly number[] = (() => {
  const bruto = [1.12, 1.05, 1.07, 0.96, 0.88, 0.8, 0.86, 0.96, 0.97, 1.08, 1.1, 1.15];
  const media = bruto.reduce((a, b) => a + b, 0) / bruto.length;
  return bruto.map((v) => v / media);
})();

export const FATOR_MIN = 0.3;
export const FATOR_MAX = 1.5;
const JANELA_MESES = 12;
const LIMITE_ACUMULADA = 1.4;

// ---------- utilidades de data ----------

/** 'AAAA-MM-01' ou 'AAAA-MM' → 'AAAA-MM'. */
export function chaveMes(competencia: string): string {
  return competencia.slice(0, 7);
}

export function somarMeses(mes: string, k: number): string {
  const [a, m] = mes.split("-").map(Number);
  const total = a * 12 + (m - 1) + k;
  const ano = Math.floor(total / 12);
  const mm = (total % 12) + 1;
  return `${ano}-${String(mm).padStart(2, "0")}`;
}

export function mesDoAno(mes: string): number {
  return Number(mes.slice(5, 7)) - 1;
}

export function rotulo(mes: string): string {
  return `${mes.slice(5, 7)}/${mes.slice(0, 4)}`;
}

// ---------- estatística ----------

export function mediana(valores: number[]): number {
  return quantil(valores, 0.5);
}

/** Quantil com interpolação linear (tipo 7). Lista vazia → NaN. */
export function quantil(valores: number[], q: number): number {
  if (valores.length === 0) return NaN;
  const v = [...valores].sort((a, b) => a - b);
  const pos = (v.length - 1) * q;
  const i = Math.floor(pos);
  const f = pos - i;
  return i + 1 < v.length ? v[i] + f * (v[i + 1] - v[i]) : v[i];
}

function limitar(x: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, x));
}

/** Índices dos valores fora de mediana ± 3,5 × MAD normalizado (exige ao menos 4 valores). */
export function indicesOutliers(valores: number[]): Set<number> {
  const fora = new Set<number>();
  if (valores.length < 4) return fora;
  const med = mediana(valores);
  const mad = mediana(valores.map((v) => Math.abs(v - med))) * 1.4826;
  const tolerancia = Math.max(mad * 3.5, Math.abs(med) * 0.1);
  valores.forEach((v, i) => {
    if (Math.abs(v - med) > tolerancia) fora.add(i);
  });
  return fora;
}

/** Faixa relativa de 80% (p10, p90) a partir de razões já centradas em ~1. */
export function faixaRelativa(razoes: number[]): { baixo: number; alto: number } {
  const minimo = razoes.length >= 6 ? 0.05 : razoes.length >= 3 ? 0.15 : 0.25;
  let baixo = razoes.length ? quantil(razoes, 0.1) : 1;
  let alto = razoes.length ? quantil(razoes, 0.9) : 1;
  baixo = Math.max(0, Math.min(baixo, 1 - minimo));
  alto = Math.max(alto, 1 + minimo);
  return { baixo, alto };
}

// ---------- limpeza da série ----------

/** Remove os meses iniciais sem operação (injetada vazia ou ≤ 0). */
export function removerInicioSemOperacao(serie: PontoSerie[]): PontoSerie[] {
  const i = serie.findIndex((p) => p.injetadaKwh != null && p.injetadaKwh > 0);
  return i < 0 ? [] : serie.slice(i);
}

/**
 * Detecta pares "mês zerado + mês seguinte acumulado" (a distribuidora faturou os dois juntos)
 * e divide o total igualmente entre os dois. Espera série ordenada e com meses consecutivos.
 * Quando há ao menos 3 outros meses positivos, só considera acumulado se o mês seguinte for
 * ≥ 1,4 × a mediana desses meses; senão divide sempre.
 * Retorna a nova série e os meses (AAAA-MM) em que a fatura acumulada foi detectada.
 */
export function normalizarAcumuladas(serie: PontoSerie[]): { serie: PontoSerie[]; acumuladas: string[] } {
  const saida = serie.map((p) => ({ ...p }));
  const acumuladas: string[] = [];
  for (let i = 0; i + 1 < saida.length; i++) {
    const zero = saida[i];
    const prox = saida[i + 1];
    if (zero.injetadaKwh !== 0 || prox.injetadaKwh == null || prox.injetadaKwh <= 0) continue;
    if (somarMeses(zero.competencia, 1) !== prox.competencia) continue;
    const outros = saida
      .filter((_, j) => j !== i && j !== i + 1)
      .map((p) => p.injetadaKwh)
      .filter((v): v is number => v != null && v > 0);
    const acumulado = outros.length < 3 || prox.injetadaKwh >= LIMITE_ACUMULADA * mediana(outros);
    if (!acumulado) continue;
    const metade = prox.injetadaKwh / 2;
    saida[i] = { ...zero, injetadaKwh: metade, acumulada: true };
    saida[i + 1] = { ...prox, injetadaKwh: metade, acumulada: true };
    acumuladas.push(prox.competencia);
    i++;
  }
  return { serie: saida, acumuladas };
}

/** Agrupa as linhas por usina numa série mensal consecutiva até a base (meses faltantes = vazio). */
export function montarSeries(linhas: LinhaEnergia[], base: string) {
  const porUsina = new Map<number, Map<string, PontoSerie>>();
  const estimadaFutura = new Map<number, Map<string, number>>();
  for (const l of linhas) {
    const mes = chaveMes(l.competencia);
    if (!porUsina.has(l.id_usina)) {
      porUsina.set(l.id_usina, new Map());
      estimadaFutura.set(l.id_usina, new Map());
    }
    if (mes > base) {
      if (l.estimada_kwh != null && l.estimada_kwh > 0) estimadaFutura.get(l.id_usina)!.set(mes, l.estimada_kwh);
      continue;
    }
    const meses = porUsina.get(l.id_usina)!;
    const atual = meses.get(mes);
    meses.set(mes, {
      competencia: mes,
      injetadaKwh: l.injetada_kwh ?? atual?.injetadaKwh ?? null,
      estimadaKwh: l.estimada_kwh ?? atual?.estimadaKwh ?? null,
    });
  }
  const series = new Map<number, PontoSerie[]>();
  for (const [id, meses] of porUsina) {
    const chaves = [...meses.keys()].sort();
    const serie: PontoSerie[] = [];
    if (chaves.length) {
      for (let m = chaves[0]; m <= base; m = somarMeses(m, 1)) {
        serie.push(meses.get(m) ?? { competencia: m, injetadaKwh: null, estimadaKwh: null });
      }
    }
    series.set(id, serie);
  }
  return { series, estimadaFutura };
}

// ---------- previsão ----------

function arred(x: number): number {
  return Math.round(x);
}

/** Estimada para um mês futuro: a do próprio mês, senão a mais recente do mesmo mês do ano. */
export function estimadaPara(mes: string, historico: PontoSerie[], futura: Map<string, number>): number | null {
  const direta = futura.get(mes);
  if (direta != null) return direta;
  const alvo = mesDoAno(mes);
  for (let i = historico.length - 1; i >= 0; i--) {
    const p = historico[i];
    if (mesDoAno(p.competencia) === alvo && p.estimadaKwh != null && p.estimadaKwh > 0) return p.estimadaKwh;
  }
  return null;
}

/** Queda: mediana dos 3 últimos valores < 85% da mediana dos anteriores (exige ≥ 6 valores). */
export function houveQueda(valores: number[]): boolean {
  if (valores.length < 6) return false;
  const recentes = valores.slice(-3);
  const anteriores = valores.slice(0, -3);
  return mediana(recentes) < 0.85 * mediana(anteriores);
}

/** Numa queda sustentada, os 3 últimos meses são sinal, não outlier. */
function semRecentes(fora: Set<number>, n: number, queda: boolean): Set<number> {
  if (queda) for (let i = n - 3; i < n; i++) fora.delete(i);
  return fora;
}

/**
 * Limpeza comum aos dois modelos: tira o início sem operação, divide o par zerado + acumulado
 * e marca zeros isolados como vazios (com os alertas na mesma ordem de sempre).
 */
export function limparSerie(serieBruta: PontoSerie[]): { limpa: PontoSerie[]; alertas: string[] } {
  const alertas: string[] = [];
  const operando = removerInicioSemOperacao(serieBruta);
  const teveZerosIniciais = serieBruta.some((p, i) => i < serieBruta.length - operando.length && p.injetadaKwh === 0);
  if (teveZerosIniciais && operando.length) alertas.push(`início de operação em ${rotulo(operando[0].competencia)}`);

  const { serie: semAcumulo, acumuladas } = normalizarAcumuladas(operando);
  for (const m of acumuladas) alertas.push(`fatura acumulada detectada em ${rotulo(m)}`);

  const limpa = semAcumulo.map((p) => {
    if (p.injetadaKwh === 0) {
      alertas.push(`geração zerada em ${rotulo(p.competencia)} (desconsiderada)`);
      return { ...p, injetadaKwh: null };
    }
    return p;
  });
  return { limpa, alertas };
}

function preverUsina(
  idUsina: number,
  serieBruta: PontoSerie[],
  futura: Map<string, number>,
  base: string,
  horizonte: number,
  indice: readonly number[],
): PrevisaoUsina {
  const mesesAlvo = Array.from({ length: horizonte }, (_, k) => somarMeses(base, k + 1));
  const { limpa, alertas } = limparSerie(serieBruta);

  const validos = limpa.filter((p) => p.injetadaKwh != null && p.injetadaKwh > 0).slice(-JANELA_MESES);
  const estimadasAlvo = mesesAlvo.map((m) => estimadaPara(m, limpa.length ? limpa : serieBruta, futura));

  if (validos.length === 0) {
    alertas.push("sem histórico de geração; previsão igual ao contrato");
    return {
      idUsina,
      metodo: "sem_dados",
      fatorPerformance: null,
      mesesUsados: 0,
      meses: mesesAlvo.map((competencia, k) => {
        const est = estimadasAlvo[k];
        return {
          competencia,
          previstaKwh: arred(est ?? 0),
          p10Kwh: arred((est ?? 0) * 0.5),
          p90Kwh: arred((est ?? 0) * 1.1),
          estimadaKwh: est,
        };
      }),
      alertas,
    };
  }

  if (validos.length < 6) alertas.push(`histórico curto (${validos.length} ${validos.length === 1 ? "mês" : "meses"})`);

  // Razões injetada/estimada (perfil de performance)
  const comEstimada = validos.filter((p) => p.estimadaKwh != null && p.estimadaKwh > 0);
  const razoesBrutas = comEstimada.map((p) => p.injetadaKwh! / p.estimadaKwh!);
  const quedaRazao = houveQueda(razoesBrutas);
  const forasRazao = semRecentes(indicesOutliers(razoesBrutas), razoesBrutas.length, quedaRazao);
  for (const i of forasRazao) alertas.push(`outlier ignorado em ${rotulo(comEstimada[i].competencia)}`);
  const razoes = razoesBrutas.filter((_, i) => !forasRazao.has(i));

  // Nível dessazonalizado (para índice sazonal e para meses sem estimada)
  const dessazBrutos = validos.map((p) => p.injetadaKwh! / indice[mesDoAno(p.competencia)]);
  const quedaDessaz = houveQueda(dessazBrutos);
  const forasDessaz = semRecentes(indicesOutliers(dessazBrutos), dessazBrutos.length, quedaDessaz);
  const dessaz = dessazBrutos.filter((_, i) => !forasDessaz.has(i));
  const nivel = mediana(dessaz);
  const faixaIndice = faixaRelativa(dessaz.map((v) => v / nivel));
  if (razoes.length === 0) {
    for (const i of forasDessaz) alertas.push(`outlier ignorado em ${rotulo(validos[i].competencia)}`);
  }

  const temPerfil = razoes.length > 0 && estimadasAlvo.some((e) => e != null);

  if (temPerfil) {
    const fatorBruto = mediana(razoes);
    const fator = limitar(fatorBruto, FATOR_MIN, FATOR_MAX);
    if (fator !== fatorBruto) alertas.push("fator de performance fora da faixa (limitado)");
    const faixa = faixaRelativa(razoes.map((r) => r / fatorBruto));
    // Para meses sem estimada: reconstruir a estimada pelo índice sazonal
    const conhecidas = estimadasAlvo
      .map((e, k) => (e != null ? e / indice[mesDoAno(mesesAlvo[k])] : null))
      .filter((v): v is number => v != null);
    const nivelEstimada = mediana(conhecidas);
    const meses = mesesAlvo.map((competencia, k) => {
      const est = estimadasAlvo[k];
      const baseEst = est ?? nivelEstimada * indice[mesDoAno(competencia)];
      const prev = baseEst * fator;
      return {
        competencia,
        previstaKwh: arred(prev),
        p10Kwh: arred(prev * faixa.baixo),
        p90Kwh: arred(prev * faixa.alto),
        estimadaKwh: est,
      };
    });
    if (fator < 0.8) alertas.push("performance prevista abaixo de 80% do contrato");
    if (quedaRazao) alertas.push("queda de geração nos últimos 3 meses");
    return {
      idUsina,
      metodo: "perfil_estimado",
      fatorPerformance: Math.round(fator * 1000) / 1000,
      mesesUsados: razoes.length,
      meses,
      alertas,
    };
  }

  // Sem estimada: mesmo mês do ano anterior × tendência, senão índice sazonal
  const porMes = new Map(limpa.map((p) => [p.competencia, p.injetadaKwh]));
  const pares = validos
    .slice(-3)
    .map((p) => [p.injetadaKwh!, porMes.get(somarMeses(p.competencia, -12))] as const)
    .filter((par): par is readonly [number, number] => par[1] != null && par[1] > 0);
  const tendencia =
    pares.length > 0
      ? limitar(pares.reduce((s, p) => s + p[0], 0) / pares.reduce((s, p) => s + p[1], 0), 0.7, 1.3)
      : 1;

  let usouAnoAnterior = 0;
  const meses = mesesAlvo.map((competencia, k) => {
    let anterior: number | null = null;
    for (let anos = 1; anos <= 2 && anterior == null; anos++) {
      const v = porMes.get(somarMeses(competencia, -12 * anos));
      if (v != null && v > 0) anterior = v;
    }
    let prev: number;
    if (anterior != null) {
      usouAnoAnterior++;
      prev = anterior * tendencia;
    } else {
      prev = nivel * indice[mesDoAno(competencia)];
    }
    return {
      competencia,
      previstaKwh: arred(prev),
      p10Kwh: arred(prev * faixaIndice.baixo),
      p90Kwh: arred(prev * faixaIndice.alto),
      estimadaKwh: estimadasAlvo[k],
    };
  });
  if (quedaDessaz) alertas.push("queda de geração nos últimos 3 meses");
  if (razoes.length === 0 && comEstimada.length === 0) alertas.push("sem energia estimada na base; usado histórico próprio");

  return {
    idUsina,
    metodo: usouAnoAnterior * 2 >= horizonte ? "mesmo_mes_ano_anterior" : "indice_sazonal",
    fatorPerformance: null,
    mesesUsados: validos.length,
    meses,
    alertas,
  };
}

/**
 * Prevê a energia injetada por usina para os `horizonte` meses seguintes à `competenciaBase`
 * ('AAAA-MM'). Linhas posteriores à base só contribuem com a estimada (contrato futuro).
 */
export function preverInjecao(
  linhas: LinhaEnergia[],
  competenciaBase: string,
  horizonte = 6,
  indice: readonly number[] = INDICE_SAZONAL_SUDESTE,
): Map<number, PrevisaoUsina> {
  const base = chaveMes(competenciaBase);
  const { series, estimadaFutura } = montarSeries(linhas, base);
  const resultado = new Map<number, PrevisaoUsina>();
  for (const id of [...series.keys()].sort((a, b) => a - b)) {
    resultado.set(id, preverUsina(id, series.get(id)!, estimadaFutura.get(id)!, base, horizonte, indice));
  }
  return resultado;
}
