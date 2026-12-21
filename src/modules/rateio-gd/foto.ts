/**
 * Foto vigente: o rateio que está em vigor na base, com os números como a base mostra no relatório
 * "Unidade Rateio GD" (sem nenhuma correção do nosso cálculo). Serve para conferir que os dados lidos
 * são os mesmos da base antes de olhar a sugestão de rateio novo.
 */
import { chaveUc, emPontosPercentuais, type LinhaUc, type LinhaUsina } from "./entrada";

export interface FotoUsina {
  id: string;
  nome: string;
  distribuidora: string;
  /** Linhas da usina no relatório Unidade Rateio GD. */
  linhas: number;
  /** Linhas com percentual acima de zero. */
  comRateio: number;
  /** Soma do percentual vigente (p.p.). */
  somaPct: number;
  /** Soma do saldo como está na base (kWh; negativo entra como está). */
  saldoKwh: number;
  /** Soma do saldo sem o sinal (o que vale no rateio e o que o export mostra). */
  saldoAbsKwh: number;
  /** Soma do consumo compensável médio como está na base (kWh/mês). */
  compensavelKwhMes: number;
}

export interface FotoVigente {
  usinas: number;
  linhas: number;
  comRateio: number;
  /** UCs distintas (a mesma instalação em 2 usinas conta uma vez). */
  ucsDistintas: number;
  /** Instalações que aparecem em mais de uma usina. */
  emMaisDeUmaUsina: number;
  saldoKwh: number;
  /** Soma do saldo sem o sinal: é o "saldo absoluto" do export Unidade Rateio GD da base. */
  saldoAbsKwh: number;
  /** Linhas com saldo negativo na base: crédito gravado com sinal; no rateio contam sem o sinal. */
  negativos: { linhas: number; kwh: number };
  compensavelKwhMes: number;
  porUsina: FotoUsina[];
}

const n = (v: unknown) => {
  const x = typeof v === "string" ? Number(v) : (v as number);
  return typeof x === "number" && Number.isFinite(x) ? x : 0;
};

export function fotoVigente(usinas: Pick<LinhaUsina, "id_usina" | "nome" | "distribuidora">[], ucs: LinhaUc[]): FotoVigente {
  const fator = emPontosPercentuais(ucs);
  const porId = new Map<number, FotoUsina>();
  for (const u of usinas)
    porId.set(Number(u.id_usina), { id: String(u.id_usina), nome: u.nome ?? `Usina ${u.id_usina}`, distribuidora: u.distribuidora ?? "", linhas: 0, comRateio: 0, somaPct: 0, saldoKwh: 0, saldoAbsKwh: 0, compensavelKwhMes: 0 });
  const usinasDaUc = new Map<string, Set<number>>();
  let saldoAbsKwh = 0;
  const negativos = { linhas: 0, kwh: 0 };
  for (const l of ucs) {
    const id = Number(l.id_usina);
    let f = porId.get(id);
    if (!f) porId.set(id, (f = { id: String(id), nome: `Usina ${id}`, distribuidora: "", linhas: 0, comRateio: 0, somaPct: 0, saldoKwh: 0, saldoAbsKwh: 0, compensavelKwhMes: 0 }));
    const p = n(l.percentual) * (fator.get(id) ?? 1);
    f.linhas++;
    if (p > 0) f.comRateio++;
    f.somaPct += p;
    const saldo = n(l.saldo_kwh);
    f.saldoKwh += saldo;
    f.saldoAbsKwh += Math.abs(saldo);
    saldoAbsKwh += Math.abs(saldo);
    if (saldo < 0) {
      negativos.linhas++;
      negativos.kwh += saldo;
    }
    f.compensavelKwhMes += n(l.consumo_compensavel_medio_kwh);
    const k = chaveUc(l.instalacao) || l.instalacao;
    if (k) usinasDaUc.set(k, (usinasDaUc.get(k) ?? new Set()).add(id)); // linha sem instalação não vira UC
  }
  const porUsina = [...porId.values()]
    .filter((f) => f.linhas > 0)
    .map((f) => ({ ...f, somaPct: Math.round(f.somaPct * 100) / 100 }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const soma = (k: "linhas" | "comRateio" | "saldoKwh" | "compensavelKwhMes") => porUsina.reduce((s, f) => s + f[k], 0);
  return {
    usinas: porUsina.length,
    linhas: soma("linhas"),
    comRateio: soma("comRateio"),
    ucsDistintas: usinasDaUc.size,
    emMaisDeUmaUsina: [...usinasDaUc.values()].filter((s) => s.size > 1).length,
    saldoKwh: soma("saldoKwh"),
    saldoAbsKwh,
    negativos,
    compensavelKwhMes: soma("compensavelKwhMes"),
    porUsina,
  };
}
