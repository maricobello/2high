import { chaveInstalacao } from "./estabilidade";
/**
 * Faturas paradas na base: a distribuidora deixa de mandar fatura e a base repete a última, mês a mês,
 * com o saldo zerado (visto na ENEL CE de 09/2026 em diante: consumo idêntico por 3 meses e saldo 0 na
 * foto, depois de 8,9 GWh em 08/2026). O saldo zero da foto não é real; vale o último saldo conhecido.
 * Função pura, sem banco.
 */
export interface FaturaMes {
  id_usina: number;
  instalacao: string;
  competencia: string; // AAAA-MM
  consumo_kwh: number | null;
  saldo_kwh: number | null;
}

export interface UsinaParada {
  idUsina: number;
  /** 1º mês da sequência repetida (a fatura copiada). */
  desde: string;
  /** Último mês com fatura nova: o saldo dele substitui o zero da foto. */
  ultimoBom: string;
  /** Saldo do último mês bom, por instalação (sem zeros à esquerda). */
  saldoPorUc: Map<string, number>;
}

/** Fração mínima das UCs com consumo idêntico ao mês anterior para dizer que a usina repetiu a fatura. */
export const FRACAO_REPETIDA = 0.8;
const MIN_UCS = 5;

const chave = chaveInstalacao;

function repetiu(a: Map<string, number>, b: Map<string, number>): boolean {
  let n = 0, iguais = 0;
  for (const [k, v] of a) {
    const w = b.get(k);
    if (w == null || !(v > 0)) continue;
    n++;
    if (Math.abs(v - w) < 0.5) iguais++;
  }
  return n >= MIN_UCS && iguais / n >= FRACAO_REPETIDA;
}

/**
 * Usinas cuja fatura da competência da foto repete a do mês anterior (≥ 80% das UCs com o mesmo consumo).
 * `desde` = início da sequência repetida; `ultimoBom` = mês anterior a ela (precisa existir nas faturas).
 */
export function detectarFaturasParadas(faturas: FaturaMes[], competencia: string): UsinaParada[] {
  const porUsina = new Map<number, Map<string, { consumo: Map<string, number>; saldo: Map<string, number> }>>();
  for (const f of faturas) {
    const u = porUsina.get(f.id_usina) ?? new Map();
    porUsina.set(f.id_usina, u);
    const m = u.get(f.competencia) ?? { consumo: new Map(), saldo: new Map() };
    u.set(f.competencia, m);
    if (f.consumo_kwh != null) m.consumo.set(chave(f.instalacao), f.consumo_kwh);
    if (f.saldo_kwh != null) m.saldo.set(chave(f.instalacao), Math.abs(f.saldo_kwh));
  }
  const saida: UsinaParada[] = [];
  for (const [id, meses] of porUsina) {
    const ordem = [...meses.keys()].filter((m) => m <= competencia).sort();
    let i = ordem.length - 1;
    if (i < 1 || ordem[i] !== competencia) continue;
    while (i >= 1 && repetiu(meses.get(ordem[i])!.consumo, meses.get(ordem[i - 1])!.consumo)) i--;
    // i = 1º mês da sequência repetida (a cópia); sem repetição, i fica no último mês
    if (i === ordem.length - 1 || i < 1) continue;
    // o 1º mês da cópia pode já vir com o saldo zerado: recua até o último mês com saldo
    const total = (m: string) => [...meses.get(m)!.saldo.values()].reduce((a, b) => a + b, 0);
    let j = i - 1;
    while (j > 0 && total(ordem[j]) <= 0 && total(ordem[j - 1]) > 0) j--;
    const ultimoBom = ordem[j];
    saida.push({ idUsina: id, desde: ordem[i], ultimoBom, saldoPorUc: meses.get(ultimoBom)!.saldo });
  }
  return saida.sort((a, b) => a.idUsina - b.idUsina);
}

/** Troca o saldo da foto pelo último saldo conhecido nas UCs das usinas paradas. Devolve kWh repostos por usina. */
export function reporSaldo(
  ucs: { instalacao: string; usinaId?: string | null; saldoKwh: number }[],
  paradas: UsinaParada[],
): Map<number, number> {
  const por = new Map(paradas.map((p) => [p.idUsina, p]));
  const repostos = new Map<number, number>();
  for (const u of ucs) {
    const p = u.usinaId ? por.get(Number(u.usinaId)) : undefined;
    if (!p) continue;
    const s = p.saldoPorUc.get(chave(u.instalacao));
    if (s == null || s <= Math.abs(u.saldoKwh)) continue;
    repostos.set(p.idUsina, (repostos.get(p.idUsina) ?? 0) + s - Math.abs(u.saldoKwh));
    u.saldoKwh = s;
  }
  return repostos;
}
