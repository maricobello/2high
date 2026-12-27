/**
 * Foto vigente: o rateio que está em vigor na base, com os números como a base mostra no relatório
 * "Unidade Rateio GD" (sem nenhuma correção do nosso cálculo). Serve para conferir que os dados lidos
 * são os mesmos da base antes de olhar a sugestão de rateio novo.
 */
import { fotoVigente as calcular } from "../../../public/rateio-gd/foto.js";
import { emPontosPercentuais, type LinhaUc, type LinhaUsina } from "./entrada";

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

const n = (v: unknown) => Number(v) || 0;

/** As linhas da base no formato do cálculo da foto, que é o mesmo do app (public/rateio-gd/foto.js). */
export function fotoVigente(usinas: Pick<LinhaUsina, "id_usina" | "nome" | "distribuidora">[], ucs: LinhaUc[]): FotoVigente {
  const fator = emPontosPercentuais(ucs);
  return calcular(
    usinas.map((u) => ({ id: String(u.id_usina), nome: u.nome ?? `Usina ${u.id_usina}`, distribuidora: u.distribuidora ?? "" })),
    ucs.map((u) => ({
      usinaId: String(u.id_usina), instalacao: u.instalacao, pctAtual: n(u.percentual) * (fator.get(u.id_usina) ?? 1), saldoKwh: n(u.saldo_kwh), compensavelKwhMes: n(u.consumo_compensavel_medio_kwh),
    })),
  );
}
