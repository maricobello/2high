//! Motor de rateio: regras de permanência, liberação por performance,
//! preenchimento de carga com pool da concessão (best-fit), cálculo L/M/N
//! e arredondamento com soma exata de 100,00%.

use std::collections::{BTreeMap, BTreeSet};

use crate::model::*;
use crate::personalizado;
use crate::projecao;
use crate::validacao;

const EPS: f64 = 1e-9;

/// Nome canônico da distribuidora: caixa-alta, só letras e números ("Enel-SP" = "ENEL SP").
pub(crate) fn norm(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(|c| c.to_uppercase()).collect()
}

/// Índices (em `pesos`) a liberar: maior soma possível sem passar de `folga` (kWh).
/// Programação dinâmica com bitset em unidades inteiras (pesos arredondados para cima, então a
/// soma real nunca passa da folga); o que sobrar de folga é completado pelo guloso.
/// Acima de 4.000 candidatas usa só o guloso (maiores primeiro).
pub(crate) fn escolher_liberacao(pesos: &[f64], folga: f64) -> Vec<usize> {
    let n = pesos.len();
    if n == 0 || folga <= EPS {
        return vec![];
    }
    let guloso = |livres: &mut f64, ja: &mut Vec<bool>| {
        let mut idx: Vec<usize> = (0..n).filter(|&i| !ja[i]).collect();
        idx.sort_by(|&a, &b| pesos[b].partial_cmp(&pesos[a]).unwrap().then(a.cmp(&b)));
        for i in idx {
            if pesos[i] > EPS && pesos[i] <= *livres + EPS {
                *livres -= pesos[i];
                ja[i] = true;
            }
        }
    };
    let mut ja = vec![false; n];
    let mut livres = folga;
    if n <= 4_000 {
        const CAIXAS: f64 = 20_000.0;
        let unid = (folga / CAIXAS).max(1.0);
        let cap = (folga / unid).floor() as usize;
        let w: Vec<usize> = pesos.iter().map(|&x| (x / unid - 1e-9).ceil().max(0.0) as usize).collect();
        let palavras = cap / 64 + 1;
        // alcancavel[i] = somas possíveis usando os i primeiros itens
        let mut linhas: Vec<Vec<u64>> = Vec::with_capacity(n + 1);
        let mut atual = vec![0u64; palavras];
        atual[0] = 1;
        linhas.push(atual.clone());
        for &wi in &w {
            let mut prox = atual.clone();
            if wi > 0 && wi <= cap {
                let (q, r) = (wi / 64, wi % 64);
                for j in (0..palavras).rev() {
                    let mut v = 0u64;
                    if j >= q {
                        v = atual[j - q] << r;
                        if r > 0 && j > q {
                            v |= atual[j - q - 1] >> (64 - r);
                        }
                    }
                    prox[j] |= v;
                }
            }
            let resto = cap % 64;
            prox[palavras - 1] &= if resto == 63 { u64::MAX } else { (1u64 << (resto + 1)) - 1 };
            linhas.push(prox.clone());
            atual = prox;
        }
        let tem = |l: &Vec<u64>, s: usize| (l[s / 64] >> (s % 64)) & 1 == 1;
        let mut soma = (0..=cap).rev().find(|&s| tem(&linhas[n], s)).unwrap_or(0);
        for i in (0..n).rev() {
            if soma == 0 {
                break;
            }
            // o item i entrou se a soma não era alcançável sem ele
            if !tem(&linhas[i], soma) && w[i] <= soma && tem(&linhas[i], soma - w[i]) {
                ja[i] = true;
                livres -= pesos[i];
                soma -= w[i];
            }
        }
    }
    guloso(&mut livres, &mut ja);
    (0..n).filter(|&i| ja[i]).collect()
}

/// Chave da área de concessão da usina. Sem distribuidora informada, a usina fica sozinha
/// (não recebe nem cede UCs para outra usina: sem a concessão não dá para garantir a regra).
fn concessao(u: &Usina) -> String {
    let d = norm(&u.distribuidora);
    if d.is_empty() { format!("?{}", u.id) } else { d }
}

/// Mesma distribuidora? UC ou usina sem distribuidora informada é aceita (não dá para conferir:
/// a V18 sinaliza); grafias diferentes do mesmo nome contam como a mesma ("Enel-SP" = "ENEL SP").
pub(crate) fn mesma_distribuidora(uc: &str, usina: &str) -> bool {
    let (a, b) = (norm(uc), norm(usina));
    a.is_empty() || b.is_empty() || a == b
}

/// Quem cada usina pode atender, pelo titular (CNPJ raiz). Sem o CNPJ de um dos lados não dá para conferir: atende.
struct Titulares {
    /// Dona de usina compartilhada ou EMUC → titulares das UCs que as usinas dela já atendem.
    socios: BTreeMap<String, BTreeSet<String>>,
}

impl Titulares {
    fn de(e: &Entrada) -> Self {
        let dona: BTreeMap<&str, &str> =
            e.usinas.iter().filter(|u| u.compartilha()).map(|u| (u.id.as_str(), u.titular_cnpj_raiz.trim())).collect();
        let mut socios: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for uc in e.ucs.iter().filter(|u| !u.titular_cnpj_raiz.trim().is_empty()) {
            if let Some(d) = uc.usina_id.as_deref().and_then(|id| dona.get(id)) {
                socios.entry(d.to_string()).or_default().insert(uc.titular_cnpj_raiz.trim().to_string());
            }
        }
        Titulares { socios }
    }

    /// No autoconsumo remoto, só o titular da usina. Na geração compartilhada e no EMUC (Lei 14.300/2022, art. 1º), também
    /// quem as usinas da mesma dona já atendem: os outros não são do consórcio.
    fn atende(&self, usina: &Usina, titular: &str) -> bool {
        let (dona, t) = (usina.titular_cnpj_raiz.trim(), titular.trim());
        dona.is_empty() || t.is_empty() || t == dona || (usina.compartilha() && self.socios.get(dona).is_none_or(|s| s.contains(t)))
    }
}

#[derive(Debug, Clone)]
struct Membro {
    uc: Uc,
    pct_atual: f64,
    origem: Origem,
}

#[derive(Debug, Clone, PartialEq)]
enum Origem {
    Permanece,
    Nova,
    Reativada,
    /// Listada com 0% e saldo de até N meses: volta para completar a carga (passo 5c).
    ReativadaComSaldo,
    Realocada { de: String },
}

#[derive(Debug, Clone)]
struct Zerada {
    usina_id: String,
    uc: Uc,
    pct_atual: f64,
    motivo: Motivo,
    texto: String,
}

#[derive(Debug, Clone)]
struct Candidato {
    uc: Uc,
    /// Listada na base com 0% (não veio da base de faturas).
    reativada: bool,
    /// Usina de origem, quando liberada por performance (não volta para ela).
    origem: Option<String>,
}

pub struct Ctx<'a> {
    pub p: &'a Params,
    pub usinas: &'a [Usina],
}

impl<'a> Ctx<'a> {
    /// Injeção do mês k do horizonte (0 = mês seguinte à competência): previsão sazonal quando
    /// houver, senão a média.
    pub fn injetada_mes(&self, u: &Usina, k: usize) -> f64 {
        match u.injetada_prevista_kwh.get(k) {
            Some(v) if v.is_finite() && *v >= 0.0 => *v,
            _ => self.injetada(u),
        }
    }
    pub fn injetada(&self, u: &Usina) -> f64 {
        if u.injetada_media_kwh > EPS {
            u.injetada_media_kwh
        } else {
            u.gerada_media_kwh
        }
    }
    fn usina(&self, id: &str) -> Option<&'a Usina> {
        self.usinas.iter().find(|u| u.id == id)
    }
    fn nome(&self, id: &str) -> String {
        self.usina(id).map(|u| u.nome.clone()).unwrap_or_else(|| id.to_string())
    }
}

/// Ordem do cenário Estável: 0 = consumo estável, 1 = sem histórico, 2 = instável. Sem o cenário, todas iguais
/// (a regra padrão decide sozinha).
pub(crate) fn classe_estabilidade(uc: &Uc, p: &Params) -> u8 {
    if !p.prioridade_estavel {
        return 0;
    }
    match uc.estabilidade() {
        Some(cv) if cv <= p.cv_estavel => 0,
        None => 1,
        _ => 2,
    }
}

/// Gerada ÷ contratada. Sem contrato cadastrado = indefinida (tratada como 1 para não acionar a regra de performance).
fn performance(u: &Usina) -> f64 {
    if u.contratada_kwh_mes > EPS {
        u.gerada_media_kwh / u.contratada_kwh_mes
    } else {
        1.0
    }
}

fn soma_h(m: &[Membro]) -> f64 {
    m.iter().map(|x| x.uc.compensavel_kwh_mes).sum()
}

/// Colunas L (uso do próprio saldo) e M (demanda de crédito novo).
/// L = SE(G>0; SE(carga excede oferta; G×30%; 0); 0)
/// M = 0 se fixa/saldo>12H; senão SE(L>H; H×10%; H−L)
pub fn colunas_lm(saldo: f64, h: f64, carga_excede_oferta: bool, p: &Params) -> (f64, f64) {
    let g = saldo.max(0.0);
    if h <= EPS || g > p.saldo_meses_max * h {
        return (0.0, 0.0);
    }
    let l = if g > EPS && carga_excede_oferta { g * p.uso_saldo_mensal } else { 0.0 };
    let m = if l > h { h * p.piso_demanda } else { h - l };
    (l, m)
}

/// Otimizado: L = uso mensal do próprio saldo (30% do saldo, sem a condição de carga),
/// limitado para que M nunca fique abaixo do piso (H × 10%).
pub fn colunas_lm_otimizado(saldo: f64, h: f64, p: &Params) -> (f64, f64) {
    let g = saldo.max(0.0);
    if h <= EPS || g > p.saldo_meses_max * h {
        return (0.0, 0.0);
    }
    let l = (g * p.uso_saldo_mensal).min(h * (1.0 - p.piso_demanda));
    (l, h - l)
}

/// Distribui `oferta` kWh: se Σdemanda ≥ oferta, proporcional à demanda;
/// senão cobre a demanda e reparte o excedente pela capacidade restante (H − M),
/// sem passar de H; o que ainda sobrar (ΣH < oferta) vai proporcional a H.
pub fn water_filling(demanda: &[f64], h: &[f64], oferta: f64) -> Vec<f64> {
    let sd: f64 = demanda.iter().sum();
    if sd + EPS >= oferta || oferta <= EPS {
        return demanda.to_vec();
    }
    let mut w = demanda.to_vec();
    let mut excedente = oferta - sd;
    // iterativo: reparte pela folga, satura em H
    for _ in 0..50 {
        let folgas: Vec<f64> = w.iter().zip(h).map(|(wi, hi)| (hi - wi).max(0.0)).collect();
        let sf: f64 = folgas.iter().sum();
        if sf <= EPS || excedente <= EPS {
            break;
        }
        let k = (excedente / sf).min(1.0);
        for (wi, f) in w.iter_mut().zip(&folgas) {
            *wi += f * k;
        }
        excedente -= sf * k;
    }
    if excedente > EPS {
        let sh: f64 = h.iter().sum();
        if sh > EPS {
            for (wi, hi) in w.iter_mut().zip(h) {
                *wi += excedente * hi / sh;
            }
        }
    }
    w
}

/// Converte pesos em percentuais com 2 casas, soma exata 100,00 e mínimo `pct_min`
/// (método do maior resto, em centésimos de ponto percentual).
pub fn arredondar_100(pesos: &[f64], pct_min: f64) -> Vec<f64> {
    let n = pesos.len();
    if n == 0 {
        return vec![];
    }
    let total: f64 = pesos.iter().sum();
    let unidades_total: i64 = 10_000; // 100,00% em centésimos
    let minimo: i64 = (pct_min * 100.0).round().max(1.0) as i64;
    if (n as i64) * minimo > unidades_total {
        // mais UCs que centésimos disponíveis: distribuição uniforme possível
        let base = unidades_total / n as i64;
        let mut v = vec![base; n];
        let resto = unidades_total - base * n as i64;
        for x in v.iter_mut().take(resto as usize) {
            *x += 1;
        }
        return v.into_iter().map(|u| u as f64 / 100.0).collect();
    }
    let exatos: Vec<f64> = if total > EPS {
        pesos.iter().map(|w| w / total * unidades_total as f64).collect()
    } else {
        vec![unidades_total as f64 / n as f64; n]
    };
    let mut unidades: Vec<i64> = exatos.iter().map(|x| x.floor() as i64).collect();
    let mut faltam = unidades_total - unidades.iter().sum::<i64>();
    let mut ordem: Vec<usize> = (0..n).collect();
    ordem.sort_by(|&a, &b| {
        let ra = exatos[a] - exatos[a].floor();
        let rb = exatos[b] - exatos[b].floor();
        rb.partial_cmp(&ra).unwrap().then(a.cmp(&b))
    });
    let mut i = 0;
    while faltam > 0 {
        unidades[ordem[i % n]] += 1;
        faltam -= 1;
        i += 1;
    }
    // piso: ninguém que permanece com 0,00%
    loop {
        let Some(k) = (0..n).find(|&k| unidades[k] < minimo) else { break };
        let need = minimo - unidades[k];
        unidades[k] = minimo;
        // retira dos maiores
        let mut tirar = need;
        while tirar > 0 {
            let j = (0..n).filter(|&j| unidades[j] > minimo).max_by_key(|&j| unidades[j]).unwrap();
            unidades[j] -= 1;
            tirar -= 1;
        }
    }
    unidades.into_iter().map(|u| u as f64 / 100.0).collect()
}

/// Número no formato pt-BR com separador de milhar (para textos de motivo/alerta).
pub fn br(v: f64, casas: usize) -> String {
    let s = format!("{:.*}", casas, v.abs());
    let (int, dec) = s.split_once('.').map(|(a, b)| (a.to_string(), Some(b.to_string()))).unwrap_or((s.clone(), None));
    let mut out = String::new();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(c);
    }
    let sinal = if v < 0.0 && v.abs() >= 0.5 * 10f64.powi(-(casas as i32)) { "-" } else { "" };
    match dec {
        Some(d) => format!("{sinal}{out},{d}"),
        None => format!("{sinal}{out}"),
    }
}

/// Chave da instalação para comparar linhas: só os dígitos, sem zeros à esquerda (mesma regra das
/// duplicidades e das faturas); sem dígitos, o texto como veio.
fn chave_instalacao(s: &str) -> String {
    let d: String = s.chars().filter(|c| c.is_ascii_digit()).collect();
    let d = d.trim_start_matches('0');
    if d.is_empty() { if s.chars().any(|c| c.is_ascii_digit()) { "0".into() } else { s.trim().to_string() } } else { d.to_string() }
}

/// Índices das linhas que repetem uma instalação já listada na MESMA usina (2ª ocorrência em diante):
/// cadastro duplicado na base ou linha copiada na planilha. Contam uma vez só (a primeira).
pub fn repetidas_na_usina(ucs: &[Uc]) -> Vec<usize> {
    let mut vistas: BTreeSet<(&str, String)> = BTreeSet::new();
    ucs.iter()
        .enumerate()
        .filter(|(_, u)| u.usina_id.as_deref().is_some_and(|id| !vistas.insert((id, chave_instalacao(&u.instalacao)))))
        .map(|(i, _)| i)
        .collect()
}

pub fn calcular(original: &Entrada) -> Resultado {
    // linha repetida na mesma usina conta uma vez (a primeira) em todo o cálculo; V19 aponta
    let repetidas: BTreeSet<usize> = repetidas_na_usina(&original.ucs).into_iter().collect();
    let limpa;
    let e = if repetidas.is_empty() {
        original
    } else {
        limpa = Entrada {
            ucs: original.ucs.iter().enumerate().filter(|(i, _)| !repetidas.contains(i)).map(|(_, u)| u.clone()).collect(),
            ..original.clone()
        };
        &limpa
    };
    let p = &e.params;
    let ctx = Ctx { p, usinas: &e.usinas };
    let titulares = Titulares::de(e);

    // ---------- 0. normalização
    let mut ucs: Vec<Uc> = e.ucs.clone();
    for u in ucs.iter_mut() {
        // saldo negativo é crédito gravado com sinal ("36,65-" na fatura): vale sem o sinal
        // (não existe saldo devedor em kWh no SCEE)
        u.saldo_kwh = u.saldo_kwh.abs();
        if u.compensavel_kwh_mes < 0.0 {
            u.compensavel_kwh_mes = 0.0;
        }
    }
    // uma UC tem um saldo só: a base às vezes mostra a mesma instalação com saldo 0 numa usina e o
    // saldo real na outra; vale o maior, em todas as linhas dela (senão concessão e projeção divergem)
    let mut saldo_uc: BTreeMap<String, f64> = BTreeMap::new();
    for u in &ucs {
        let s = saldo_uc.entry(u.instalacao.clone()).or_insert(0.0);
        *s = s.max(u.saldo_kwh);
    }
    for u in ucs.iter_mut() {
        u.saldo_kwh = saldo_uc[&u.instalacao];
    }

    // ---------- 1. critérios de zerar, linha a linha (antes da duplicidade)
    let mut membros: BTreeMap<String, Vec<Membro>> =
        e.usinas.iter().map(|u| (u.id.clone(), vec![])).collect();
    let mut zeradas: Vec<Zerada> = vec![];
    let mut pool: BTreeMap<String, Vec<Candidato>> = BTreeMap::new(); // por distribuidora
    let mut ja_alocadas: BTreeSet<String> = BTreeSet::new();
    let mut orfas: Vec<String> = vec![];
    // 0% com saldo de até N meses (passo 5c), por concessão
    let mut pool_saldo: BTreeMap<String, Vec<Uc>> = BTreeMap::new();

    let mut criterio: Vec<Option<(Motivo, String)>> = vec![None; ucs.len()];
    let mut candidata: Vec<bool> = vec![false; ucs.len()]; // linha com rateio > 0 numa usina cadastrada
    for (i, uc) in ucs.iter().enumerate() {
        let Some(uid) = uc.usina_id.as_deref() else { continue };
        let Some(usina) = ctx.usina(uid) else {
            if uc.pct_atual > EPS {
                orfas.push(format!("{} (usina {})", uc.instalacao, uid));
            }
            continue;
        };
        if uc.pct_atual <= EPS {
            // listada na base com 0%: entra no pool só se for elegível e sem saldo
            if uc.saldo_kwh <= EPS
                && uc.ativa
                && uc.tem_fatura
                && uc.compensavel_kwh_mes > EPS
                && !uc.fixa_zero
                && mesma_distribuidora(&uc.distribuidora, &usina.distribuidora)
            {
                pool.entry(concessao(usina))
                    .or_default()
                    .push(Candidato { uc: uc.clone(), origem: None, reativada: true });
            } else if p.reincluir_saldo_meses > EPS
                && uc.saldo_kwh > EPS
                && uc.saldo_kwh <= p.reincluir_saldo_meses * uc.compensavel_kwh_mes + EPS
                && uc.ativa
                && uc.tem_fatura
                && uc.compensavel_kwh_mes > EPS
                && !uc.fixa_zero
                && !uc.distribuidora.trim().is_empty()
                && mesma_distribuidora(&uc.distribuidora, &usina.distribuidora)
            {
                pool_saldo.entry(concessao(usina)).or_default().push(uc.clone());
            }
            continue;
        }
        candidata[i] = true;
        let h = uc.compensavel_kwh_mes;
        criterio[i] = if uc.fixa_zero {
            Some((Motivo::FixaZero, "Travada em zero (regra do mês)".into()))
        } else if !mesma_distribuidora(&uc.distribuidora, &usina.distribuidora) {
            Some((
                Motivo::OutraDistribuidora,
                format!("Instalação de outra distribuidora ({}): corrigir na base", uc.distribuidora),
            ))
        } else if !uc.ativa {
            Some((Motivo::Desativada, "UC desativada".into()))
        } else if !uc.tem_fatura {
            Some((Motivo::SemFatura, "Sem fatura no período".into()))
        } else if h <= EPS {
            Some((Motivo::SemConsumoCompensavel, "Sem consumo compensável".into()))
        } else if uc.saldo_kwh > p.saldo_meses_max * h {
            Some((
                Motivo::SaldoAcimaLimite,
                format!(
                    "Saldo de {} meses de consumo (> {}): consome o próprio saldo",
                    br(uc.saldo_kwh / h, 1),
                    br(p.saldo_meses_max, 0)
                ),
            ))
        } else {
            None
        };
    }

    // ---------- 2. duplicidade: entre as linhas que sobrevivem, fica a de maior rateio
    let mut por_inst: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    // só linhas que sobrevivem aos critérios: UC cuja outra linha já foi zerada por critério não é duplicidade
    for i in (0..ucs.len()).filter(|&i| candidata[i] && criterio[i].is_none()) {
        por_inst.entry(ucs[i].instalacao.clone()).or_default().push(i);
    }
    let multi: BTreeSet<String> = por_inst.iter().filter(|(_, v)| v.len() > 1).map(|(k, _)| k.clone()).collect();
    let mut perdedora: BTreeMap<usize, String> = BTreeMap::new(); // idx -> usina que fica
    // fica a linha de maior rateio; no empate (mesmo % em várias usinas, ex.: carteira repetida na base),
    // fica na usina com mais espaço até a carga-alvo (performance < mínimo: carga mínima; senão o maior entre
    // a carga mínima e a injetada), e não pela ordem do id. A carga já ocupada conta as UCs não duplicadas.
    let mut carga: BTreeMap<String, f64> = e.usinas.iter().map(|u| (u.id.clone(), 0.0)).collect();
    for i in (0..ucs.len()).filter(|&i| candidata[i] && criterio[i].is_none() && !multi.contains(&ucs[i].instalacao)) {
        *carga.get_mut(ucs[i].usina_id.as_ref().unwrap()).unwrap() += ucs[i].compensavel_kwh_mes;
    }
    // (crédito real, meta da regra): primeiro até a injetada (vira crédito compensado), depois até a carga-alvo
    let capacidade = |id: &str| -> (f64, f64) {
        match ctx.usina(id) {
            Some(u) => {
                let meta = if performance(u) + EPS < p.performance_minima {
                    p.carga_minima * u.contratada_kwh_mes
                } else {
                    (p.carga_minima * u.contratada_kwh_mes).max(ctx.injetada(u))
                };
                (ctx.injetada(u).min(meta), meta)
            }
            None => (0.0, 0.0),
        }
    };
    let mut grupos: Vec<Vec<usize>> = por_inst
        .values()
        .filter(|v| v.len() > 1)
        .map(|v| v.iter().copied().filter(|&i| criterio[i].is_none()).collect::<Vec<usize>>())
        .filter(|v| !v.is_empty())
        .collect();
    // maiores primeiro (encaixe decrescente); ordem estável pela instalação
    grupos.sort_by(|a, b| {
        ucs[b[0]].compensavel_kwh_mes.partial_cmp(&ucs[a[0]].compensavel_kwh_mes).unwrap().then(ucs[a[0]].instalacao.cmp(&ucs[b[0]].instalacao))
    });
    for vivas in grupos {
        let max_pct = vivas.iter().map(|&i| ucs[i].pct_atual).fold(f64::MIN, f64::max);
        let empatadas: Vec<usize> = vivas.iter().copied().filter(|&i| ucs[i].pct_atual + 0.005 >= max_pct).collect();
        // espaço: quem ainda tem crédito sem consumo vem antes; senão, quem está mais longe da carga-alvo
        let espaco = |i: usize| -> f64 {
            let id = ucs[i].usina_id.as_deref().unwrap();
            let (credito, meta) = capacidade(id);
            let livre = credito - carga[id];
            if livre > EPS { 1e15 + livre } else { meta - carga[id] }
        };
        let fica = empatadas
            .iter()
            .copied()
            .max_by(|&a, &b| espaco(a).partial_cmp(&espaco(b)).unwrap().then(ucs[b].usina_id.cmp(&ucs[a].usina_id)))
            .unwrap();
        let fica_id = ucs[fica].usina_id.clone().unwrap();
        *carga.get_mut(&fica_id).unwrap() += ucs[fica].compensavel_kwh_mes;
        for &i in vivas.iter().filter(|&&i| i != fica) {
            perdedora.insert(i, fica_id.clone());
        }
    }

    for i in (0..ucs.len()).filter(|&i| candidata[i]) {
        let uc = &ucs[i];
        let uid = uc.usina_id.clone().unwrap();
        let z = match (&criterio[i], perdedora.get(&i)) {
            (Some((m, t)), _) => Some((*m, t.clone())),
            (None, Some(fica)) => Some((Motivo::Duplicidade, format!("Atendida pela usina {}", ctx.nome(fica)))),
            (None, None) => None,
        };
        match z {
            Some((motivo, texto)) => zeradas.push(Zerada { usina_id: uid, uc: uc.clone(), pct_atual: uc.pct_atual, motivo, texto }),
            None => {
                ja_alocadas.insert(uc.instalacao.clone());
                membros.get_mut(&uid).unwrap().push(Membro {
                    uc: uc.clone(),
                    pct_atual: uc.pct_atual,
                    origem: Origem::Permanece,
                });
            }
        }
    }

    // ---------- 3. liberação por performance (< 80%: carga limitada à carga mínima)
    for usina in e.usinas.iter() {
        if performance(usina) + EPS >= p.performance_minima || usina.contratada_kwh_mes <= EPS {
            continue;
        }
        let c = usina.contratada_kwh_mes;
        let teto = p.carga_minima;
        let lista = membros.get_mut(&usina.id).unwrap();
        if soma_h(lista) / c <= teto + EPS {
            continue;
        }
        // candidatas: sem saldo, maiores primeiro, desde que a carga continue >= teto
        let mut ordem: Vec<usize> = (0..lista.len())
            .filter(|&k| lista[k].uc.saldo_kwh <= EPS && !multi.contains(&lista[k].uc.instalacao))
            .collect();
        ordem.sort_by(|&a, &b| {
            lista[b].uc.compensavel_kwh_mes.partial_cmp(&lista[a].uc.compensavel_kwh_mes).unwrap()
        });
        // soma de subconjuntos: libera o conjunto que deixa a carga mais perto do teto, sem passar dele
        let folga = soma_h(lista) - teto * c;
        let pesos: Vec<f64> = ordem.iter().map(|&k| lista[k].uc.compensavel_kwh_mes).collect();
        let sair: BTreeSet<usize> = escolher_liberacao(&pesos, folga).into_iter().map(|j| ordem[j]).collect();
        let mut fica = vec![];
        for (k, m) in lista.drain(..).enumerate() {
            if sair.contains(&k) {
                ja_alocadas.remove(&m.uc.instalacao);
                pool.entry(concessao(usina))
                    .or_default()
                    .push(Candidato { uc: m.uc.clone(), origem: Some(usina.id.clone()), reativada: false });
                zeradas.push(Zerada {
                    usina_id: usina.id.clone(),
                    pct_atual: m.pct_atual,
                    motivo: Motivo::LiberadaPerformance,
                    texto: format!(
                        "Liberada: performance {:.0}% < {:.0}%",
                        performance(usina) * 100.0,
                        p.performance_minima * 100.0
                    ),
                    uc: m.uc,
                });
            } else {
                fica.push(m);
            }
        }
        *lista = fica;
    }

    // ---------- 4. pool: UCs novas da base de faturas (só sem saldo)
    let mut novas_rejeitadas: Vec<(Uc, String)> = vec![];
    for uc in ucs.iter().filter(|u| u.usina_id.is_none()) {
        if ja_alocadas.contains(&uc.instalacao) {
            continue;
        }
        let motivo = if uc.saldo_kwh > EPS {
            Some("UC nova com saldo: não entra (regra: novas só sem saldo)")
        } else if !uc.ativa {
            Some("UC desativada")
        } else if !uc.tem_fatura {
            Some("Sem fatura no período")
        } else if uc.compensavel_kwh_mes <= EPS {
            Some("Sem consumo compensável")
        } else {
            None
        };
        match motivo {
            Some(m) => novas_rejeitadas.push((uc.clone(), m.to_string())),
            None => pool
                .entry(norm(&uc.distribuidora))
                .or_default()
                .push(Candidato { uc: uc.clone(), origem: None, reativada: false }),
        }
    }
    // dedup do pool por instalação (mantém a primeira ocorrência: liberadas vêm antes)
    for lista in pool.values_mut() {
        lista.sort_by_key(|c| c.origem.is_none());
        let mut vistos = BTreeSet::new();
        lista.retain(|c| !ja_alocadas.contains(&c.uc.instalacao) && vistos.insert(c.uc.instalacao.clone()));
    }

    // ---------- 5. preenchimento de carga (best-fit decrescente, liberadas primeiro)
    let mut destino_liberada: BTreeMap<(String, String), String> = BTreeMap::new(); // (origem, inst) -> destino
    loop {
        // usina mais longe da carga mínima primeiro
        let mut abaixo: Vec<(&Usina, f64)> = e
            .usinas
            .iter()
            .filter(|u| u.contratada_kwh_mes > EPS)
            .map(|u| (u, soma_h(&membros[&u.id]) / u.contratada_kwh_mes))
            .filter(|(_, carga)| *carga + TOL_CARGA < p.carga_minima)
            .collect();
        // prioridade: usina com crédito sobrando (injetada − compensável) antes da que já consome mais do que
        // gera (lá a UC nova só divide o mesmo crédito); depois a mais longe da carga mínima
        let sobra: BTreeMap<String, f64> = abaixo.iter().map(|(u, _)| (u.id.clone(), ctx.injetada(u) - soma_h(&membros[&u.id]))).collect();
        abaixo.sort_by(|a, b| {
            (sobra[&b.0.id] > EPS).cmp(&(sobra[&a.0.id] > EPS)).then(a.1.partial_cmp(&b.1).unwrap())
        });
        let mut progresso = false;
        // concessões em que uma usina com crédito sobrando recebeu UC nesta rodada: as sem sobra esperam
        let mut servida_com_sobra: BTreeSet<String> = BTreeSet::new();
        for (usina, _) in abaixo {
            let key = concessao(usina);
            let tem_sobra = sobra[&usina.id] > EPS;
            if !tem_sobra && servida_com_sobra.contains(&key) {
                continue;
            }
            let Some(cands) = pool.get_mut(&key) else { continue };
            // mesma concessão (chave do pool), nunca volta à usina de origem e de um titular que ela atende
            let elegiveis: Vec<usize> = (0..cands.len())
                // a mesma UC pode estar em dois pools (ex.: 0% numa usina e nova na base): entra numa só
                .filter(|&k| !ja_alocadas.contains(&cands[k].uc.instalacao))
                .filter(|&k| cands[k].origem.as_deref() != Some(usina.id.as_str()))
                .filter(|&k| titulares.atende(usina, &cands[k].uc.titular_cnpj_raiz))
                .collect();
            if elegiveis.is_empty() {
                continue;
            }
            let c = usina.contratada_kwh_mes;
            let baixa_perf = performance(usina) + EPS < p.performance_minima;
            // regra padrão: só completar a carga mínima; performance baixa não passa dela (só até a folga, se houver)
            let alvo = p.carga_minima;
            let teto = if baixa_perf { p.teto_performance_baixa() } else { p.carga_alvo_max };
            let atual = soma_h(&membros[&usina.id]);
            let falta_alvo = alvo * c - atual;
            let folga_teto = teto * c - atual;
            // prioridade: liberadas (transferência interna) antes de novas; maior que caiba no alvo
            let escolher = |limite: f64| -> Option<usize> {
                let mut melhor: Option<usize> = None;
                for &k in &elegiveis {
                    let h = cands[k].uc.compensavel_kwh_mes;
                    if h > limite + EPS {
                        continue;
                    }
                    melhor = match melhor {
                        None => Some(k),
                        Some(b) => {
                            let pk = cands[k].origem.is_some();
                            let pb = cands[b].origem.is_some();
                            // regra padrão primeiro (liberadas antes de novas); a estabilidade só desempata dentro do mesmo tipo
                            let (ck, cb) = (classe_estabilidade(&cands[k].uc, p), classe_estabilidade(&cands[b].uc, p));
                            if pk != pb {
                                if pk {
                                    Some(k)
                                } else {
                                    Some(b)
                                }
                            } else if ck != cb {
                                if ck < cb {
                                    Some(k)
                                } else {
                                    Some(b)
                                }
                            } else if h > cands[b].uc.compensavel_kwh_mes {
                                Some(k)
                            } else {
                                Some(b)
                            }
                        }
                    };
                }
                melhor
            };
            // nada cabe na falta: a menor UC que cabe no teto (passa o mínimo o menos possível), liberadas antes.
            // Nunca passa do teto: se nada cabe, a usina fica abaixo do mínimo e o alerta aponta o déficit
            let menor_no_teto = || -> Option<usize> {
                elegiveis
                    .iter()
                    .copied()
                    .filter(|&k| cands[k].uc.compensavel_kwh_mes <= folga_teto + EPS)
                    .min_by(|&a, &b| {
                        let (pa, pb) = (cands[a].origem.is_some(), cands[b].origem.is_some());
                        pb.cmp(&pa)
                            .then(classe_estabilidade(&cands[a].uc, p).cmp(&classe_estabilidade(&cands[b].uc, p)))
                            .then(cands[a].uc.compensavel_kwh_mes.partial_cmp(&cands[b].uc.compensavel_kwh_mes).unwrap())
                    })
            };
            let pick = escolher(falta_alvo).or_else(menor_no_teto);
            if let Some(k) = pick {
                let cand = cands.remove(k);
                let origem = match &cand.origem {
                    Some(de) => {
                        destino_liberada.insert((de.clone(), cand.uc.instalacao.clone()), usina.id.clone());
                        Origem::Realocada { de: de.clone() }
                    }
                    None if cand.reativada => Origem::Reativada,
                    None => Origem::Nova,
                };
                ja_alocadas.insert(cand.uc.instalacao.clone());
                membros.get_mut(&usina.id).unwrap().push(Membro { uc: cand.uc, pct_atual: 0.0, origem });
                progresso = true;
                if tem_sobra {
                    servida_com_sobra.insert(key.clone());
                }
            }
        }
        if !progresso {
            break;
        }
    }

    // ---------- 5b. carteira da concessão: usina ainda abaixo da carga mínima recebe UCs sem
    // saldo do excedente de outra usina da empresa da mesma concessão (doadora fica >= max(mínimo, injetada))
    loop {
        let mut moveu = false;
        let mut abaixo: Vec<(usize, f64)> = e
            .usinas
            .iter()
            .enumerate()
            .filter(|(_, u)| u.contratada_kwh_mes > EPS)
            .map(|(i, u)| (i, soma_h(&membros[&u.id]) / u.contratada_kwh_mes))
            .filter(|(_, c)| *c + TOL_CARGA < p.carga_minima)
            .collect();
        abaixo.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
        'rec: for (ir, _) in abaixo {
            let rec = &e.usinas[ir];
            let c = rec.contratada_kwh_mes;
            let baixa_perf = performance(rec) + EPS < p.performance_minima;
            let teto = if baixa_perf { p.teto_performance_baixa() } else { p.carga_alvo_max };
            let atual = soma_h(&membros[&rec.id]);
            let falta = p.carga_minima * c - atual;
            let folga = teto * c - atual;
            // melhor candidata entre todas as doadoras: a maior que caiba na falta; senão a menor que caiba no teto
            let mut melhor: Option<(usize, usize, f64, u8)> = None; // (doadora, índice, h, classe de estabilidade)
            for (id_, doa) in e.usinas.iter().enumerate() {
                if id_ == ir || concessao(doa) != concessao(rec) {
                    continue;
                }
                let dt = doa.titular_cnpj_raiz.trim();
                let piso = (p.carga_minima * doa.contratada_kwh_mes).max(ctx.injetada(doa));
                let total = soma_h(&membros[&doa.id]);
                if total <= piso + EPS {
                    continue;
                }
                for (k, m) in membros[&doa.id].iter().enumerate() {
                    let h = m.uc.compensavel_kwh_mes;
                    // o titular que conta é o da UC (o da doadora, se a UC não informa)
                    let tu = m.uc.titular_cnpj_raiz.trim();
                    let tu = if tu.is_empty() { dt } else { tu };
                    let livre = titulares.atende(rec, tu)
                        && m.uc.saldo_kwh <= EPS
                        && m.origem == Origem::Permanece
                        && !multi.contains(&m.uc.instalacao)
                        && h > EPS
                        && total - h + EPS >= piso
                        && h <= folga + EPS;
                    if !livre {
                        continue;
                    }
                    let cabe = h <= falta + EPS;
                    let cl = classe_estabilidade(&m.uc, p);
                    let melhor_que = match melhor {
                        None => true,
                        Some((_, _, hb, clb)) => {
                            let cb = hb <= falta + EPS;
                            if cabe != cb {
                                cabe
                            } else if cl != clb {
                                cl < clb
                            } else if cabe {
                                h > hb
                            } else {
                                h < hb
                            }
                        }
                    };
                    if melhor_que {
                        melhor = Some((id_, k, h, cl));
                    }
                }
            }
            if let Some((id_, k, _, _)) = melhor {
                let doa = &e.usinas[id_];
                let m = membros.get_mut(&doa.id).unwrap().remove(k);
                let carga_doa = (soma_h(&membros[&doa.id]) + m.uc.compensavel_kwh_mes) / doa.contratada_kwh_mes;
                destino_liberada.insert((doa.id.clone(), m.uc.instalacao.clone()), rec.id.clone());
                zeradas.push(Zerada {
                    usina_id: doa.id.clone(),
                    uc: m.uc.clone(),
                    pct_atual: m.pct_atual,
                    motivo: Motivo::TransferidaExcedente,
                    texto: format!("Excedente da usina (carga {:.0}%)", carga_doa * 100.0),
                });
                membros.get_mut(&rec.id).unwrap().push(Membro {
                    uc: m.uc,
                    pct_atual: 0.0,
                    origem: Origem::Realocada { de: doa.id.clone() },
                });
                moveu = true;
                break 'rec;
            }
        }
        if !moveu {
            break;
        }
    }

    // ---------- 5c. contratos pela energia consumida: usina ainda abaixo da carga mínima recebe
    // UC listada com 0% e saldo de até N meses (menor saldo ÷ consumo primeiro), só até o mínimo
    if p.reincluir_saldo_meses > EPS {
        for lista in pool_saldo.values_mut() {
            lista.sort_by(|a, b| {
                (a.saldo_kwh / a.compensavel_kwh_mes)
                    .partial_cmp(&(b.saldo_kwh / b.compensavel_kwh_mes))
                    .unwrap()
                    .then(a.instalacao.cmp(&b.instalacao))
            });
        }
        let mut ordem: Vec<&Usina> = e.usinas.iter().filter(|u| u.contratada_kwh_mes > EPS).collect();
        ordem.sort_by(|a, b| {
            let ca = soma_h(&membros[&a.id]) / a.contratada_kwh_mes;
            let cb = soma_h(&membros[&b.id]) / b.contratada_kwh_mes;
            ca.partial_cmp(&cb).unwrap().then(a.id.cmp(&b.id))
        });
        for usina in ordem {
            let c = usina.contratada_kwh_mes;
            let teto = if performance(usina) + EPS < p.performance_minima { p.teto_performance_baixa() } else { p.carga_alvo_max };
            let Some(cands) = pool_saldo.get_mut(&concessao(usina)) else { continue };
            let mut k = 0;
            while k < cands.len() {
                let atual = soma_h(&membros[&usina.id]);
                if atual + TOL_CARGA * c >= p.carga_minima * c {
                    break;
                }
                let uc = &cands[k];
                let livre = !ja_alocadas.contains(&uc.instalacao) && titulares.atende(usina, &uc.titular_cnpj_raiz);
                if livre && atual + uc.compensavel_kwh_mes <= teto * c + EPS {
                    let uc = cands.remove(k);
                    ja_alocadas.insert(uc.instalacao.clone());
                    membros.get_mut(&usina.id).unwrap().push(Membro { uc, pct_atual: 0.0, origem: Origem::ReativadaComSaldo });
                } else {
                    k += 1;
                }
            }
        }
    }

    // ---------- 6. rateio N = M / ΣM, por usina
    // Personalizado: tarifa de referência (mesmo conjunto de linhas da projeção), histórico por
    // instalação e crédito do rateio atual até a vigência
    // (também nos outros métodos: o plano por usina — meses para zerar, próximo rateio — sai sempre)
    let pers = {
        let pares = membros
            .iter()
            .flat_map(|(id, ms)| ms.iter().map(move |m| (id.as_str(), m.uc.tarifa_rs_kwh)))
            .chain(zeradas.iter().map(|z| (z.usina_id.as_str(), z.uc.tarifa_rs_kwh)));
        let refs = projecao::RefTarifa::de_pares(&ctx, pares);
        let (vig, _) = personalizado::janela(p);
        (refs, personalizado::uc_por_instalacao(&e.ucs), personalizado::credito_atual(&ctx, &e.ucs, vig))
    };
    let mut planos: BTreeMap<String, personalizado::PlanoUsina> = BTreeMap::new();
    let mut linhas: Vec<Linha> = vec![];
    for usina in e.usinas.iter() {
        let inj = ctx.injetada(usina);
        let lista = &membros[&usina.id];
        // UCs e injeção do plano (vigência .. vigência + meses_plano)
        let (vig, _) = personalizado::janela(p);
        let meses = personalizado::meses_plano(p);
        let inj_plano: Vec<f64> = (vig..vig + meses).map(|k| ctx.injetada_mes(usina, k)).collect();
        let otim: Vec<personalizado::UcOtim> = {
            let (refs, por_inst, pre) = &pers;
            lista
                .iter()
                .map(|m| {
                    let t = refs.tarifa(m.uc.tarifa_rs_kwh, &usina.distribuidora);
                    let h = por_inst.get(m.uc.instalacao.as_str()).copied();
                    personalizado::preparar_meses(p, &m.uc, h, t, pre.get(&m.uc.instalacao), meses)
                })
                .collect()
        };
        let saldo_ref: Vec<f64> = lista.iter().map(|m| m.uc.saldo_kwh.max(0.0)).collect();
        let excede = soma_h(lista) > inj + EPS;
        let hs: Vec<f64> = lista.iter().map(|m| m.uc.compensavel_kwh_mes).collect();
        // reincluída com saldo: M = máx(piso × H, H − G/N), para o saldo antigo baixar em N meses
        let lm_reincl = |m: &Membro| -> Option<(f64, f64)> {
            (m.origem == Origem::ReativadaComSaldo).then(|| {
                let h = m.uc.compensavel_kwh_mes;
                let mm = (p.piso_demanda * h).max(h - m.uc.saldo_kwh / p.reincluir_saldo_meses);
                (h - mm, mm)
            })
        };
        let (lm, pesos) = match p.metodo {
            Metodo::Classico => {
                let lm: Vec<(f64, f64)> = lista
                    .iter()
                    .map(|m| lm_reincl(m).unwrap_or_else(|| colunas_lm(m.uc.saldo_kwh, m.uc.compensavel_kwh_mes, excede, p)))
                    .collect();
                let pesos = lm.iter().map(|x| x.1).collect::<Vec<_>>();
                (lm, pesos)
            }
            Metodo::Otimizado => {
                let lm: Vec<(f64, f64)> = lista
                    .iter()
                    .map(|m| lm_reincl(m).unwrap_or_else(|| colunas_lm_otimizado(m.uc.saldo_kwh, m.uc.compensavel_kwh_mes, p)))
                    .collect();
                let dem: Vec<f64> = lm.iter().map(|x| x.1).collect();
                let pesos = water_filling(&dem, &hs, inj);
                // exibição: M = crédito-alvo efetivo; L = parte do consumo que fica com o próprio saldo
                let lm = pesos.iter().zip(&hs).map(|(w, h)| ((h - w).max(0.0), *w)).collect::<Vec<_>>();
                (lm, pesos)
            }
            Metodo::Personalizado => {
                let plano = personalizado::planejar(p, &otim, &inj_plano, &saldo_ref, None);
                let pesos = plano.pcts.clone();
                planos.insert(usina.id.clone(), plano);
                // exibição: M = crédito médio previsto; L = parte do consumo que fica com o próprio saldo
                let lm = pesos.iter().zip(&hs).map(|(w, h)| { let c = w / 100.0 * inj; ((h - c).max(0.0), c) }).collect::<Vec<_>>();
                (lm, pesos)
            }
        };
        // Personalizado já sai em 2 casas, soma 100,00 e mínimo (o ótimo é no próprio reticulado de 0,01%)
        let pcts = if p.metodo == Metodo::Personalizado { pesos } else { arredondar_100(&pesos, p.pct_minimo) };
        if p.metodo != Metodo::Personalizado && p.agenda_rerateio {
            // Clássico/Otimizado: só descreve o plano com os percentuais já decididos
            planos.insert(usina.id.clone(), personalizado::planejar(p, &otim, &inj_plano, &saldo_ref, Some(pcts.clone())));
        }
        let zerar_uc = planos.get(&usina.id).map(|pl| pl.meses_zerar_uc.clone()).unwrap_or_default();
        for (idx, ((m, (l, mm)), pct)) in lista.iter().zip(lm).zip(pcts).enumerate() {
            let (acao, motivo, texto) = match &m.origem {
                Origem::Permanece => (Acao::Manter, Motivo::Permanece, "Permanece na usina".to_string()),
                Origem::Nova => (Acao::Incluir, Motivo::NovaSemSaldo, "UC nova sem saldo (base de faturas)".to_string()),
                Origem::Reativada => {
                    (Acao::Incluir, Motivo::Reativada, "Listada na base com 0%: reincluída, sem saldo".to_string())
                }
                Origem::ReativadaComSaldo => (
                    Acao::Incluir,
                    Motivo::Reativada,
                    format!(
                        "Listada na base com 0%: reincluída com saldo de {:.1} meses (contrato pela energia consumida)",
                        m.uc.saldo_kwh / m.uc.compensavel_kwh_mes
                    )
                    .replace('.', ","),
                ),
                Origem::Realocada { de } => {
                    (Acao::Incluir, Motivo::Realocada, format!("Transferida da usina {}", ctx.nome(de)))
                }
            };
            let mut ln = linha(&usina.id, &m.uc, m.pct_atual, pct, l, mm, acao, motivo, texto, inj);
            ln.meses_para_zerar = zerar_uc.get(idx).copied().flatten();
            linhas.push(ln);
        }
    }
    for z in zeradas.iter() {
        let mut texto = z.texto.clone();
        if z.motivo == Motivo::LiberadaPerformance || z.motivo == Motivo::TransferidaExcedente {
            match destino_liberada.get(&(z.usina_id.clone(), z.uc.instalacao.clone())) {
                Some(dest) => texto.push_str(&format!(": transferida para {}", ctx.nome(dest))),
                None => texto.push_str(": disponível para outros projetos"),
            }
        }
        let inj = ctx.usina(&z.usina_id).map(|u| ctx.injetada(u)).unwrap_or(0.0);
        linhas.push(linha(&z.usina_id, &z.uc, z.pct_atual, 0.0, 0.0, 0.0, Acao::Zerar, z.motivo, texto, inj));
    }
    // ordem estável: usina, ação (Zerar por último), maior rateio
    let ordem_usina: BTreeMap<&str, usize> = e.usinas.iter().enumerate().map(|(i, u)| (u.id.as_str(), i)).collect();
    linhas.sort_by(|a, b| {
        ordem_usina[a.usina_id.as_str()]
            .cmp(&ordem_usina[b.usina_id.as_str()])
            .then((a.acao == Acao::Zerar).cmp(&(b.acao == Acao::Zerar)))
            .then(b.pct_novo.partial_cmp(&a.pct_novo).unwrap())
            .then(b.pct_atual.partial_cmp(&a.pct_atual).unwrap())
            .then(a.instalacao.cmp(&b.instalacao))
    });

    // novas que sobraram no pool
    let mut novas_nao_alocadas: Vec<Linha> = vec![];
    for cands in pool.values() {
        for c in cands.iter().filter(|c| c.origem.is_none() && !c.reativada) {
            novas_nao_alocadas.push(linha(
                "",
                &c.uc,
                0.0,
                0.0,
                0.0,
                c.uc.compensavel_kwh_mes,
                Acao::Zerar,
                Motivo::NovaSemSaldo,
                "Disponível: nenhuma usina da concessão precisa de carga".into(),
                0.0,
            ));
        }
    }
    for (uc, m) in novas_rejeitadas {
        novas_nao_alocadas.push(linha("", &uc, 0.0, 0.0, 0.0, 0.0, Acao::Zerar, Motivo::NovaSemSaldo, m, 0.0));
    }

    // ---------- 7. resumos
    let mut usinas_res = resumir_usinas(&ctx, &linhas);
    for u in usinas_res.iter_mut() {
        let Some(pl) = planos.remove(&u.id) else { continue };
        u.meses_para_zerar = pl.meses_para_zerar;
        u.horizonte_meses = pl.horizonte;
        u.proximo_rateio = personalizado::competencia_mais(&e.competencia, pl.meses_proximo_rateio as i64);
        u.saldo_planejado_kwh = pl.saldo_planejado;
        u.ganho_rerateio_rs_mes = pl.ganho_rerateio;
        if pl.ucs_nao_zeram > 0 {
            u.alertas.push(format!(
                "Saldo de {} UC{} não zera em {} meses com o novo rateio",
                pl.ucs_nao_zeram,
                if pl.ucs_nao_zeram > 1 { "s" } else { "" },
                p.horizonte_max_meses.max(p.horizonte_min_meses)
            ));
        }
    }
    let projecoes = projecao::projetar(&ctx, &e.competencia, &linhas);
    let concessoes = resumir_concessoes(&ctx, &usinas_res, &linhas, &pool);
    let kpis = kpis(&ctx, &usinas_res, &linhas, &projecoes);
    let mut res = Resultado {
        competencia: e.competencia.clone(),
        params: p.clone(),
        kpis,
        usinas: usinas_res,
        linhas,
        novas_nao_alocadas,
        concessoes,
        projecoes,
        validacoes: vec![],
        orfas,
        backtest: None,
    };
    res.backtest = crate::backtest::backtest(&ctx, e, &res.linhas);
    res.validacoes = validacao::validar(original, &res);
    res
}

#[allow(clippy::too_many_arguments)]
fn linha(
    usina_id: &str,
    uc: &Uc,
    pct_atual: f64,
    pct_novo: f64,
    l: f64,
    m: f64,
    acao: Acao,
    motivo: Motivo,
    texto: String,
    injetada: f64,
) -> Linha {
    let h = uc.compensavel_kwh_mes;
    Linha {
        usina_id: usina_id.to_string(),
        instalacao: uc.instalacao.clone(),
        apelido: uc.apelido.clone(),
        distribuidora: uc.distribuidora.clone(),
        saldo_kwh: uc.saldo_kwh.max(0.0),
        compensavel_kwh_mes: h,
        meses_saldo: if h > EPS { uc.saldo_kwh.max(0.0) / h } else { 0.0 },
        uso_saldo_kwh: l,
        demanda_kwh: m,
        pct_atual,
        pct_novo,
        acao,
        motivo,
        motivo_texto: texto,
        credito_novo_kwh: pct_novo / 100.0 * injetada,
        tarifa_rs_kwh: uc.tarifa_rs_kwh,
        meses_para_zerar: None,
    }
}

fn resumir_usinas(ctx: &Ctx, linhas: &[Linha]) -> Vec<UsinaResultado> {
    let p = ctx.p;
    ctx.usinas
        .iter()
        .map(|u| {
            let ls: Vec<&Linha> = linhas.iter().filter(|l| l.usina_id == u.id).collect();
            let tem_contrato = u.contratada_kwh_mes > EPS;
            let c = if tem_contrato { u.contratada_kwh_mes } else { f64::INFINITY };
            let atual: Vec<&&Linha> = ls.iter().filter(|l| l.pct_atual > EPS).collect();
            let novo: Vec<&&Linha> = ls.iter().filter(|l| l.pct_novo > EPS).collect();
            let comp_atual: f64 = atual.iter().map(|l| l.compensavel_kwh_mes).sum();
            let comp_novo: f64 = novo.iter().map(|l| l.compensavel_kwh_mes).sum();
            let perf = performance(u);
            let mut r = UsinaResultado {
                id: u.id.clone(),
                nome: u.nome.clone(),
                distribuidora: u.distribuidora.clone(),
                contratada_kwh_mes: u.contratada_kwh_mes,
                gerada_media_kwh: u.gerada_media_kwh,
                injetada_media_kwh: ctx.injetada(u),
                injetada_proxy: u.injetada_media_kwh <= EPS,
                periodo_media: u.periodo_media.clone(),
                performance: perf,
                abaixo_performance: perf + EPS < p.performance_minima,
                carga_atual: comp_atual / c,
                carga_nova: comp_novo / c,
                compensavel_atual_kwh: comp_atual,
                compensavel_novo_kwh: comp_novo,
                saldo_atual_kwh: atual.iter().map(|l| l.saldo_kwh).sum(),
                saldo_novo_kwh: novo.iter().map(|l| l.saldo_kwh).sum(),
                ucs_atual: atual.len(),
                ucs_novo: novo.len(),
                incluidas: ls.iter().filter(|l| l.acao == Acao::Incluir).count(),
                mantidas: ls.iter().filter(|l| l.acao == Acao::Manter).count(),
                zeradas: ls.iter().filter(|l| l.acao == Acao::Zerar).count(),
                realocadas_entrada: ls.iter().filter(|l| l.motivo == Motivo::Realocada).count(),
                liberadas: ls.iter().filter(|l| l.motivo == Motivo::LiberadaPerformance).count(),
                soma_pct_atual: atual.iter().map(|l| l.pct_atual).sum(),
                soma_pct_novo: novo.iter().map(|l| l.pct_novo).sum(),
                alertas: vec![],
                ..Default::default()
            };
            if !tem_contrato {
                r.alertas.push("Sem energia contratada cadastrada: carga e performance indefinidas".into());
            }
            if r.injetada_proxy {
                r.alertas.push("Sem fatura da usina: injetada = 100% da gerada (proxy)".into());
            }
            if r.abaixo_performance {
                r.alertas.push(format!(
                    "Performance {}% < {:.0}%: carga limitada a {:.0}% do contrato",
                    br(perf * 100.0, 1),
                    p.performance_minima * 100.0,
                    p.teto_performance_baixa() * 100.0
                ));
            }
            if r.carga_nova + TOL_CARGA < p.carga_minima && u.contratada_kwh_mes > EPS {
                r.alertas.push(format!(
                    "Carga {}% abaixo do mínimo de {}%: faltam {} kWh/mês de UCs sem saldo na concessão",
                    br(r.carga_nova * 100.0, 1),
                    br(p.carga_minima * 100.0, 0),
                    br((p.carga_minima - r.carga_nova) * u.contratada_kwh_mes, 0)
                ));
            }
            if (r.soma_pct_atual - 100.0).abs() > 0.005 && r.ucs_atual > 0 {
                r.alertas.push(format!("Rateio atual na base soma {}%", br(r.soma_pct_atual, 2)));
            }
            r
        })
        .collect()
}

fn resumir_concessoes(
    ctx: &Ctx,
    usinas: &[UsinaResultado],
    linhas: &[Linha],
    pool: &BTreeMap<String, Vec<Candidato>>,
) -> Vec<Concessao> {
    // agrupa pelo nome canônico ("Enel SP" = "ENEL-SP"); exibe a primeira grafia encontrada
    let mut chaves: Vec<(String, String)> = vec![];
    for u in usinas {
        let k = norm(&u.distribuidora);
        if !chaves.iter().any(|(c, _)| *c == k) {
            chaves.push((k, u.distribuidora.clone()));
        }
    }
    chaves
        .into_iter()
        .map(|(k, d)| {
            let us: Vec<&UsinaResultado> = usinas.iter().filter(|u| norm(&u.distribuidora) == k).collect();
            let ids: BTreeSet<&str> = us.iter().map(|u| u.id.as_str()).collect();
            let ls: Vec<&Linha> = linhas.iter().filter(|l| ids.contains(l.usina_id.as_str())).collect();
            // saldo por instalação, contado uma vez na concessão
            let uniq = |f: &dyn Fn(&Linha) -> bool| -> f64 {
                let mut m: BTreeMap<&str, f64> = BTreeMap::new();
                for l in ls.iter().filter(|l| f(l)) {
                    m.insert(l.instalacao.as_str(), l.saldo_kwh);
                }
                m.values().sum()
            };
            let atual_set: BTreeSet<&str> =
                ls.iter().filter(|l| l.pct_atual > EPS).map(|l| l.instalacao.as_str()).collect();
            let novo_set: BTreeSet<&str> =
                ls.iter().filter(|l| l.pct_novo > EPS).map(|l| l.instalacao.as_str()).collect();
            let saldo_atual = uniq(&|l| l.pct_atual > EPS);
            let saidas = uniq(&|l| l.pct_atual > EPS && !novo_set.contains(l.instalacao.as_str()));
            let entradas = uniq(&|l| l.pct_novo > EPS && !atual_set.contains(l.instalacao.as_str()));
            let restante = pool.get(&k).map(|v| v.as_slice()).unwrap_or(&[]);
            let contratada: f64 = us.iter().map(|u| u.contratada_kwh_mes).sum();
            let comp_atual: f64 = comp_unico(ls.iter().copied().filter(|l| l.pct_atual > EPS));
            let comp_novo: f64 = us.iter().map(|u| u.compensavel_novo_kwh).sum();
            let novas_alocadas = ls.iter().filter(|l| l.motivo == Motivo::NovaSemSaldo).count();
            Concessao {
                distribuidora: d.clone(),
                usinas: us.len(),
                contratada_kwh_mes: contratada,
                injetada_kwh_mes: us.iter().map(|u| u.injetada_media_kwh).sum(),
                compensavel_atual_kwh: comp_atual,
                compensavel_novo_kwh: comp_novo,
                carga_atual: if contratada > EPS { comp_atual / contratada } else { 0.0 },
                carga_nova: if contratada > EPS { comp_novo / contratada } else { 0.0 },
                saldo_atual_kwh: saldo_atual,
                saidas_saldo_kwh: saidas,
                entradas_saldo_kwh: entradas,
                saldo_abertura_novo_kwh: saldo_atual - saidas + entradas,
                novas_disponiveis: restante.iter().filter(|c| c.origem.is_none()).count() + novas_alocadas,
                novas_alocadas,
                liberadas_sem_destino: restante.iter().filter(|c| c.origem.is_some()).count(),
            }
        })
        .filter(|c| !ctx.usinas.is_empty() || c.usinas > 0)
        .collect()
}

/// Σ compensável contando cada instalação uma vez.
fn comp_unico<'a>(it: impl Iterator<Item = &'a Linha>) -> f64 {
    let mut m: BTreeMap<&str, f64> = BTreeMap::new();
    for l in it {
        m.insert(l.instalacao.as_str(), l.compensavel_kwh_mes);
    }
    m.values().sum()
}

fn kpis(ctx: &Ctx, usinas: &[UsinaResultado], linhas: &[Linha], proj: &[Projecao]) -> Kpis {
    let p = ctx.p;
    let total = proj.iter().find(|x| x.escopo == "TOTAL");
    let soma = |f: &dyn Fn(&PontoProjecao) -> f64| total.map(|t| t.pontos.iter().map(f).sum()).unwrap_or(0.0);
    let inj: f64 = usinas.iter().map(|u| u.injetada_media_kwh).sum();
    // mesma base da sobra: injeção mês a mês (previsão sazonal quando houver)
    let gerado: f64 = ctx.usinas.iter().map(|u| (0..p.horizonte_meses as usize).map(|k| ctx.injetada_mes(u, k)).sum::<f64>()).sum();
    let sobra_atual = soma(&|x| x.sobra_atual_kwh);
    let sobra_novo = soma(&|x| x.sobra_novo_kwh);
    let contratada: f64 = usinas.iter().map(|u| u.contratada_kwh_mes).sum();
    let comp_atual: f64 = usinas.iter().map(|u| u.compensavel_atual_kwh).sum();
    let comp_novo: f64 = usinas.iter().map(|u| u.compensavel_novo_kwh).sum();
    let uni = projecao::universo(ctx, linhas);
    let ucs_atual: BTreeSet<&str> = linhas.iter().filter(|l| l.pct_atual > EPS).map(|l| l.instalacao.as_str()).collect();
    let ucs_novo: BTreeSet<&str> = linhas.iter().filter(|l| l.pct_novo > EPS).map(|l| l.instalacao.as_str()).collect();
    Kpis {
        usinas: usinas.len(),
        ucs_atual: ucs_atual.len(),
        ucs_novo: ucs_novo.len(),
        incluidas: linhas.iter().filter(|l| l.acao == Acao::Incluir).count(),
        zeradas: linhas.iter().filter(|l| l.acao == Acao::Zerar).count(),
        realocadas: linhas.iter().filter(|l| l.motivo == Motivo::Realocada).count(),
        contratada_kwh_mes: contratada,
        injetada_kwh_mes: inj,
        carga_atual: if contratada > EPS { comp_atual / contratada } else { 0.0 },
        carga_nova: if contratada > EPS { comp_novo / contratada } else { 0.0 },
        saldo_atual_kwh: total.map(|t| t.abertura_atual_kwh).unwrap_or(0.0),
        saldo_fim_atual_kwh: total.and_then(|t| t.pontos.last()).map(|x| x.saldo_atual_kwh).unwrap_or(0.0),
        saldo_fim_novo_kwh: total.and_then(|t| t.pontos.last()).map(|x| x.saldo_novo_kwh).unwrap_or(0.0),
        sobra_atual_kwh: sobra_atual,
        sobra_novo_kwh: sobra_novo,
        descoberto_atual_kwh: soma(&|x| x.descoberto_atual_kwh),
        descoberto_novo_kwh: soma(&|x| x.descoberto_novo_kwh),
        eficiencia_atual: if gerado > EPS { 1.0 - sobra_atual / gerado } else { 0.0 },
        eficiencia_nova: if gerado > EPS { 1.0 - sobra_novo / gerado } else { 0.0 },
        saldo_convertido_rs: uni.saldo_convertido_rs,
        saldo_fim_universo_atual_kwh: uni.saldo_fim_atual,
        saldo_fim_universo_novo_kwh: uni.saldo_fim_novo,
        saldo_saida_kwh: total.map(|t| t.abertura_atual_kwh - t.abertura_novo_kwh).unwrap_or(0.0).max(0.0),
        usinas_abaixo_carga: usinas
            .iter()
            .filter(|u| u.contratada_kwh_mes > EPS && u.carga_nova + TOL_CARGA < p.carga_minima)
            .count(),
        usinas_abaixo_performance: usinas.iter().filter(|u| u.abaixo_performance).count(),
    }
}

#[cfg(test)]
mod testes_liberacao {
    use super::escolher_liberacao;

    fn soma(p: &[f64], idx: &[usize]) -> f64 {
        idx.iter().map(|&i| p[i]).sum()
    }

    #[test]
    fn acha_a_melhor_combinacao_sem_passar_da_folga() {
        let p = [300.0, 200.0, 200.0];
        assert_eq!(escolher_liberacao(&p, 400.0), vec![1, 2]);
        let p = [7.0, 5.0, 5.0, 3.0, 11.0];
        let r = escolher_liberacao(&p, 13.0);
        assert!((soma(&p, &r) - 13.0).abs() < 1e-9, "{r:?}");
    }

    #[test]
    fn nunca_passa_da_folga_e_aceita_casos_vazios() {
        assert!(escolher_liberacao(&[], 100.0).is_empty());
        assert!(escolher_liberacao(&[50.0], 0.0).is_empty());
        assert!(escolher_liberacao(&[500.0], 100.0).is_empty());
        // pesos fracionários e folga grande (unidade > 1 kWh): continua dentro da folga
        let p: Vec<f64> = (1..=600).map(|i| (i as f64) * 37.3 % 913.7 + 0.37).collect();
        let folga = 98_765.4;
        let r = escolher_liberacao(&p, folga);
        let s = soma(&p, &r);
        assert!(s <= folga + 1e-6 && s >= folga - 1_000.0, "soma {s}");
    }
}
