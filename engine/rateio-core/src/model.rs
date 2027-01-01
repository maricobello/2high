//! Modelo de dados do módulo Rateio GD.
//!
//! Os nomes seguem o contrato de dados da integração base × Rateio
//! (lista "Unidade Rateio GD", bloco Energia da usina e base de faturas).
//! Toda energia em kWh; percentuais de rateio em pontos percentuais (0–100).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entrada {
    /// Competência do ciclo, AAAA-MM.
    pub competencia: String,
    pub usinas: Vec<Usina>,
    /// Uma linha por (UC, usina). UC sem `usina_id` = UC nova vinda da base de faturas.
    pub ucs: Vec<Uc>,
    #[serde(default)]
    pub params: Params,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usina {
    pub id: String,
    pub nome: String,
    /// Distribuidora / área de concessão (chave de agrupamento e de validação regulatória).
    pub distribuidora: String,
    #[serde(default)]
    pub cliente: String,
    /// Energia contratada (tabela de contratos), kWh/mês.
    pub contratada_kwh_mes: f64,
    /// Média mensal de geração (base), kWh/mês.
    pub gerada_media_kwh: f64,
    /// Média mensal de injeção (faturas da usina), kWh/mês. 0 = sem fatura → proxy 100% da gerada.
    #[serde(default)]
    pub injetada_media_kwh: f64,
    /// Período usado na média, ex. "jan–set/26".
    #[serde(default)]
    pub periodo_media: String,
    /// Potência instalada (kW), para o enquadramento GD III.
    #[serde(default)]
    pub potencia_kw: f64,
    /// "autoconsumo_remoto" | "compartilhada" | "emuc".
    #[serde(default)]
    pub modalidade: String,
    /// CNPJ raiz (8 dígitos) do titular da geradora.
    #[serde(default)]
    pub titular_cnpj_raiz: String,
    /// Injeção prevista mês a mês (kWh) para os meses do horizonte, a partir do mês seguinte à
    /// competência (sazonalidade). Vazio = usa a média em todos os meses.
    #[serde(default)]
    pub injetada_prevista_kwh: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Uc {
    /// Número de instalação na distribuidora (chave principal).
    pub instalacao: String,
    #[serde(default)]
    pub apelido: String,
    /// Usina onde a UC está na base; None = UC nova (base de faturas do mês).
    #[serde(default)]
    pub usina_id: Option<String>,
    /// Rateio atual na base (p.p., 0–100).
    #[serde(default)]
    pub pct_atual: f64,
    /// Saldo de créditos (foto do export). Negativo é crédito gravado com sinal e vale sem o sinal.
    #[serde(default)]
    pub saldo_kwh: f64,
    /// Consumo compensável médio (consumo − custo de disponibilidade), kWh/mês.
    #[serde(default)]
    pub compensavel_kwh_mes: f64,
    /// Distribuidora da instalação.
    #[serde(default)]
    pub distribuidora: String,
    #[serde(default = "verdadeiro")]
    pub ativa: bool,
    #[serde(default = "verdadeiro")]
    pub tem_fatura: bool,
    #[serde(default)]
    pub subgrupo: String,
    /// Tarifa R$/kWh, para valorar crédito parado.
    #[serde(default)]
    pub tarifa_rs_kwh: f64,
    /// Linha travada em 0 pelo analista (exceção do mês escrita como regra).
    #[serde(default)]
    pub fixa_zero: bool,
    /// CNPJ raiz do titular da UC (checagem de autoconsumo remoto e GD III).
    #[serde(default)]
    pub titular_cnpj_raiz: String,
    /// Consumo compensável estimado mês a mês (faturas por UC), do mês mais antigo ao mais recente;
    /// None = mês sem fatura. Base do índice de estabilidade e da comparação em R$ (backtest).
    #[serde(default)]
    pub historico_compensavel_kwh: Vec<Option<f64>>,
}

impl Usina {
    /// Geração compartilhada (consórcio, cooperativa) ou EMUC: cada beneficiária tem o próprio titular.
    pub fn compartilha(&self) -> bool {
        matches!(self.modalidade.as_str(), "compartilhada" | "emuc")
    }
}

/// Mínimo de meses com fatura para medir a estabilidade do consumo.
pub const MESES_MIN_ESTABILIDADE: usize = 4;

impl Uc {
    /// Variação do consumo (coeficiente de variação: desvio padrão ÷ média dos meses com fatura).
    /// None = histórico curto (menos de 4 meses) ou sem consumo.
    pub fn estabilidade(&self) -> Option<f64> {
        let v: Vec<f64> = self.historico_compensavel_kwh.iter().flatten().copied().filter(|x| x.is_finite() && *x >= 0.0).collect();
        if v.len() < MESES_MIN_ESTABILIDADE {
            return None;
        }
        let media = v.iter().sum::<f64>() / v.len() as f64;
        if media <= 1e-9 {
            return None;
        }
        let var = v.iter().map(|x| (x - media).powi(2)).sum::<f64>() / v.len() as f64;
        Some(var.sqrt() / media)
    }
}

fn verdadeiro() -> bool {
    true
}

/// Parâmetros da metodologia. Defaults = regras vigentes do rateio.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Params {
    /// Carga mínima da usina, fração do contrato (contrato bilateral).
    pub carga_minima: f64,
    /// Teto de carga ao completar uma usina com UCs do pool.
    pub carga_alvo_max: f64,
    /// Performance (gerada ÷ contratada) abaixo da qual a carga é limitada à carga mínima.
    pub performance_minima: f64,
    /// Quanto a usina de performance baixa pode passar da carga mínima para cumpri-la (fração do contrato): as UCs
    /// têm tamanho fixo e raramente fecham no mínimo exato. 0 = nunca passa (padrão).
    pub folga_performance_baixa: f64,
    /// Saldo acima de N meses de consumo compensável → zerar (consome o próprio saldo).
    pub saldo_meses_max: f64,
    /// Fração do saldo que a UC consome por mês quando a carga excede a oferta (coluna L).
    pub uso_saldo_mensal: f64,
    /// Piso da demanda quando o saldo cobre o mês (coluna M: H × 10%).
    pub piso_demanda: f64,
    /// Menor rateio exibido para UC que permanece (p.p.).
    pub pct_minimo: f64,
    /// Meses da projeção de saldo.
    pub horizonte_meses: u32,
    /// Validade dos créditos (Lei 14.300/2022): 60 meses.
    pub validade_credito_meses: f64,
    /// Método de cálculo do percentual.
    pub metodo: Metodo,
    /// Cenário Estável: ao completar a carga, escolhe primeiro as UCs de consumo estável
    /// (depois as sem histórico, por último as instáveis); entre iguais, segue a regra padrão.
    pub prioridade_estavel: bool,
    /// Variação máxima do consumo (desvio ÷ média) para a UC contar como estável.
    pub cv_estavel: f64,
    /// Meses da projeção em que o novo rateio ainda não vale (REN 1.000/2021: a lista nova vale
    /// no ciclo de faturamento seguinte ao pedido). Nesses meses o cenário novo usa o rateio atual.
    pub meses_ate_vigencia: u32,
    /// UC listada com 0% e saldo de até N meses de consumo pode voltar para completar a carga
    /// mínima (contratos pela energia consumida), depois das UCs sem saldo.
    /// 0 = desligado; padrão 3.
    pub reincluir_saldo_meses: f64,
    /// Meses do horizonte de otimização do método Personalizado, a partir da vigência.
    /// 0 = o mesmo da projeção (`horizonte_meses`): o método otimiza o que a tela mostra. Na rolagem
    /// mensal (pedido a cada 1–3 meses) horizontes de 3–6 meses foram os melhores; 12 fica míope no fim
    /// do horizonte (planeja zerar o saldo no mês 12 e não reage antes).
    pub horizonte_otimizacao_meses: u32,
    /// Personalizado: horizonte de cada usina = meses até o re-rateio agendado, o primeiro mês em
    /// [mín, máx] em que refazer o rateio com os saldos UC a UC projetados ganha ≥ limiar R$/mês
    /// (arrependimento de manter). false = horizonte fixo para todas.
    pub horizonte_por_usina: bool,
    pub horizonte_min_meses: u32,
    pub horizonte_max_meses: u32,
    /// Re-rateio por arrependimento: refaz quando o ganho de re-otimizar (com os saldos UC a UC
    /// projetados) passa de máx(este valor, `ganho_minimo_rerateio_pct` × valor mensal do crédito
    /// da usina) R$/mês.
    pub ganho_minimo_rerateio_rs_mes: f64,
    /// Fração do valor mensal do crédito da usina (injeção média × tarifa média das UCs); 0 = só o
    /// valor absoluto. Padrão R$ 300 e 0%: joelho da fronteira R$ × pedidos na rolagem de 24 meses
    /// (1% e acima pedem menos, mas pagam mais que o horizonte por saldo agregado).
    pub ganho_minimo_rerateio_pct: f64,
    /// Calcular a agenda de re-rateio (curva de ganho, meses para zerar) também na Fórmula clássica e
    /// no Otimizado. false = só no Personalizado (os % deles não dependem da agenda): a tela desliga
    /// nos métodos que só aparecem na comparação, para o cálculo ficar rápido.
    pub agenda_rerateio: bool,
}

/// Classico = fórmula da planilha (N = M/ΣM).
/// Otimizado = water-filling: cobre a demanda M de todas; se sobrar crédito, distribui só para
/// quem ainda tem consumo descoberto (H − M), limitado a H. Minimiza crédito parado.
/// Personalizado = percentual por UC que minimiza o R$ pago à distribuidora no horizonte (consumo
/// sazonal por UC, injeção mês a mês, saldo e tarifa de cada UC); ótimo exato no reticulado de 0,01%
/// (ver `personalizado.rs`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Metodo {
    Classico,
    Otimizado,
    Personalizado,
}

impl Params {
    /// Limite de carga da usina de performance baixa: a carga mínima mais a folga.
    pub fn teto_performance_baixa(&self) -> f64 {
        self.carga_minima + self.folga_performance_baixa.max(0.0)
    }
}

impl Default for Params {
    fn default() -> Self {
        Params {
            carga_minima: 0.90,
            carga_alvo_max: 1.00,
            performance_minima: 0.80,
            folga_performance_baixa: 0.0,
            saldo_meses_max: 12.0,
            uso_saldo_mensal: 0.30,
            piso_demanda: 0.10,
            pct_minimo: 0.01,
            horizonte_meses: 6,
            validade_credito_meses: 60.0,
            metodo: Metodo::Personalizado,
            prioridade_estavel: false,
            cv_estavel: 0.25,
            meses_ate_vigencia: 1,
            reincluir_saldo_meses: 3.0,
            horizonte_otimizacao_meses: 0,
            horizonte_por_usina: true,
            horizonte_min_meses: 3,
            horizonte_max_meses: 12,
            ganho_minimo_rerateio_rs_mes: 300.0,
            ganho_minimo_rerateio_pct: 0.0,
            agenda_rerateio: true,
        }
    }
}

// ---------------------------------------------------------------- saída

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Acao {
    Incluir,
    Manter,
    Zerar,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Motivo {
    /// Permanece na usina.
    Permanece,
    /// UC nova da base de faturas, sem saldo.
    NovaSemSaldo,
    /// Listada na base com 0% e reincluída (sem saldo).
    Reativada,
    /// Veio de outra usina da mesma concessão (liberada por performance).
    Realocada,
    SaldoAcimaLimite,
    SemConsumoCompensavel,
    Desativada,
    SemFatura,
    OutraDistribuidora,
    /// Estava em duas usinas; fica só na outra.
    Duplicidade,
    /// Liberada: usina com performance < mínimo e carga acima do teto.
    LiberadaPerformance,
    /// Excedente sem saldo de usina acima de max(carga mínima, injetada), transferido para outra
    /// usina da empresa da mesma concessão abaixo da carga mínima.
    TransferidaExcedente,
    /// Travada em zero por regra do mês.
    FixaZero,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Linha {
    pub usina_id: String,
    pub instalacao: String,
    pub apelido: String,
    pub distribuidora: String,
    pub saldo_kwh: f64,
    pub compensavel_kwh_mes: f64,
    /// Meses de consumo cobertos pelo saldo.
    pub meses_saldo: f64,
    /// Coluna L: consumo mensal coberto pelo próprio saldo.
    pub uso_saldo_kwh: f64,
    /// Coluna M: demanda de crédito novo.
    pub demanda_kwh: f64,
    pub pct_atual: f64,
    pub pct_novo: f64,
    pub acao: Acao,
    pub motivo: Motivo,
    /// Texto pronto para a coluna Motivo da planilha.
    pub motivo_texto: String,
    /// Crédito novo mensal previsto (pct_novo × injetada).
    pub credito_novo_kwh: f64,
    pub tarifa_rs_kwh: f64,
    /// Meses (a partir da vigência) até o saldo planejado da UC chegar a ~0 (≤ 1% do saldo ou
    /// ≤ 1 kWh); None se não tinha saldo ou não zera até `horizonte_max_meses`.
    #[serde(default)]
    pub meses_para_zerar: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UsinaResultado {
    pub id: String,
    pub nome: String,
    pub distribuidora: String,
    pub contratada_kwh_mes: f64,
    pub gerada_media_kwh: f64,
    pub injetada_media_kwh: f64,
    pub injetada_proxy: bool,
    pub periodo_media: String,
    pub performance: f64,
    pub abaixo_performance: bool,
    /// Σ compensável das UCs com rateio > 0 ÷ contratada.
    pub carga_atual: f64,
    pub carga_nova: f64,
    pub compensavel_atual_kwh: f64,
    pub compensavel_novo_kwh: f64,
    pub saldo_atual_kwh: f64,
    pub saldo_novo_kwh: f64,
    pub ucs_atual: usize,
    pub ucs_novo: usize,
    pub incluidas: usize,
    pub mantidas: usize,
    pub zeradas: usize,
    pub realocadas_entrada: usize,
    pub liberadas: usize,
    pub soma_pct_atual: f64,
    pub soma_pct_novo: f64,
    pub alertas: Vec<String>,
    /// Meses (a partir da vigência) até o saldo somado das UCs da usina ficar ≤ 1 mês de consumo
    /// com o novo rateio; None = não zera até `horizonte_max_meses`.
    pub meses_para_zerar: Option<u32>,
    /// Horizonte do plano (meses a partir da vigência).
    pub horizonte_meses: u32,
    /// Competência (AAAA-MM) do próximo pedido de rateio = competência + horizonte: com
    /// `meses_ate_vigencia`, a lista desse pedido entra no primeiro mês depois do plano.
    pub proximo_rateio: String,
    /// Saldo planejado somado das UCs da usina no fim de cada mês, do 1º mês de vigência ao fim do
    /// horizonte: referência do acompanhamento do desvio.
    pub saldo_planejado_kwh: Vec<f64>,
    /// Ganho de refazer o rateio no mês k (k = 1..máx), R$/mês: custo de manter os % nos meses
    /// seguintes − custo re-otimizando com os saldos UC a UC projetados. Curva de quando refazer.
    pub ganho_rerateio_rs_mes: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PontoProjecao {
    pub mes: String,
    pub saldo_atual_kwh: f64,
    pub saldo_novo_kwh: f64,
    /// Crédito que sobrou no mês (vira saldo parado) em cada cenário.
    pub sobra_atual_kwh: f64,
    pub sobra_novo_kwh: f64,
    /// Consumo compensável que ficou sem crédito (pago à distribuidora).
    pub descoberto_atual_kwh: f64,
    pub descoberto_novo_kwh: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Projecao {
    /// "TOTAL", nome da distribuidora ou id da usina.
    pub escopo: String,
    pub abertura_atual_kwh: f64,
    pub abertura_novo_kwh: f64,
    pub pontos: Vec<PontoProjecao>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Concessao {
    pub distribuidora: String,
    pub usinas: usize,
    pub contratada_kwh_mes: f64,
    pub injetada_kwh_mes: f64,
    pub compensavel_atual_kwh: f64,
    pub compensavel_novo_kwh: f64,
    pub carga_atual: f64,
    pub carga_nova: f64,
    pub saldo_atual_kwh: f64,
    pub saidas_saldo_kwh: f64,
    pub entradas_saldo_kwh: f64,
    pub saldo_abertura_novo_kwh: f64,
    pub novas_disponiveis: usize,
    pub novas_alocadas: usize,
    pub liberadas_sem_destino: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Severidade {
    Ok,
    Alerta,
    Erro,
    Info,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Validacao {
    pub codigo: String,
    pub descricao: String,
    pub severidade: Severidade,
    pub detalhe: String,
    /// Fundamento (regra de negócio ou norma).
    pub fonte: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Kpis {
    pub usinas: usize,
    pub ucs_atual: usize,
    pub ucs_novo: usize,
    pub incluidas: usize,
    pub zeradas: usize,
    pub realocadas: usize,
    pub contratada_kwh_mes: f64,
    pub injetada_kwh_mes: f64,
    pub carga_atual: f64,
    pub carga_nova: f64,
    pub saldo_atual_kwh: f64,
    pub saldo_fim_atual_kwh: f64,
    pub saldo_fim_novo_kwh: f64,
    /// Crédito que vira saldo parado no horizonte.
    pub sobra_atual_kwh: f64,
    pub sobra_novo_kwh: f64,
    /// Consumo pago à distribuidora por falta de crédito no horizonte.
    pub descoberto_atual_kwh: f64,
    pub descoberto_novo_kwh: f64,
    /// Saldo final no mesmo universo de UCs (inclui as retiradas, que consomem o próprio saldo).
    pub saldo_fim_universo_atual_kwh: f64,
    pub saldo_fim_universo_novo_kwh: f64,
    /// Saldo das UCs que saem do rateio (continua nelas).
    pub saldo_saida_kwh: f64,
    /// Eficiência = crédito compensado ÷ crédito gerado (horizonte).
    pub eficiencia_atual: f64,
    pub eficiencia_nova: f64,
    /// Valor (R$) do crédito parado convertido em desconto no horizonte (mesmo universo de UCs).
    /// Não é economia nova: é saldo usado antes, em vez de ficar parado (e sujeito à validade).
    pub saldo_convertido_rs: f64,
    pub usinas_abaixo_carga: usize,
    pub usinas_abaixo_performance: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Resultado {
    pub competencia: String,
    pub params: Params,
    pub kpis: Kpis,
    pub usinas: Vec<UsinaResultado>,
    pub linhas: Vec<Linha>,
    /// UCs novas que não couberam em nenhuma usina (disponíveis para outros projetos).
    pub novas_nao_alocadas: Vec<Linha>,
    pub concessoes: Vec<Concessao>,
    pub projecoes: Vec<Projecao>,
    pub validacoes: Vec<Validacao>,
    /// Linhas com rateio > 0 apontando para usina não cadastrada.
    pub orfas: Vec<String>,
    /// Comparação em R$ no histórico real de consumo (só quando as UCs trazem histórico).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backtest: Option<Backtest>,
}

/// Rateio aplicado ao consumo real de cada mês do histórico: quanto do crédito do mês virou economia
/// (compensado na hora) e quanto sobrou (vira saldo parado). Mesma injetada nos dois lados.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CenarioBacktest {
    /// Crédito do mês compensado no consumo do próprio mês (média dos meses), kWh/mês.
    pub aproveitado_kwh_mes: f64,
    /// Crédito do mês que sobrou e virou saldo (média), kWh/mês.
    pub sobra_kwh_mes: f64,
    /// Aproveitado valorado pela tarifa da UC (média), R$/mês.
    pub economia_rs_mes: f64,
    /// Pior mês do histórico, R$.
    pub economia_rs_pior_mes: f64,
    /// Economia de cada mês, R$ (mais antigo primeiro).
    pub economia_rs_por_mes: Vec<f64>,
    /// Parcela do crédito que vai para UCs de consumo estável.
    pub credito_em_estaveis: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Backtest {
    /// Meses do histórico usados.
    pub meses: usize,
    /// UCs com histórico suficiente para medir a estabilidade.
    pub ucs_com_historico: usize,
    pub ucs_estaveis: usize,
    pub atual: CenarioBacktest,
    pub novo: CenarioBacktest,
}

/// Tolerância da carga mínima (fração): o rateio tem 2 casas, então uma usina ajustada para 90% pode ficar em
/// 89,95–89,99%. Abaixo de (mínimo − 0,05 p.p.) conta como abaixo do mínimo, igual na tela, no PDF e na validação.
pub const TOL_CARGA: f64 = 0.0005;
