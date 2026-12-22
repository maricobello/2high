/**
 * Economia líquida: quanto cada kWh compensado reduz de fato a fatura da UC, como fração da tarifa
 * cativo. Medido nas faturas da base (faturas por UC): (custo cativo − fatura recebida) ÷ (tarifa ×
 * compensado). A diferença para 1 é o que fica na conta mesmo com crédito: Fio B da GD II (Lei 14.300,
 * art. 27), ICMS sobre a TUSD onde o estado cobra, custo de disponibilidade e outros encargos.
 * Função pura: as somas por usina vêm do banco.
 */
export interface SomaFaturasUsina {
  id_usina: number;
  /** nº de faturas com compensação > 0 */
  faturas: number;
  /** Σ (custo cativo − fatura recebida), R$ */
  reducao_rs: number;
  /** Σ (tarifa cativo × compensado), R$ */
  bruto_rs: number;
}

/** Faturas mínimas para usar o fator da própria usina; abaixo disso vale o da carteira. */
export const FATURAS_MIN_USINA = 30;
export const FATOR_MIN = 0.3;
export const FATOR_MAX = 1;

const limitar = (v: number) => Math.min(FATOR_MAX, Math.max(FATOR_MIN, v));

export interface FatorLiquido {
  /** fator da carteira (todas as faturas); null sem faturas */
  geral: number | null;
  /** fator por usina (já com o da carteira para quem tem poucas faturas) */
  porUsina: Map<number, number>;
  faturas: number;
}

export function fatorLiquido(somas: SomaFaturasUsina[]): FatorLiquido {
  const validas = somas.filter((s) => s.faturas > 0 && s.bruto_rs > 0 && Number.isFinite(s.reducao_rs));
  const bruto = validas.reduce((a, s) => a + s.bruto_rs, 0);
  const reducao = validas.reduce((a, s) => a + s.reducao_rs, 0);
  const faturas = validas.reduce((a, s) => a + s.faturas, 0);
  const geral = bruto > 0 ? limitar(reducao / bruto) : null;
  const porUsina = new Map<number, number>();
  for (const s of validas) {
    if (s.faturas >= FATURAS_MIN_USINA) porUsina.set(Number(s.id_usina), limitar(s.reducao_rs / s.bruto_rs));
    else if (geral != null) porUsina.set(Number(s.id_usina), geral);
  }
  return { geral, porUsina, faturas };
}
