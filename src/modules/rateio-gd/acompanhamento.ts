/**
 * Acompanhamento do rateio por usina: o saldo real da base, mês a mês, contra o saldo planejado
 * (trajetória `saldoPlanejadoKwh` do rateio salvo, até a usina zerar o saldo). Cada usina tem o seu
 * re-rateio agendado (`proximoRateio`); desvio grande, saldo zerado antes ou prazo vencido = refazer.
 * Função pura: o plano vem do rateio salvo e os saldos reais do banco.
 */
export interface PlanoUsina {
  id: string;
  nome: string;
  /** saldo planejado ao fim de cada mês, a partir do 1º mês de vigência */
  saldoPlanejadoKwh?: number[];
  proximoRateio?: string;
  mesesParaZerar?: number | null;
  horizonteMeses?: number;
}

export interface PlanoSalvo {
  id: number;
  /** AAAA-MM da foto usada no rateio */
  competencia: string;
  mesesAteVigencia: number;
  usinas: PlanoUsina[];
}

export interface SaldoReal {
  id_usina: string | number;
  /** AAAA-MM */
  competencia: string;
  saldo_kwh: number;
}

export type StatusAcomp = "aguardando" | "no_plano" | "atencao" | "refazer";

export interface LinhaAcomp {
  id: string;
  nome: string;
  status: StatusAcomp;
  motivo: string;
  proximoRateio: string | null;
  mesesParaZerar: number | null;
  /** último mês comparado (AAAA-MM) */
  competencia: string | null;
  planejadoKwh: number | null;
  realKwh: number | null;
  /** (real − planejado) ÷ saldo inicial planejado */
  desvio: number | null;
}

/** Limites do desvio (fração do saldo inicial planejado). */
export const DESVIO_ATENCAO = 0.1;
export const DESVIO_REFAZER = 0.2;

export const somarMeses = (c: string, k: number) => {
  const [a, m] = c.split("-").map(Number);
  const t = a * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

const ORDEM: Record<StatusAcomp, number> = { refazer: 0, atencao: 1, no_plano: 2, aguardando: 3 };

export function acompanhar(plano: PlanoSalvo, reais: SaldoReal[], atual: string): LinhaAcomp[] {
  const porUsina = new Map<string, Map<string, number>>();
  for (const r of reais) {
    const k = String(r.id_usina);
    if (!porUsina.has(k)) porUsina.set(k, new Map());
    porUsina.get(k)!.set(r.competencia.slice(0, 7), Math.abs(Number(r.saldo_kwh) || 0));
  }
  // 1º mês do plano = 1º mês em que a lista nova vale: foto + 1 + meses até a vigência (convenção do motor)
  const inicio = somarMeses(plano.competencia, 1 + Math.max(0, plano.mesesAteVigencia));
  const linhas: LinhaAcomp[] = [];
  for (const u of plano.usinas) {
    const traj = u.saldoPlanejadoKwh ?? [];
    const base: LinhaAcomp = {
      id: String(u.id),
      nome: u.nome,
      status: "aguardando",
      motivo: "Rateio ainda não vigente",
      proximoRateio: u.proximoRateio ?? null,
      mesesParaZerar: u.mesesParaZerar ?? null,
      competencia: null,
      planejadoKwh: null,
      realKwh: null,
      desvio: null,
    };
    if (!traj.length) {
      linhas.push({ ...base, motivo: "Sem plano de saldo no rateio salvo" });
      continue;
    }
    const inicial = Math.max(traj[0], 1);
    // último mês com saldo real dentro do plano
    const reaisU = porUsina.get(String(u.id)) ?? new Map<string, number>();
    let k = -1;
    for (let i = 0; i < traj.length; i++) if (reaisU.has(somarMeses(inicio, i)) && somarMeses(inicio, i) <= atual) k = i;
    const prazo = u.proximoRateio && atual >= u.proximoRateio;
    if (k < 0) {
      linhas.push(prazo ? { ...base, status: "refazer", motivo: "Prazo do re-rateio chegou" } : base);
      continue;
    }
    const comp = somarMeses(inicio, k);
    const real = reaisU.get(comp)!;
    const plan = traj[k];
    const desvio = (real - plan) / inicial;
    const zerouAntes = real <= 0.01 * inicial && plan > 0.1 * inicial;
    let status: StatusAcomp = "no_plano";
    let motivo = "Saldo dentro do planejado";
    if (prazo) [status, motivo] = ["refazer", "Prazo do re-rateio chegou"];
    else if (zerouAntes) [status, motivo] = ["refazer", "Saldo zerou antes do previsto: UCs podem pagar sem crédito"];
    else if (Math.abs(desvio) > DESVIO_REFAZER) [status, motivo] = ["refazer", desvio > 0 ? "Saldo bem acima do planejado" : "Saldo caindo rápido demais"];
    else if (Math.abs(desvio) > DESVIO_ATENCAO) [status, motivo] = ["atencao", desvio > 0 ? "Saldo acima do planejado" : "Saldo abaixo do planejado"];
    linhas.push({ ...base, status, motivo, competencia: comp, planejadoKwh: plan, realKwh: real, desvio });
  }
  return linhas.sort((a, b) => ORDEM[a.status] - ORDEM[b.status] || Math.abs(b.desvio ?? 0) - Math.abs(a.desvio ?? 0));
}
