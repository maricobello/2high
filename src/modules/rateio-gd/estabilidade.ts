/**
 * Histórico de consumo por UC para o cenário Estável e a comparação em R$ (backtest no motor).
 * Fonte: faturas UC a UC dos últimos meses (base_faturas, lidas da base só com consulta).
 * O consumo de cada mês é escalado para que a média bata com o compensável usado no rateio: a comparação
 * muda só pela variação mês a mês, não por uma média diferente. Funções puras; a leitura do banco fica em banco.ts.
 */

/** Meses do histórico usados (pedido do negócio: 6). */
export const MESES_HISTORICO = 6;

/** Instalação só com dígitos e sem zeros à esquerda (mesma regra das duplicidades e das faturas). */
export const chaveInstalacao = (inst: string) => String(inst).replace(/\D/g, "").replace(/^0+(?=\d)/, "");

/** Os n meses (AAAA-MM) que terminam em `competencia`, do mais antigo ao mais recente. */
export function mesesAte(competencia: string, n = MESES_HISTORICO): string[] {
  const [a, m] = competencia.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(a, m - n + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export interface ConsumoMes {
  /** chaveInstalacao */
  k: string;
  /** AAAA-MM */
  c: string;
  /** consumo da fatura no mês, kWh (UC em duas usinas no mesmo mês: o maior, não a soma) */
  v: number;
}

/**
 * Anexa a cada UC o compensável estimado mês a mês (`historicoCompensavelKwh`, null = mês sem fatura).
 * UC sem nenhuma fatura no período fica sem histórico (o motor trata como "sem histórico").
 */
export function anexarHistorico<T extends { instalacao: string; compensavelKwhMes: number; historicoCompensavelKwh?: (number | null)[] }>(
  ucs: T[],
  consumos: ConsumoMes[],
  meses: string[],
): { comHistorico: number } {
  const por = new Map<string, Map<string, number>>();
  for (const x of consumos) {
    if (!Number.isFinite(x.v)) continue;
    const m = por.get(x.k) ?? new Map<string, number>();
    m.set(x.c, Math.max(m.get(x.c) ?? Number.NEGATIVE_INFINITY, x.v));
    por.set(x.k, m);
  }
  let comHistorico = 0;
  for (const u of ucs) {
    const m = por.get(chaveInstalacao(u.instalacao));
    if (!m) continue;
    const brutos = meses.map((c) => (m.has(c) ? Math.max(0, m.get(c) as number) : null));
    const validos = brutos.filter((v): v is number => v != null);
    if (!validos.length) continue;
    const media = validos.reduce((s, v) => s + v, 0) / validos.length;
    const fator = media > 0 ? Math.max(0, u.compensavelKwhMes) / media : 0;
    u.historicoCompensavelKwh = brutos.map((v) => (v == null ? null : Math.round(v * fator * 100) / 100));
    comHistorico++;
  }
  return { comHistorico };
}
