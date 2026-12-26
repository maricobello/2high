//! Método Personalizado: percentual de rateio por UC que minimiza, no horizonte, o custo pago à
//! distribuidora (consumo descoberto × tarifa da UC), com consumo sazonal por UC e injeção mês a mês.
//!
//! # Modelo (um problema por usina; a UC está numa usina só)
//!
//! Variáveis: `p_i` (fração da injeção da usina para a UC i), `Σ p_i = 1`, `p_i ≥ p_min`, em múltiplos
//! de 0,01% (o que a distribuidora aceita). Para cada UC e mês m do horizonte (a partir da vigência):
//!
//! ```text
//! c_im = p_i · I_m                       crédito do mês (I_m = injeção prevista da usina)
//! c_im + u_im + d_im − s_im = h_im        consumo compensável h (perfil sazonal da UC)
//! S_im = S_i,m−1 − u_im + s_im,  u_im ≤ S_i,m−1,  tudo ≥ 0
//! min Σ_i Σ_m t_i·d_im  (+ termos de desempate muito menores, ver abaixo)
//! ```
//!
//! Para `p` fixo, o LP interno (u, d, s, S) é resolvido exatamente pela simulação do SCEE
//! (crédito do mês primeiro, depois saldo, o resto é descoberto): com tarifa constante no tempo e
//! sem vencimento dentro do horizonte, usar o saldo o quanto antes nunca piora (reflexão de
//! Skorokhod). O descoberto acumulado tem forma fechada:
//!
//! ```text
//! D_i(p) = max(0, max_k Σ_{m≤k} (h_im − p·I_m) − S_i0)
//! ```
//!
//! máximo de funções afins de `p` ⇒ convexa, linear por partes e não crescente. O problema reduzido
//! é `min Σ_i f_i(p_i)` com `f_i` convexa e separável sob `Σ p_i = 1`: alocação de recurso convexa
//! separável. Restrita ao reticulado de 0,01%, cada `f_i` fica discretamente convexa (incrementos
//! não decrescentes), e o guloso marginal (dar cada fatia de 0,01% à UC de menor custo incremental,
//! fila de prioridade) é ÓTIMO EXATO para o problema discreto (Gross 1956; Fox 1966; Ibaraki–Katoh).
//! Trechos planos (saldo cobre o horizonte, ou crédito já sobra) não quebram a convexidade: só criam
//! empates, resolvidos pelos termos secundários (também convexos), em ordem lexicográfica de peso:
//!
//! 1. `t_i · D_i` — R$ pago à distribuidora (objetivo principal), mais
//!    `t_i · PESO_ANTECIPACAO · Σ_m w_m d_im`, `w_m` de 1 (1º mês) a 0 (último): com o mesmo R$, o
//!    descoberto fica para depois (o saldo antigo é consumido antes e o próximo pedido corrige);
//! 2. `PESO_SALDO_EXCESSO · max(0, S_i,fim − COLCHAO_MESES·H_i)` — crédito que fica parado acima de
//!    um mês de consumo no fim do horizonte (só pesa quando há crédito de sobra);
//! 3. `PESO_SOBRA · Σ_m max(0, c_im − h_im)` — crédito do mês que vira saldo (eficiência do mês);
//! 4. `γ · (p_i − r_i)² / r_i` — desempate: entre soluções de mesmo custo, a mais próxima da
//!    referência proporcional à necessidade do horizonte (Σ h − saldo), como na planilha.
//!
//! Como Σ crédito é fixo, o saldo final total = saldo inicial + crédito − consumo + Σ descoberto:
//! minimizar o descoberto já consome o saldo antigo ao máximo; os termos 2–4 só decidem onde fica o
//! crédito que inevitavelmente sobra.
//!
//! Horizonte: o padrão é o mesmo da projeção (6 meses). Numa rolagem mensal de 24 meses (o rateio
//! refeito a cada pedido com os saldos novos, erro de previsão de ±20%), 3–6 meses ganharam de 12:
//! com 12 o plano espalha o consumo do saldo até o fim do horizonte e fica míope (ver o teste
//! `rolagem_mensal_nas_bases_demo`).
//!
//! Re-rateio por usina (padrão): o plano de cada usina vale até o primeiro mês k ≥ mínimo em que
//! refazer o rateio, com o saldo de CADA UC projetado em k, economiza ≥ limiar R$/mês nos meses
//! seguintes (arrependimento de manter os %, `curva_ganho`). O saldo agregado esconde a UC que zera
//! cedo e passa a pagar enquanto outra ainda tem muito saldo; o arrependimento UC a UC não.

use std::cmp::{Ordering, Reverse};
use std::collections::{BTreeMap, BinaryHeap};

use crate::engine::Ctx;
use crate::model::*;
use crate::projecao::RefTarifa;

const EPS: f64 = 1e-9;
/// Centésimos de ponto percentual em 100,00%.
pub const UNIDADES: i64 = 10_000;
/// Peso (fração da tarifa) do descoberto antecipado: entre soluções de mesmo R$ no horizonte, prefere
/// o descoberto mais tarde (o saldo antigo é usado primeiro e o próximo ciclo ainda pode corrigir).
/// Pesos decrescentes no tempo mantêm a convexidade (soma de Abel: Σ w_m d_m = Σ (w_m − w_m+1) L_m + w_N L_N,
/// com L_m = descoberto acumulado, convexo).
pub const PESO_ANTECIPACAO: f64 = 1e-3;
/// R$/kWh de crédito que vira saldo no mês (desempate; ≪ qualquer tarifa).
pub const PESO_SOBRA: f64 = 1e-5;
/// R$/kWh de saldo final acima do colchão (desempate; ≪ tarifa, ≫ PESO_SOBRA).
pub const PESO_SALDO_EXCESSO: f64 = 1e-4;
/// Saldo final tolerado sem penalidade, em meses de consumo médio.
pub const COLCHAO_MESES: f64 = 1.0;
/// Peso relativo do desempate quadrático (× tarifa média × Σ injeção do horizonte).
pub const PESO_DESEMPATE: f64 = 1e-8;
/// Credibilidade do índice sazonal: Z = k / (k + K), k = anos observados do mesmo mês.
pub const CREDIBILIDADE_K: f64 = 0.5;
/// Faixa do índice sazonal (proteção contra fatura acumulada/parcial).
const INDICE_MAX: f64 = 3.0;

/// Dados de uma UC para a otimização (meses do horizonte de otimização, já depois da vigência).
#[derive(Debug, Clone)]
pub struct UcOtim {
    /// R$/kWh pago à distribuidora pelo consumo descoberto.
    pub tarifa: f64,
    /// Saldo no início da vigência do novo rateio, kWh.
    pub saldo: f64,
    /// Consumo compensável previsto mês a mês (mesmo tamanho da injeção).
    pub consumo: Vec<f64>,
    /// Consumo compensável médio (H), base do colchão de saldo.
    pub h_media: f64,
}

/// Resultado da simulação de uma UC num cenário.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Sim {
    pub descoberto: f64,
    pub sobra: f64,
    pub saldo_fim: f64,
    pub compensado: f64,
}

/// Um mês do SCEE (mesma regra da projeção): crédito do mês primeiro, depois saldo, resto descoberto.
#[inline]
fn passo(saldo: &mut f64, credito: f64, h: f64, s: &mut Sim) {
    let need = h - credito;
    if need > 0.0 {
        let uso = saldo.min(need);
        *saldo -= uso;
        s.descoberto += need - uso;
        s.compensado += credito + uso;
    } else {
        *saldo -= need;
        s.sobra -= need;
        s.compensado += h;
    }
}

/// Simula a UC com crédito `credito[m]` e consumo `consumo[m]` a partir de `saldo`.
pub fn simular(saldo: f64, consumo: &[f64], credito: impl Iterator<Item = f64>) -> Sim {
    let mut s = Sim::default();
    let mut g = saldo.max(0.0);
    for (h, c) in consumo.iter().zip(credito) {
        passo(&mut g, c, *h, &mut s);
    }
    s.saldo_fim = g;
    s
}

/// Consumo compensável previsto da UC nos meses `meses` do horizonte (0 = mês seguinte à competência).
///
/// O histórico vem do mais antigo ao mais recente e termina na competência. Para cada mês previsto,
/// índice sazonal = média dos meses de mesmo calendário no histórico ÷ média do histórico, com
/// credibilidade Z = k/(k+K) (um ano só de observação puxa o índice para 1); sem o mesmo mês no
/// histórico, ou com menos de 4 meses de fatura, vale a média H.
pub fn perfil_consumo(uc: &Uc, meses: std::ops::Range<usize>) -> Vec<f64> {
    let h = uc.compensavel_kwh_mes.max(0.0);
    let hist = &uc.historico_compensavel_kwh;
    let valido = |v: &Option<f64>| v.filter(|x| x.is_finite() && *x >= 0.0);
    let validos: Vec<f64> = hist.iter().filter_map(valido).collect();
    let media = if validos.is_empty() { 0.0 } else { validos.iter().sum::<f64>() / validos.len() as f64 };
    if validos.len() < MESES_MIN_ESTABILIDADE || media <= EPS {
        return meses.map(|_| h).collect();
    }
    let l = hist.len() as i64;
    meses
        .map(|t| {
            // deslocamento do mês previsto em relação à competência: t + 1; do histórico j: j − (L − 1)
            let alvo = t as i64 + 1;
            let mesmos: Vec<f64> = (0..l)
                .filter(|&j| (alvo - (j - (l - 1))).rem_euclid(12) == 0)
                .filter_map(|j| valido(&hist[j as usize]))
                .collect();
            if mesmos.is_empty() {
                return h;
            }
            let k = mesmos.len() as f64;
            let indice = (mesmos.iter().sum::<f64>() / k / media).clamp(0.0, INDICE_MAX);
            let z = k / (k + CREDIBILIDADE_K);
            h * (1.0 + z * (indice - 1.0))
        })
        .collect()
}

/// Por instalação, a linha com mais meses de histórico (a mesma UC em duas usinas tem um consumo só).
pub fn uc_por_instalacao(ucs: &[Uc]) -> BTreeMap<&str, &Uc> {
    let mut m: BTreeMap<&str, &Uc> = BTreeMap::new();
    for u in ucs {
        let n = u.historico_compensavel_kwh.iter().flatten().count();
        match m.get(u.instalacao.as_str()) {
            Some(a) if a.historico_compensavel_kwh.iter().flatten().count() >= n => {}
            _ => {
                m.insert(u.instalacao.as_str(), u);
            }
        }
    }
    m
}

/// Crédito do rateio atual por instalação nos meses `0..n` (antes da vigência a distribuidora ainda
/// aplica a lista atual). Rateio atual acima de 100% na usina é reduzido a 100%, como na projeção.
pub fn credito_atual(ctx: &Ctx, ucs: &[Uc], n: usize) -> BTreeMap<String, Vec<f64>> {
    let mut soma: BTreeMap<&str, f64> = BTreeMap::new();
    for u in ucs {
        if let Some(id) = u.usina_id.as_deref() {
            *soma.entry(id).or_default() += u.pct_atual.max(0.0);
        }
    }
    let mut m: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    for u in ucs.iter().filter(|u| u.pct_atual > EPS) {
        let Some(us) = u.usina_id.as_deref().and_then(|id| ctx.usinas.iter().find(|x| x.id == id)) else { continue };
        let s = soma.get(us.id.as_str()).copied().unwrap_or(0.0);
        let fator = if s > 100.0 + 1e-6 { 100.0 / s } else { 1.0 };
        let f = u.pct_atual / 100.0 * fator;
        let v = m.entry(u.instalacao.clone()).or_insert_with(|| vec![0.0; n]);
        for (k, x) in v.iter_mut().enumerate() {
            *x += f * ctx.injetada_mes(us, k);
        }
    }
    m
}

/// Custo (objetivo completo, com desempates) de uma UC com `k` centésimos de ponto percentual.
struct Avaliador<'a> {
    inj: &'a [f64],
    gamma: f64,
}

impl Avaliador<'_> {
    fn custo(&self, uc: &UcOtim, r: f64, k: i64) -> f64 {
        let p = k as f64 / UNIDADES as f64;
        // horizonte = meses da injeção (o consumo pode vir mais longo: o zip corta)
        let n = uc.consumo.len().min(self.inj.len());
        let mut s = Sim::default();
        let mut g = uc.saldo.max(0.0);
        // descoberto antecipado: peso extra decrescente no tempo (1 no 1º mês → 0 no último)
        let mut antecipado = 0.0;
        for (m, (h, i)) in uc.consumo.iter().zip(self.inj).enumerate() {
            let antes = s.descoberto;
            passo(&mut g, p * i, *h, &mut s);
            if n > 1 {
                antecipado += (s.descoberto - antes) * (n - 1 - m) as f64 / (n - 1) as f64;
            }
        }
        let excesso = (g - COLCHAO_MESES * uc.h_media).max(0.0);
        uc.tarifa * (s.descoberto + PESO_ANTECIPACAO * antecipado)
            + PESO_SALDO_EXCESSO * excesso
            + PESO_SOBRA * s.sobra
            + self.gamma * (p - r) * (p - r) / r
    }
}

/// Chave de prioridade: menor custo incremental primeiro; empate pela ordem da UC (determinístico).
#[derive(PartialEq)]
struct Chave(f64, usize);
impl Eq for Chave {}
impl PartialOrd for Chave {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Chave {
    fn cmp(&self, o: &Self) -> Ordering {
        self.0.total_cmp(&o.0).then(self.1.cmp(&o.1))
    }
}

/// Percentuais (2 casas, soma 100,00, mínimo `pct_min`) que minimizam o custo da usina.
/// `inj` = injeção prevista de cada mês do horizonte de otimização; `ucs[i].consumo` do mesmo tamanho.
pub fn otimizar(ucs: &[UcOtim], inj: &[f64], pct_min: f64) -> Vec<f64> {
    let n = ucs.len();
    if n == 0 {
        return vec![];
    }
    let minimo: i64 = (pct_min * 100.0).round().max(1.0) as i64;
    if n as i64 * minimo > UNIDADES {
        return crate::engine::arredondar_100(&vec![1.0; n], pct_min);
    }
    // referência do desempate: proporcional à necessidade do horizonte (Σ h − saldo), com piso de
    // 10% do consumo do horizonte para quem o saldo já cobre (r > 0 em todas)
    let ref_bruta: Vec<f64> = ucs
        .iter()
        .map(|u| {
            let tot: f64 = u.consumo.iter().take(inj.len()).sum();
            (tot - u.saldo).max(0.1 * tot).max(EPS)
        })
        .collect();
    let soma_ref: f64 = ref_bruta.iter().sum();
    let r: Vec<f64> = ref_bruta.iter().map(|x| x / soma_ref).collect();
    let tarifa_media = ucs.iter().map(|u| u.tarifa).sum::<f64>() / n as f64;
    let total_inj: f64 = inj.iter().sum();
    let av = Avaliador { inj, gamma: PESO_DESEMPATE * tarifa_media.max(EPS) * total_inj.max(1.0) };

    let mut k = vec![minimo; n];
    let mut atual: Vec<f64> = (0..n).map(|i| av.custo(&ucs[i], r[i], k[i])).collect();
    let mut prox: Vec<f64> = (0..n).map(|i| av.custo(&ucs[i], r[i], k[i] + 1)).collect();
    let mut fila: BinaryHeap<Reverse<Chave>> = (0..n).map(|i| Reverse(Chave(prox[i] - atual[i], i))).collect();
    let mut faltam = UNIDADES - minimo * n as i64;
    while faltam > 0 {
        // atualiza o topo no lugar (uma descida na fila em vez de tirar e pôr de volta); chaves
        // nunca empatam (o índice desempata), então a ordem das escolhas é a mesma
        let mut topo = fila.peek_mut().expect("fila vazia");
        let i = topo.0 .1;
        k[i] += 1;
        faltam -= 1;
        atual[i] = prox[i];
        prox[i] = av.custo(&ucs[i], r[i], k[i] + 1);
        *topo = Reverse(Chave(prox[i] - atual[i], i));
    }
    k.into_iter().map(|u| u as f64 / 100.0).collect()
}

/// Saldo somado das UCs no fim de cada mês do plano (meses de `inj`), com os percentuais `pcts`.
pub fn trajetoria(ucs: &[UcOtim], inj: &[f64], pcts: &[f64]) -> Vec<f64> {
    let mut traj = vec![0.0; inj.len()];
    for (u, pct) in ucs.iter().zip(pcts) {
        let mut g = u.saldo.max(0.0);
        let mut s = Sim::default();
        for (m, (h, i)) in u.consumo.iter().zip(inj).enumerate() {
            passo(&mut g, pct / 100.0 * i, *h, &mut s);
            traj[m] += g;
        }
    }
    traj
}

/// Primeiro mês do plano (1 = primeiro mês de vigência) com o saldo somado ≤ `limiar`.
pub fn meses_para_zerar(traj: &[f64], limiar: f64) -> Option<u32> {
    traj.iter().position(|s| *s <= limiar + EPS).map(|m| m as u32 + 1)
}

/// Plano de uma usina: percentuais, horizonte usado, curva de ganho do re-rateio e saldos planejados.
#[derive(Debug, Clone, Default)]
pub struct PlanoUsina {
    pub pcts: Vec<f64>,
    /// Horizonte do plano = meses até o re-rateio (a partir da vigência).
    pub horizonte: u32,
    /// Meses até o saldo SOMADO das UCs ficar ≤ 1 mês de consumo, até `horizonte_max_meses`.
    pub meses_para_zerar: Option<u32>,
    /// Saldo somado no fim de cada mês do plano (vigência .. vigência + horizonte − 1).
    pub saldo_planejado: Vec<f64>,
    /// Meses até o próximo pedido de rateio (a partir da competência).
    pub meses_proximo_rateio: u32,
    /// Ganho de refazer o rateio no mês k do plano (k = 1..máx), R$/mês: arrependimento de manter.
    pub ganho_rerateio: Vec<f64>,
    /// Limiar usado (R$/mês).
    pub limiar_rs_mes: f64,
    /// Por UC (ordem de `ucs`): meses até o saldo da UC chegar a ~0 (≤ 1% do saldo de referência ou
    /// ≤ 1 kWh); None se não tinha saldo ou não zera até o máximo.
    pub meses_zerar_uc: Vec<Option<u32>>,
    /// UCs com saldo que não zeram até o máximo.
    pub ucs_nao_zeram: usize,
}

/// Limites do horizonte por usina e o horizonte padrão.
pub fn limites(p: &Params) -> (usize, usize, usize) {
    let min = p.horizonte_min_meses.max(1) as usize;
    let max = (p.horizonte_max_meses as usize).max(min);
    (min, max, janela(p).1)
}

/// Meses de consumo e injeção que o plano precisa preparar (depois da vigência): até o máximo e mais
/// a janela de comparação do re-rateio (horizonte padrão).
pub fn meses_plano(p: &Params) -> usize {
    let (_, max, padrao) = limites(p);
    max.max(padrao) + padrao
}

/// R$ pago à distribuidora (tarifa × descoberto) nos meses de `inj`, a partir do saldo de cada UC.
fn custo_rs(ucs: &[UcOtim], saldos: &[f64], consumo_ini: usize, inj: &[f64], pcts: &[f64]) -> f64 {
    let mut rs = 0.0;
    for ((u, s0), pct) in ucs.iter().zip(saldos).zip(pcts) {
        let s = simular(*s0, &u.consumo[consumo_ini..(consumo_ini + inj.len()).min(u.consumo.len())], inj.iter().map(|i| pct / 100.0 * i));
        rs += u.tarifa * s.descoberto;
    }
    rs
}

/// Curva de arrependimento (regret) do plano `pcts`: para k = 1..=`max`, com os saldos POR UC
/// projetados no início do mês k do plano, R$/mês que se deixa de pagar nos `w` meses seguintes ao
/// trocar os percentuais atuais pelos re-otimizados (a lista de um pedido na competência + k vale
/// a partir do mês k do plano). ≥ 0: o re-otimizado é ótimo e manter é uma das opções.
pub fn curva_ganho(ucs: &[UcOtim], inj: &[f64], pcts: &[f64], w: usize, max: usize, pct_min: f64) -> Vec<f64> {
    let mut c = CurvaGanho::nova(ucs, inj, pcts, w, max, pct_min);
    c.seguir(|_, _| false);
    c.pontos
}

/// A curva de `curva_ganho` calculada aos poucos (cada ponto re-otimiza a usina inteira): o ponto
/// fixo do horizonte só precisa dela até o primeiro mês que passa do limiar, e completa no fim.
pub struct CurvaGanho<'a> {
    ucs: &'a [UcOtim],
    inj: &'a [f64],
    pcts: &'a [f64],
    w: usize,
    max: usize,
    pct_min: f64,
    /// saldo de cada UC no início do mês `k` do plano
    saldos: Vec<f64>,
    /// próximo mês a calcular (0 = só avança os saldos)
    k: usize,
    /// pontos já calculados (k = 1..)
    pub pontos: Vec<f64>,
}

impl<'a> CurvaGanho<'a> {
    pub fn nova(ucs: &'a [UcOtim], inj: &'a [f64], pcts: &'a [f64], w: usize, max: usize, pct_min: f64) -> Self {
        let saldos = ucs.iter().map(|u| u.saldo.max(0.0)).collect();
        CurvaGanho { ucs, inj, pcts, w, max, pct_min, saldos, k: 0, pontos: Vec::with_capacity(max) }
    }

    /// Calcula os pontos seguintes até `parar(k, ganho)` ser verdade (k = 1..=máx) ou até o máximo.
    pub fn seguir(&mut self, parar: impl Fn(usize, f64) -> bool) {
        while self.k <= self.max {
            let k = self.k;
            self.k += 1;
            let mut ponto = None;
            if k >= 1 {
                let fim = (k + self.w).min(self.inj.len());
                if fim <= k {
                    self.pontos.push(0.0);
                    if parar(k, 0.0) {
                        return;
                    }
                    continue;
                }
                let janela = &self.inj[k..fim];
                let manter = custo_rs(self.ucs, &self.saldos, k, janela, self.pcts);
                let novos: Vec<UcOtim> = self
                    .ucs
                    .iter()
                    .zip(&self.saldos)
                    .map(|(u, s)| UcOtim { tarifa: u.tarifa, saldo: *s, consumo: u.consumo[k..fim.min(u.consumo.len())].to_vec(), h_media: u.h_media })
                    .collect();
                let reot = otimizar(&novos, janela, self.pct_min);
                let refazer = custo_rs(&novos, &self.saldos, 0, janela, &reot);
                let g = ((manter - refazer) / janela.len() as f64).max(0.0);
                self.pontos.push(g);
                ponto = Some(g);
            }
            // avança um mês do plano com os percentuais atuais
            if k < self.max {
                for ((u, g), pct) in self.ucs.iter().zip(self.saldos.iter_mut()).zip(self.pcts) {
                    let mut s = Sim::default();
                    if let (Some(h), Some(i)) = (u.consumo.get(k), self.inj.get(k)) {
                        passo(g, pct / 100.0 * i, *h, &mut s);
                    }
                }
            }
            if ponto.is_some_and(|g| parar(k, g)) {
                return;
            }
        }
    }
}

/// Limiar do re-rateio (R$/mês): máx(valor absoluto, fração do valor mensal do crédito da usina).
pub fn limiar_rerateio(p: &Params, ucs: &[UcOtim], inj: &[f64]) -> f64 {
    let n = inj.len().max(1) as f64;
    let inj_media = inj.iter().sum::<f64>() / n;
    let tarifa_media = if ucs.is_empty() { 0.0 } else { ucs.iter().map(|u| u.tarifa).sum::<f64>() / ucs.len() as f64 };
    p.ganho_minimo_rerateio_rs_mes.max(p.ganho_minimo_rerateio_pct * inj_media * tarifa_media)
}

/// Monta o plano da usina. `ucs` e `inj` cobrem `meses_plano(p)` meses a partir da vigência;
/// `saldo_ref` = saldo de cada UC na entrada (base do "zerou" por UC).
/// `pcts_fixos` = percentuais já decididos (Clássico/Otimizado: só descreve o plano); None = otimiza.
///
/// Re-rateio por arrependimento (horizonte por usina): o próximo pedido é o primeiro mês k ≥ mínimo
/// em que refazer o rateio com os saldos UC a UC projetados ganha ≥ limiar R$/mês nos meses
/// seguintes (senão, o máximo); os percentuais são otimizados para exatamente esses k meses
/// (ponto fixo: otimiza com H, mede a curva, H ← k, até repetir).
pub fn planejar(p: &Params, ucs: &[UcOtim], inj: &[f64], saldo_ref: &[f64], pcts_fixos: Option<Vec<f64>>) -> PlanoUsina {
    let (min, max, padrao) = limites(p);
    let w = padrao;
    let otim = |h: usize| otimizar(ucs, &inj[..h.min(inj.len())], p.pct_minimo);
    let curva = |pc: &[f64]| curva_ganho(ucs, inj, pc, w, max, p.pct_minimo);
    let limiar = limiar_rerateio(p, ucs, &inj[..padrao.min(inj.len())]);
    let primeiro = |c: &[f64]| (min..=max).find(|&k| c.get(k - 1).is_some_and(|g| *g >= limiar)).unwrap_or(max);
    let (h, pcts, ganho) = match pcts_fixos {
        Some(pc) => {
            let c = curva(&pc);
            let h = if p.horizonte_por_usina { primeiro(&c) } else { padrao };
            (h, pc, c)
        }
        None if p.horizonte_por_usina => {
            // ponto fixo: otimiza com H, mede a curva só até o primeiro mês que passa do limiar
            // (é o que decide o próximo H) e, na volta final, completa a curva
            let atinge = |k: usize, g: f64| k >= min && g >= limiar;
            let mut h = padrao.clamp(min, max);
            let mut vistos = vec![h];
            loop {
                let pc = otim(h);
                let mut cg = CurvaGanho::nova(ucs, inj, &pc, w, max, p.pct_minimo);
                cg.seguir(atinge);
                let k = primeiro(&cg.pontos);
                if k == h || vistos.contains(&k) {
                    cg.seguir(|_, _| false);
                    let c = std::mem::take(&mut cg.pontos);
                    break (h, pc, c);
                }
                vistos.push(k);
                h = k;
            }
        }
        None => {
            let pc = otim(padrao);
            let c = curva(&pc);
            (padrao, pc, c)
        }
    };
    let limiar_agregado: f64 = ucs.iter().map(|u| u.h_media).sum();
    let meses_max = max.max(h).min(inj.len());
    let traj_max = trajetoria(ucs, &inj[..meses_max], &pcts);
    let mz = meses_para_zerar(&traj_max[..max.min(traj_max.len())], limiar_agregado);
    // por UC: primeiro mês com saldo ≤ máx(1% do saldo de referência, 1 kWh)
    let meses_zerar_uc: Vec<Option<u32>> = ucs
        .iter()
        .zip(saldo_ref)
        .zip(&pcts)
        .map(|((u, s_ref), pct)| {
            if *s_ref <= EPS {
                return None;
            }
            let lim = (0.01 * s_ref).max(1.0);
            let mut g = u.saldo.max(0.0);
            let mut s = Sim::default();
            for (m, i) in inj.iter().take(max).enumerate() {
                passo(&mut g, pct / 100.0 * i, u.consumo.get(m).copied().unwrap_or(0.0), &mut s);
                if g <= lim {
                    return Some(m as u32 + 1);
                }
            }
            None
        })
        .collect();
    let ucs_nao_zeram = saldo_ref.iter().zip(&meses_zerar_uc).filter(|(s, m)| **s > EPS && m.is_none()).count();
    PlanoUsina {
        pcts,
        horizonte: h as u32,
        meses_para_zerar: mz,
        saldo_planejado: traj_max[..h.min(traj_max.len())].to_vec(),
        meses_proximo_rateio: h as u32,
        ganho_rerateio: ganho,
        limiar_rs_mes: limiar,
        meses_zerar_uc,
        ucs_nao_zeram,
    }
}

/// Competência AAAA-MM somada de `k` meses.
pub fn competencia_mais(c: &str, k: i64) -> String {
    let (a, m) = c
        .split_once('-')
        .and_then(|(a, m)| Some((a.parse::<i64>().ok()?, m.parse::<i64>().ok()?)))
        .unwrap_or((2026, 12));
    let t = a * 12 + (m - 1) + k;
    format!("{}-{:02}", t.div_euclid(12), t.rem_euclid(12) + 1)
}

/// Meses do horizonte de otimização e da vigência.
pub fn janela(p: &Params) -> (usize, usize) {
    let vig = p.meses_ate_vigencia as usize;
    let n = if p.horizonte_otimizacao_meses == 0 { p.horizonte_meses } else { p.horizonte_otimizacao_meses }.max(1) as usize;
    (vig, n)
}

/// Monta a UC para a otimização: perfil sazonal, saldo levado até a vigência com o rateio atual.
pub fn preparar(
    p: &Params,
    uc: &Uc,
    hist: Option<&Uc>,
    tarifa: f64,
    credito_pre: Option<&Vec<f64>>,
) -> UcOtim {
    preparar_meses(p, uc, hist, tarifa, credito_pre, janela(p).1)
}

/// Como `preparar`, com `n` meses de consumo depois da vigência.
pub fn preparar_meses(
    p: &Params,
    uc: &Uc,
    hist: Option<&Uc>,
    tarifa: f64,
    credito_pre: Option<&Vec<f64>>,
    n: usize,
) -> UcOtim {
    let vig = janela(p).0;
    let base = match hist {
        Some(h) => Uc { compensavel_kwh_mes: uc.compensavel_kwh_mes, ..h.clone() },
        None => uc.clone(),
    };
    let perfil = perfil_consumo(&base, 0..vig + n);
    let pre = simular(uc.saldo_kwh.max(0.0), &perfil[..vig], (0..vig).map(|k| credito_pre.and_then(|v| v.get(k)).copied().unwrap_or(0.0)));
    UcOtim { tarifa, saldo: pre.saldo_fim, consumo: perfil[vig..].to_vec(), h_media: uc.compensavel_kwh_mes.max(0.0) }
}

/// Avaliação de um resultado (qualquer método) no modelo do Personalizado: consumo sazonal por UC,
/// injeção mês a mês, rateio atual até a vigência e o novo depois, nos meses `0..vigência+horizonte`.
/// Universo: UCs com rateio novo > 0 (o mesmo nos três métodos, que só diferem no passo 6).
#[derive(Debug, Clone, Copy, Default)]
pub struct Avaliacao {
    pub descoberto_kwh: f64,
    pub descoberto_rs: f64,
    pub sobra_kwh: f64,
    pub saldo_inicio_kwh: f64,
    pub saldo_fim_kwh: f64,
    pub credito_kwh: f64,
    /// 1 − sobra ÷ crédito.
    pub eficiencia: f64,
}

pub fn avaliar(e: &Entrada, r: &Resultado) -> Avaliacao {
    avaliar_meses(e, r, janela(&e.params).1)
}

/// Como `avaliar`, com `n` meses depois da vigência.
pub fn avaliar_meses(e: &Entrada, r: &Resultado, n: usize) -> Avaliacao {
    let ctx = Ctx { p: &e.params, usinas: &e.usinas };
    let vig = janela(&e.params).0;
    let tm = vig + n;
    let refs = RefTarifa::de(&ctx, &r.linhas);
    let dist: BTreeMap<&str, &str> = e.usinas.iter().map(|u| (u.id.as_str(), u.distribuidora.as_str())).collect();
    let por_inst = uc_por_instalacao(&e.ucs);
    let pre = credito_atual(&ctx, &e.ucs, tm);
    // crédito novo por instalação, mês a mês
    let mut novo: BTreeMap<&str, (Vec<f64>, &Linha)> = BTreeMap::new();
    for l in r.linhas.iter().filter(|l| l.pct_novo > EPS) {
        let Some(us) = e.usinas.iter().find(|u| u.id == l.usina_id) else { continue };
        let v = novo.entry(l.instalacao.as_str()).or_insert_with(|| (vec![0.0; tm], l));
        for (k, x) in v.0.iter_mut().enumerate() {
            *x += l.pct_novo / 100.0 * ctx.injetada_mes(us, k);
        }
    }
    let mut a = Avaliacao::default();
    for (inst, (cred, l)) in novo.iter() {
        let base = por_inst.get(inst).map(|h| Uc { compensavel_kwh_mes: l.compensavel_kwh_mes, ..(*h).clone() });
        let Some(base) = base else { continue };
        let perfil = perfil_consumo(&base, 0..tm);
        let pre_v = pre.get(*inst);
        let credito = (0..tm).map(|k| if k < vig { pre_v.and_then(|v| v.get(k)).copied().unwrap_or(0.0) } else { cred[k] });
        let s = simular(l.saldo_kwh, &perfil, credito.clone());
        let t = refs.tarifa(l.tarifa_rs_kwh, dist.get(l.usina_id.as_str()).copied().unwrap_or(""));
        a.descoberto_kwh += s.descoberto;
        a.descoberto_rs += s.descoberto * t;
        a.sobra_kwh += s.sobra;
        a.saldo_inicio_kwh += l.saldo_kwh;
        a.saldo_fim_kwh += s.saldo_fim;
        a.credito_kwh += credito.sum::<f64>();
    }
    a.eficiencia = if a.credito_kwh > EPS { 1.0 - a.sobra_kwh / a.credito_kwh } else { 0.0 };
    a
}
