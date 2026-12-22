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
