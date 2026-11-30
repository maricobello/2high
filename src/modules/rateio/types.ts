/**
 * Tipos do módulo de rateio de créditos de geração distribuída (GD).
 * Todos os valores de energia em kWh; consumo, compensação e injeção são médias MENSAIS.
 */

import type { FaturaUsina } from "./fatura";
import type { PainelOrange } from "./painel";

export type Ligacao = "mono" | "bi" | "tri";

/** UC que já está no rateio da usina (vem do Orange / "Unidade Rateio GD"). */
export interface UcAtual {
  /** Chave normalizada (só dígitos, sem zeros à esquerda) para cruzar listas. */
  key: string;
  usina: string;
  idUnidade: string;
  instalacao: string;
  apelido: string;
  subgrupo: string;
  /** Percentual atual do rateio (0 a 100). */
  pctAtual: number;
  saldoKwh: number;
  /** Consumo compensável médio mensal (já líquido do custo de disponibilidade). */
  compensavelKwh: number;
  /** Consumo compensado médio mensal. */
  compensadoKwh: number;
  /**
   * Consumo mínimo (custo de disponibilidade) da UC, kWh/mês, quando a planilha traz a coluna
   * ou a ligação. O compensável do Orange já vem descontado dele. null = não informado.
   */
  consumoMinimoKwh?: number | null;
  /** Chave da instalação antiga (o Relatório Gerencial traz a nova e a antiga), para cruzar listas. */
  keyAlt?: string;
  /** R$/kWh da UC (coluna "R$/kWh" do Orange): o lucro de cada kWh compensado nela. */
  tarifaKwh?: number | null;
}

/** UC candidata a entrar no rateio (aba "Novas UCs"). */
export interface Candidata {
  key: string;
  instalacao: string;
  apelido: string;
  concessionaria: string;
  mesReferencia: string;
  ligacao: Ligacao | null;
  ligacaoOriginal: string;
  mercado: string;
  status: string;
  mediaKwh: number;
  consumoMinimoKwh: number;
  /** Compensável mensal = média − consumo mínimo. */
  compensavelKwh: number;
  /** Usina GD em que a UC já está, se houver. */
  naUsinaGd: string;
}

export interface ConsumoMes {
  mes: string;
  kwh: number;
}

export interface DemandaUsina {
  contratadaKw: number | null;
  registradaKw: number | null;
  ultrapassagemKw: number | null;
  despesaUltrapassagem: number | null;
  fonte: "fatura" | "planilha" | "manual";
}

export interface Usina {
  id: string;
  nome: string;
  distribuidora: string;
  fornecedor: string;
  /** UCs esperadas segundo o calendário (para conferência). */
  ucsCalendario: number | null;
  periodoInicio: string;
  periodoFim: string;
  meses: number;
  energiaContratadaPeriodo: number;
  energiaGeradaPeriodo: number;
  energiaInjetadaPeriodo: number;
  /** Injeção mensal usada na projeção. Se null, usa injetada do período ÷ meses. */
  injecaoMensalProjetada: number | null;
  /** 12 fatores de sazonalidade (jan..dez), média 1. Vazio = sem sazonalidade. */
  perfilSazonal: number[];
  consumoMensal: ConsumoMes[];
  ucs: UcAtual[];
  /** Fatura da UC geradora lida do PDF. */
  fatura?: FaturaUsina | null;
  /** Bloco "Energia" da tela de usinas do Orange. */
  painel?: PainelOrange | null;
  /** De onde veio a injeção mensal do estudo ("manual" = não sobrescrever automaticamente). */
  fonteInjecao?: "fatura" | "manual" | null;
  /**
   * Rateio concluído: sai das abas e vai para o backlog. Guarda o resultado do momento da
   * conclusão (para exportar de novo sem recalcular) e as novas UCs que entraram nela.
   */
  concluido?: { em: string; resultado: ResultadoUsina; candidatas: CandidataAvaliada[]; parecer: string | null } | null;
  /** Ciclos acompanhados: um registro a cada lista de UCs importada (o que de fato compensou). */
  historico?: RegistroCiclo[];
  /** De onde vieram as UCs: lista do rateio (com saldo) ou Relatório Gerencial GD (sem saldo). */
  fonteUcs?: "rateio" | "relatorio";
  /** Ultrapassagem de demanda da usina (fatura, planilha ou digitada). */
  demanda?: DemandaUsina | null;
  /** "Máximo Compensável" (M8) da planilha modelo importada, como referência (0 a 1). */
  maximoCompensavelPlanilha?: number | null;
  /** De onde vieram meses, contratada, gerada e injetada do período. */
  fontePeriodo?: "painel" | "planilha" | "manual" | null;
  /**
   * Cabeçalho do modelo "Análise de Rateios" (11/26) como a planilha mostra: contratada e gerada no
   * período inteiro, injetada só nos meses com fatura lida, consumo dos últimos meses. A conta usa
   * as médias por mês; aqui ficam os totais e os meses de cada linha para refazer a planilha igual.
   */
  cabecalhoAnalise?: CabecalhoAnalise | null;
}

export interface CabecalhoAnalise {
  /** AAAA-MM-DD */
  inicio: string;
  fim: string;
  mesesPeriodo: number;
  contratada: number;
  gerada: number;
  injetada: number;
  mesesInjetada: number;
  /** Consumo das UCs por competência (AAAA-MM), do mais recente para o mais antigo. */
  consumo: { competencia: string; kwh: number }[];
  /** Quantos meses de consumo entram na média (C9 ÷ D9 da planilha). */
  mesesConsumo: number;
}

export interface Parametros {
  /** Fração do compensável de cada UC que o rateio tenta cobrir (ex.: 0,9 = 90%). */
  cobertura: number;
  /** O sistema escolhe a cobertura ótima sozinho (padrão). false = valor digitado. */
  coberturaAutomatica?: boolean;
  /** Em quantos meses o saldo acima da reserva deve ser consumido. */
  horizonteSaldoMeses: number;
  /** Saldo mantido como reserva, em meses de consumo compensável. */
  reservaSaldoMeses: number;
  /** Casas decimais aceitas no percentual. */
  casasDecimais: number;
  /** Percentual mínimo por UC que fica no rateio. */
  pctMinimo: number;
  /** Meses da projeção. */
  mesesSimulacao: number;
  /** Mês (1 a 12) em que o novo rateio começa a valer. */
  mesInicio: number;
  /** Validade dos créditos, em meses. */
  validadeCreditosMeses: number;
  /** Retirar do rateio UCs cujo saldo já cobre o horizonte. */
  permitirRetirar: boolean;
  /** Buscar novas UCs quando sobra injeção. */
  incluirNovasUcs: boolean;
  /** Compensável mínimo (kWh/mês) para uma candidata ser considerada. */
  compensavelMinimoCandidata: number;
  /** Fator de consumo no cenário de estresse (ex.: 0,9 = consumo 10% menor). */
  fatorConsumoEstresse: number;
  /**
   * Como dimensionar novas UCs: "queima" agrega consumo suficiente para gastar o
   * saldo no horizonte; "estrutural" agrega só o que falta para equilibrar a usina
   * sem contar a queima (menos UCs, saldo cai mais devagar).
   */
  dimensionarNovas: "queima" | "estrutural";
  /** "otimizado" = programação linear (HiGHS); "proporcional" = regra da necessidade. */
  metodo: "otimizado" | "proporcional";
  /** Custo de incluir uma UC nova, em kWh equivalentes (evita incluir UC por ganho mínimo). */
  custoNovaUcKwh: number;
  /** Tarifa média das UCs (R$/kWh, com impostos) para mostrar o resultado em reais. 0 = não informada. */
  tarifaKwh: number;
  /** Meta de carga pelo contrato: novas UCs só até esta fração da energia contratada (0,9 = 90%). */
  metaContrato?: number;
  /**
   * Valor do kWh compensado por subgrupo (R$/kWh), ex.: { A4: 0.52, B3: 0.89 }. Vazio = todo kWh
   * vale o mesmo. Com valores, o otimizador maximiza reais em vez de kWh.
   */
  valorKwhSubgrupo?: Record<string, number>;
}

export const PARAMETROS_PADRAO: Parametros = {
  cobertura: 0.9,
  coberturaAutomatica: true,
  horizonteSaldoMeses: 12,
  reservaSaldoMeses: 1,
  casasDecimais: 2,
  pctMinimo: 0.01,
  mesesSimulacao: 12,
  mesInicio: 1,
  validadeCreditosMeses: 60,
  permitirRetirar: true,
  incluirNovasUcs: true,
  compensavelMinimoCandidata: 100,
  fatorConsumoEstresse: 0.9,
  dimensionarNovas: "queima",
  metodo: "otimizado",
  custoNovaUcKwh: 500,
  tarifaKwh: 0,
  metaContrato: 0.9,
};

export type Acao = "manter" | "aumentar" | "reduzir" | "retirar" | "incluir";

export interface LinhaRateio {
  key: string;
  origem: "atual" | "nova";
  usina: string;
  idUnidade: string;
  instalacao: string;
  apelido: string;
  subgrupo: string;
  /** R$/kWh da UC, quando a lista traz. */
  tarifaKwh?: number | null;
  pctAtual: number;
  pctProposto: number;
  saldoKwh: number;
  compensavelKwh: number;
  compensadoKwh: number;
  /** Consumo mínimo (custo de disponibilidade), quando conhecido. */
  consumoMinimoKwh?: number | null;
  /** Saldo que a UC deve consumir por mês (acima da reserva, no horizonte). */
  queimaSaldoMensal: number;
  /** Créditos novos de que a UC precisa por mês. */
  necessidadeKwh: number;
  creditoAtualKwh: number;
  creditoPropostoKwh: number;
  /** Saldo em meses de consumo: hoje, no fim da projeção com o rateio atual e com o proposto. */
  mesesSaldoHoje: number | null;
  mesesSaldoFimAtual: number | null;
  mesesSaldoFimProposto: number | null;
  acao: Acao;
  motivo: string;
  diagnostico: Diagnostico;
  /** Compensado ÷ compensável no histórico do Orange (quanto do consumo já é coberto). */
  aproveitamentoHistorico: number | null;
}

export type ClasseUc = "sem_consumo" | "risco_vencimento" | "saldo_encalhado" | "sobreatendida" | "subatendida" | "equilibrada" | "nova";

export interface Diagnostico {
  classe: ClasseUc;
  rotulo: string;
  texto: string;
}

export interface Validacao {
  ok: boolean;
  /** "aviso" não reprova o estudo, só chama atenção. */
  nivel: "erro" | "aviso";
  titulo: string;
  detalhe: string;
}

export interface OtimizacaoResultado {
  /** Identifica os dados de entrada; muda quando qualquer entrada muda. */
  chave: string;
  status: string;
  otimo: boolean;
  objetivo: number;
  tempoMs: number;
  variaveis: number;
  restricoes: number;
  porUsina: Record<string, { pctAtuais: number[]; novas: { key: string; pct: number }[] }>;
  erro?: string;
}

export interface CenarioMes {
  indice: number;
  mes: number;
  injetado: number;
  compensado: number;
  /** Crédito novo que não foi usado no mês (vira saldo). */
  creditoParaSaldo: number;
  /** Consumo compensável que ficou sem crédito. */
  consumoDescoberto: number;
  saldoTotal: number;
}

export interface Cenario {
  meses: CenarioMes[];
  injetadoTotal: number;
  compensadoTotal: number;
  creditoParaSaldoTotal: number;
  consumoDescobertoTotal: number;
  saldoInicial: number;
  saldoFinal: number;
  saldoFinalPorUc: number[];
  /** Saldo acima da reserva de cada UC no fim (crédito parado). */
  saldoAcimaReserva: number;
  /** Energia compensada de cada UC no período. */
  compensadoPorUc: number[];
  /** Saldo de cada UC ao fim de cada mês (UC → meses). */
  saldoPorUcMes: number[][];
  /** Compensado ÷ injetado no período (pode passar de 100% quando consome saldo). */
  aproveitamento: number;
  /** Crédito novo usado no próprio mês ÷ injetado. */
  aproveitamentoDireto: number;
}

export type Severidade = "alta" | "media" | "baixa";

export interface Alerta {
  severidade: Severidade;
  codigo: string;
  titulo: string;
  detalhe: string;
  refs?: string[];
}

export interface Indicadores {
  injecaoMensal: number;
  contratadaMensal: number;
  geradaMensal: number;
  consumoMensal: number;
  /** true = sem valores do Relatório Gerencial GD: estimado pela soma do compensável das UCs. */
  consumoEstimado: boolean;
  compensavelTotal: number;
  saldoTotal: number;
  geradaSobreContratada: number | null;
  injetadaSobreContratada: number | null;
  consumoSobreContratada: number | null;
  compensavelSobreInjetada: number | null;
  /** Compensável que falta agregar para absorver a injeção (kWh/mês). */
  compensavelIdealAgregar: number;
  /** Compensável efetivamente agregado com as novas UCs (kWh/mês). */
  compensavelAgregado: number;
  necessidadeTotal: number;
  /** Necessidade sem queima de saldo (como fica a usina depois de gastar o saldo). */
  necessidadeEstrutural: number;
  /** Cobertura média que o rateio proposto entrega (créditos novos ÷ compensável). */
  coberturaMedia: number;
  ucsAtuais: number;
  ucsPropostas: number;
  incluidas: number;
  retiradas: number;
  somaPctAtual: number;
}

export interface CandidataAvaliada {
  candidata: Candidata;
  elegivel: boolean;
  selecionada: boolean;
  usinaDestino: string | null;
  motivo: string;
}

export interface ResultadoUsina {
  metodo: "otimizado" | "proporcional";
  /** Refino exato do otimizado na grade de percentuais da distribuidora. */
  refino?: { trocas: number; ganhoObjetivo: number; ganhoKwh: number };
  validacoes: Validacao[];
  usinaId: string;
  usinaNome: string;
  linhas: LinhaRateio[];
  atual: Cenario;
  proposto: Cenario;
  propostoEstresse: Cenario;
  indicadores: Indicadores;
  alertas: Alerta[];
}

export interface ResultadoProjeto {
  usinas: ResultadoUsina[];
  candidatas: CandidataAvaliada[];
  /** Chave das entradas (para casar com a otimização). */
  chave: string;
  /** Método efetivamente usado (o otimizado só vale com solução para a chave atual). */
  metodo: "otimizado" | "proporcional";
}

/** Um ciclo acompanhado: a lista de UCs do Orange traz o que foi compensado de verdade. */
export interface RegistroCiclo {
  /** Quando a lista foi importada (ISO). */
  em: string;
  /** Σ "Consumo Compensado" das UCs no ciclo (kWh). */
  compensadoKwh: number;
  /** Σ saldo das UCs (kWh). */
  saldoKwh: number;
  /** Σ consumo compensável das UCs (kWh/mês). */
  compensavelKwh: number;
  ucs: number;
  /** Compensação mensal que o rateio concluído previa (kWh), quando havia rateio concluído. */
  previstoKwh: number | null;
}
