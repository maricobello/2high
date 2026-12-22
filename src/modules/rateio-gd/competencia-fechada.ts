import { chaveInstalacao as chave } from "./estabilidade";

// Rateio de uma competência já fechada (ex.: 09/2026) anterior à primeira foto guardada da base.
// Os percentuais vigentes vêm da foto seguinte mais antiga (o rateio não muda de um mês para o outro sem pedido),
// e o saldo de cada UC vem das faturas da própria competência (saldo_mensal_kwh), que batem com a foto do mês.

/** Foto mais antiga depois da competência pedida, quando não há nenhuma até ela. */
export function fotoPosterior(cobertura: Map<string, Set<number>>, pedida: string): string | null {
  const depois = [...cobertura.keys()].filter((c) => c > pedida && (cobertura.get(c)?.size ?? 0) > 0).sort();
  return depois[0] ?? null;
}

export interface SaldoFatura {
  id_usina: number;
  instalacao: string;
  saldo_kwh: number | null;
}


/** Troca o saldo de cada UC pelo saldo da fatura do mês (negativo conta 0). UC sem fatura no mês fica com o saldo da foto. */
export function saldoDasFaturas(
  ucs: { instalacao: string; usinaId?: string | null; saldoKwh: number }[],
  faturas: SaldoFatura[],
): { trocadas: number; semFatura: number } {
  const por = new Map<string, number>();
  for (const f of faturas) if (f.saldo_kwh != null) por.set(`${f.id_usina}|${chave(f.instalacao)}`, Math.max(0, f.saldo_kwh));
  let trocadas = 0;
  let semFatura = 0;
  for (const u of ucs) {
    const s = por.get(`${Number(u.usinaId)}|${chave(u.instalacao)}`);
    if (s == null) {
      semFatura++;
      continue;
    }
    u.saldoKwh = s;
    trocadas++;
  }
  return { trocadas, semFatura };
}

const mmaa = (c: string) => `${c.slice(5)}/${c.slice(2, 4)}`;

/** Média mensal do compensado nas faturas das UCs, por usina, nos meses com compensação cheia (e o período). */
export function mediaCompensado(linhas: { id_usina: number; c: string; kwh: number }[]): Map<number, { kwh: number; periodo: string }> {
  const por = new Map<number, { c: string; kwh: number }[]>();
  for (const l of linhas) if (l.kwh > 0) por.set(Number(l.id_usina), [...(por.get(Number(l.id_usina)) ?? []), l]);
  const out = new Map<number, { kwh: number; periodo: string }>();
  for (const [id, ls] of por) {
    // mês com menos de 20% do maior é fatura parada ou parcial: fora da média
    const max = Math.max(...ls.map((l) => l.kwh));
    const ord = ls.filter((l) => l.kwh >= 0.2 * max).sort((a, b) => a.c.localeCompare(b.c));
    out.set(id, { kwh: Math.round(ord.reduce((a, l) => a + l.kwh, 0) / ord.length), periodo: `${mmaa(ord[0].c)}–${mmaa(ord[ord.length - 1].c)}` });
  }
  return out;
}
