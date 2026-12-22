/**
 * CLIMATOLOGIA DE REFERÊNCIA (não é dado medido da usina) para o perfil sazonal a priori da
 * geração mensal por tipo de usina × região/UF. É usada só como ponto de partida: o histórico
 * da própria usina corrige o perfil mês a mês (encolhimento bayesiano em previsao-tipo.ts).
 *
 * Valores mensais embutidos (as APIs climáticas, ex.: NASA POWER, não são acessíveis daqui).
 * São médias regionais aproximadas, arredondadas, compatíveis com as fontes abaixo; servem como
 * forma sazonal relativa (média 1), nunca como nível absoluto de geração.
 *
 *  - Solar (irradiação global horizontal, kWh/m²/dia, média do total diário por mês e região):
 *    Atlas Brasileiro de Energia Solar, 2ª ed. (Pereira et al., INPE/LABREN, 2017). Médias anuais
 *    do Atlas: N ≈ 4,8; NE ≈ 5,5; CO ≈ 5,1; SE ≈ 5,0; S ≈ 4,4–4,5 kWh/m²/dia.
 *    Módulos com inclinação fixa ≈ latitude atenuam a sazonalidade em relação ao plano horizontal
 *    (o Atlas também traz o "plano inclinado na latitude"): aplicamos um fator de atenuação por região.
 *  - Hidro (CGH/PCH a fio d'água): regime de vazões pela Energia Natural Afluente (ENA) média de
 *    longo termo (MLT) mensal por subsistema do ONS (SE/CO, S, NE, N), relativa à média anual;
 *    para o NE oriental (Zona da Mata de AL, PE, PB, RN, SE), cujos rios locais não seguem o São
 *    Francisco, regime de chuvas de outono-inverno das Normais Climatológicas do INMET (1991–2020).
 *    A geração de uma CGH é limitada pela vazão de engolimento da turbina: aplicamos saturação.
 *  - Eólica: fator de capacidade mensal típico dos boletins mensais de geração eólica do ONS /
 *    ABEEólica ("safra dos ventos" jul–nov no NE; regime mais uniforme no Sul).
 *  - Térmica/biogás: operação contínua, só o número de dias do mês.
 *  - Desconhecido: perfil solar (a micro e minigeração no Brasil é > 95% fotovoltaica, ANEEL),
 *    com incerteza maior.
 */
import type { Regiao, TipoUsina } from "./tipo-usina";

/** Dias por mês (fevereiro médio com bissexto). */
export const DIAS_MES: readonly number[] = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** GHI média diária (kWh/m²/dia) jan..dez por região — Atlas Brasileiro de Energia Solar 2017 (aprox.). */
export const GHI_REGIAO: Record<Regiao, readonly number[]> = {
  N: [4.45, 4.4, 4.35, 4.4, 4.55, 4.85, 5.15, 5.5, 5.45, 5.2, 4.9, 4.6],
  NE: [5.95, 5.85, 5.65, 5.15, 4.75, 4.45, 4.65, 5.35, 5.95, 6.15, 6.25, 6.05],
  CO: [5.35, 5.4, 5.1, 5.0, 4.7, 4.5, 4.75, 5.45, 5.35, 5.4, 5.45, 5.35],
  SE: [5.65, 5.8, 5.1, 4.65, 4.1, 3.85, 4.05, 4.75, 4.95, 5.3, 5.4, 5.55],
  S: [6.05, 5.55, 4.9, 4.0, 3.15, 2.7, 2.9, 3.6, 4.1, 5.0, 5.95, 6.3],
};

/** Atenuação da sazonalidade pela inclinação fixa ≈ latitude (1 = plano horizontal). */
const ATENUACAO_INCLINACAO: Record<Regiao, number> = { N: 1.0, NE: 0.9, CO: 0.8, SE: 0.75, S: 0.6 };

/** ENA MLT mensal / média anual, por subsistema do ONS (aprox.). */
export const ENA_SUBSISTEMA: Record<"SE_CO" | "S" | "NE" | "NE_ORIENTAL" | "N", readonly number[]> = {
  SE_CO: [1.53, 1.68, 1.62, 1.3, 0.97, 0.8, 0.66, 0.55, 0.51, 0.56, 0.77, 1.05],
  S: [0.82, 0.85, 0.75, 0.72, 0.92, 1.12, 1.25, 1.15, 1.22, 1.38, 1.02, 0.8],
  NE: [1.62, 1.78, 1.82, 1.5, 0.95, 0.68, 0.58, 0.5, 0.44, 0.45, 0.62, 1.06],
  NE_ORIENTAL: [0.55, 0.6, 0.85, 1.3, 1.6, 1.65, 1.55, 1.15, 0.8, 0.65, 0.6, 0.7],
  N: [1.3, 1.72, 2.02, 1.92, 1.3, 0.68, 0.44, 0.33, 0.29, 0.34, 0.62, 1.04],
};

/** Vazão de engolimento típica de CGH/PCH ≈ 1,3 × vazão média (saturação no período úmido). */
const SATURACAO_TURBINA = 1.3;

/** Fator de capacidade eólico mensal típico (aprox.). */
export const FC_EOLICO: Record<"NE" | "S", readonly number[]> = {
  NE: [0.38, 0.32, 0.27, 0.26, 0.33, 0.4, 0.47, 0.53, 0.55, 0.52, 0.47, 0.42],
  S: [0.33, 0.31, 0.3, 0.3, 0.31, 0.32, 0.34, 0.35, 0.37, 0.37, 0.36, 0.34],
};

const UF_NE_ORIENTAL = new Set(["AL", "PE", "PB", "RN", "SE"]);

/**
 * Incerteza a priori (desvio-padrão em log) de cada mês do perfil climatológico em relação ao
 * perfil real de uma usina do tipo: quanto o histórico próprio pode afastar a forma da climatologia.
 */
export const INCERTEZA_PERFIL: Record<TipoUsina, number> = { solar: 0.06, hidro: 0.3, eolica: 0.15, termica: 0.03, desconhecido: 0.15 };

export interface PerfilClimatologico {
  /** Fator mensal relativo da energia do mês (jan..dez), média 1 (já inclui os dias do mês). */
  perfil: number[];
  /** Desvio-padrão (log) a priori do perfil. */
  incerteza: number;
  /** Descrição da climatologia de referência usada. */
  fonte: string;
}

function normalizar(v: readonly number[]): number[] {
  const media = v.reduce((a, b) => a + b, 0) / v.length;
  return v.map((x) => x / media);
}

/** Perfil a priori por tipo × região (região desconhecida → Sudeste, com incerteza maior). */
export function perfilClimatologico(tipo: TipoUsina, regiao: Regiao | null, uf?: string | null): PerfilClimatologico {
  const reg: Regiao = regiao ?? "SE";
  const extra = regiao ? 0 : 0.04;
  const incerteza = INCERTEZA_PERFIL[tipo] + extra;
  const rotuloReg = regiao ? `região ${reg}${uf ? `/${uf}` : ""}` : "região não identificada (Sudeste)";
  if (tipo === "solar" || tipo === "desconhecido") {
    const ghi = GHI_REGIAO[reg];
    const media = ghi.reduce((a, b) => a + b, 0) / 12;
    const a = ATENUACAO_INCLINACAO[reg];
    const perfil = normalizar(ghi.map((g, i) => (1 + a * (g / media - 1)) * DIAS_MES[i]));
    return {
      perfil,
      incerteza,
      fonte: `climatologia de referência: irradiação solar (Atlas Brasileiro de Energia Solar 2017), ${rotuloReg}${tipo === "desconhecido" ? "; tipo não identificado, assumido solar" : ""}`,
    };
  }
  if (tipo === "hidro") {
    const chave = uf && UF_NE_ORIENTAL.has(uf.toUpperCase()) ? "NE_ORIENTAL" : reg === "CO" || reg === "SE" ? "SE_CO" : reg;
    const ena = ENA_SUBSISTEMA[chave];
    const perfil = normalizar(ena.map((q, i) => (Math.min(q, SATURACAO_TURBINA) * DIAS_MES[i]) / 30.4));
    return {
      perfil,
      incerteza,
      fonte: `climatologia de referência: regime de vazões (ENA MLT do ONS${chave === "NE_ORIENTAL" ? "; chuvas INMET 1991–2020 do NE oriental" : ""}), ${rotuloReg}, com saturação da turbina`,
    };
  }
  if (tipo === "eolica") {
    const fc = FC_EOLICO[reg === "S" ? "S" : "NE"];
    return {
      perfil: normalizar(fc.map((f, i) => f * DIAS_MES[i])),
      incerteza: incerteza + (reg === "S" || reg === "NE" ? 0 : 0.05),
      fonte: `climatologia de referência: fator de capacidade eólico típico (ONS/ABEEólica), ${rotuloReg}`,
    };
  }
  return { perfil: normalizar(DIAS_MES), incerteza, fonte: "climatologia de referência: operação contínua (só dias do mês)" };
}
