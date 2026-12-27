//! Saldo projetado (memorial): cenário atual × novo rateio, mês a mês.
//!
//! Por UC e mês: crédito novo = rateio% × injetada; necessidade = compensável − crédito;
//! se necessidade > 0, uso = min(saldo, necessidade) e o resto é consumo descoberto;
//! senão a sobra vira saldo. Créditos novos são os mesmos nos dois cenários
//! (Σ injetada das usinas): o que não é rateado conta como sobra.

use std::collections::{BTreeMap, BTreeSet};

use crate::engine::{norm, Ctx};
use crate::model::*;

const EPS: f64 = 1e-9;
const MESES: [&str; 12] = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/// Tarifa usada quando a UC não traz R$/kWh (estimativa B3 com tributos).
pub const TARIFA_PADRAO: f64 = 0.85;
/// Faixa plausível de tarifa (R$/kWh) e afastamento máximo da mediana da distribuidora: fora disso
/// o R$/kWh da base (valor da fatura ÷ consumo) é fatura parcial/acumulada e vale a mediana.
/// Mesma regra da curva de agressoras (public/rateio-gd/agressoras.js); só no cálculo.
pub const TARIFA_MIN: f64 = 0.1;
pub const TARIFA_MAX: f64 = 2.5;
pub const TARIFA_FATOR: f64 = 3.0;
const TARIFA_AMOSTRA_MIN: usize = 5;

fn mediana(mut v: Vec<f64>) -> Option<f64> {
    v.retain(|x| *x > 0.0);
    if v.is_empty() {
        return None;
    }
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let m = v.len() / 2;
    Some(if v.len() % 2 == 1 { v[m] } else { (v[m - 1] + v[m]) / 2.0 })
}

/// Referência de tarifa por distribuidora (mediana das plausíveis, com amostra mínima) e a geral.
pub struct RefTarifa {
    geral: Option<f64>,
    dist: BTreeMap<String, f64>,
}

impl RefTarifa {
    pub fn de(ctx: &Ctx, linhas: &[Linha]) -> Self {
        Self::de_pares(ctx, linhas.iter().map(|l| (l.usina_id.as_str(), l.tarifa_rs_kwh)))
    }

    /// Mesma referência a partir de pares (usina, tarifa da linha).
    pub fn de_pares<'b>(ctx: &Ctx, pares: impl Iterator<Item = (&'b str, f64)>) -> Self {
        let dist_usina: BTreeMap<&str, &str> =
            ctx.usinas.iter().map(|u| (u.id.as_str(), u.distribuidora.as_str())).collect();
        let ok = |t: f64| (TARIFA_MIN..=TARIFA_MAX).contains(&t);
        let mut por: BTreeMap<String, Vec<f64>> = BTreeMap::new();
        let mut todas = Vec::new();
        for (usina_id, t) in pares.filter(|(_, t)| ok(*t)) {
            todas.push(t);
            let d = norm(dist_usina.get(usina_id).copied().unwrap_or(""));
            if !d.is_empty() {
                por.entry(d).or_default().push(t);
            }
        }
        let dist = por
            .into_iter()
            .filter(|(_, v)| v.len() >= TARIFA_AMOSTRA_MIN)
            .filter_map(|(d, v)| mediana(v).map(|m| (d, m)))
            .collect();
        RefTarifa { geral: mediana(todas), dist }
    }

    fn referencia(&self, distribuidora: &str) -> Option<f64> {
        self.dist.get(&norm(distribuidora)).copied().or(self.geral)
    }

    /// Tarifa do cálculo: a da base se plausível; senão a referência; sem nada, a padrão.
    pub fn tarifa(&self, t: f64, distribuidora: &str) -> f64 {
        let r = self.referencia(distribuidora);
        let plausivel = (TARIFA_MIN..=TARIFA_MAX).contains(&t)
            && r.map_or(true, |r| t <= r * TARIFA_FATOR && t >= r / TARIFA_FATOR);
        if t > EPS && plausivel {
            t
        } else {
            r.unwrap_or(if t > EPS { t } else { TARIFA_PADRAO })
        }
    }
}

pub fn rotulos(competencia: &str, n: u32) -> Vec<String> {
    let (ano, mes) = competencia
        .split_once('-')
        .and_then(|(a, m)| Some((a.parse::<i32>().ok()?, m.parse::<i32>().ok()?)))
        .unwrap_or((2026, 12));
    (1..=n as i32)
        .map(|k| {
            let idx = (mes - 1 + k).rem_euclid(12);
            let a = ano + (mes - 1 + k).div_euclid(12);
            format!("{}/{:02}", MESES[idx as usize], a % 100)
        })
        .collect()
}

struct UcProj<'a> {
    saldo: f64,
    h: f64,
    tarifa: f64,
    credito_atual: f64,
    credito_novo: f64,
    /// (usina, fração atual efetiva, fração nova) para o crédito mês a mês com sazonalidade.
    contrib: Vec<(&'a str, f64, f64)>,
    usina_atual: Option<&'a str>,
    usina_nova: Option<&'a str>,
    dist: String,
}

/// Fator que leva o rateio atual a no máximo 100% por usina.
fn fator_atual<'a>(ctx: &Ctx<'a>, linhas: &[Linha]) -> BTreeMap<&'a str, f64> {
    ctx.usinas
        .iter()
        .map(|u| {
            let s: f64 = linhas.iter().filter(|l| l.usina_id == u.id).map(|l| l.pct_atual).sum();
            (u.id.as_str(), if s > 100.0 + 1e-6 { 100.0 / s } else { 1.0 })
        })
        .collect()
}

fn montar<'a>(ctx: &Ctx, linhas: &'a [Linha]) -> BTreeMap<&'a str, UcProj<'a>> {
    montar_filtro(ctx, linhas, false)
}

fn montar_filtro<'a>(ctx: &Ctx, linhas: &'a [Linha], todas: bool) -> BTreeMap<&'a str, UcProj<'a>> {
    let fat = fator_atual(ctx, linhas);
    let inj: BTreeMap<&str, f64> = ctx.usinas.iter().map(|u| (u.id.as_str(), ctx.injetada(u))).collect();
    let dist: BTreeMap<&str, &str> = ctx.usinas.iter().map(|u| (u.id.as_str(), u.distribuidora.as_str())).collect();
    let refs = RefTarifa::de(ctx, linhas);
    let mut m: BTreeMap<&str, UcProj> = BTreeMap::new();
    let mut melhor_atual: BTreeMap<&str, f64> = BTreeMap::new();
    for l in linhas.iter().filter(|l| todas || l.pct_atual > EPS || l.pct_novo > EPS) {
        let i = inj.get(l.usina_id.as_str()).copied().unwrap_or(0.0);
        let e = m.entry(l.instalacao.as_str()).or_insert_with(|| UcProj {
            saldo: l.saldo_kwh,
            h: l.compensavel_kwh_mes,
            tarifa: refs.tarifa(l.tarifa_rs_kwh, dist.get(l.usina_id.as_str()).copied().unwrap_or("")),
            credito_atual: 0.0,
            credito_novo: 0.0,
            contrib: Vec::new(),
            usina_atual: None,
            usina_nova: None,
            dist: String::new(),
        });
        let fa = l.pct_atual / 100.0 * fat.get(l.usina_id.as_str()).copied().unwrap_or(1.0);
        let fnv = l.pct_novo / 100.0;
        e.credito_atual += fa * i;
        e.credito_novo += fnv * i;
        e.contrib.push((l.usina_id.as_str(), fa, fnv));
        if l.pct_atual > *melhor_atual.get(l.instalacao.as_str()).unwrap_or(&0.0) {
            melhor_atual.insert(l.instalacao.as_str(), l.pct_atual);
            e.usina_atual = Some(l.usina_id.as_str());
        }
        if l.pct_novo > EPS {
            e.usina_nova = Some(l.usina_id.as_str());
        }
        let u = e.usina_nova.or(e.usina_atual).unwrap_or(l.usina_id.as_str());
        e.dist = dist.get(u).copied().unwrap_or("").to_string();
    }
    m
}

#[derive(Default, Clone)]
struct Acum {
    saldo_a: f64,
    saldo_n: f64,
    sobra_a: f64,
    sobra_n: f64,
    desc_a: f64,
    desc_n: f64,
}

/// Fator sazonal da usina no mês k do horizonte (previsão ÷ média; 1 sem previsão).
fn fatores_sazonais<'a>(ctx: &Ctx<'a>, n: usize) -> BTreeMap<&'a str, Vec<f64>> {
    ctx.usinas
        .iter()
        .map(|u| {
            let base = ctx.injetada(u);
            let v = (0..n).map(|k| if base > EPS { ctx.injetada_mes(u, k) / base } else { 1.0 }).collect();
            (u.id.as_str(), v)
        })
        .collect()
}

/// Créditos (atual, novo) da UC no mês k, com a sazonalidade de cada usina. Até a vigência (`vig` meses) a
/// distribuidora ainda aplica o rateio atual: o crédito é o mesmo nos dois cenários.
fn credito_mes(u: &UcProj, inj: &BTreeMap<&str, f64>, saz: &BTreeMap<&str, Vec<f64>>, k: usize, vig: usize) -> (f64, f64) {
    let (mut a, mut n) = (u.credito_atual, u.credito_novo);
    if !u.contrib.is_empty() {
        (a, n) = (0.0, 0.0);
        for (id, fa, fnv) in u.contrib.iter() {
            let i = inj.get(id).copied().unwrap_or(0.0) * saz.get(id).and_then(|v| v.get(k)).copied().unwrap_or(1.0);
            a += fa * i;
            n += fnv * i;
        }
    }
    (a, if k < vig { a } else { n })
}

fn passo(saldo: &mut f64, credito: f64, h: f64) -> (f64, f64) {
    let need = h - credito;
    if need > 0.0 {
        let uso = saldo.min(need);
        *saldo -= uso;
        (0.0, need - uso)
    } else {
        *saldo += -need;
        (-need, 0.0)
    }
}

pub fn projetar(ctx: &Ctx, competencia: &str, linhas: &[Linha]) -> Vec<Projecao> {
    let n = ctx.p.horizonte_meses;
    let vig = ctx.p.meses_ate_vigencia as usize;
    let rot = rotulos(competencia, n);
    let ucs = montar(ctx, linhas);
    let saz = fatores_sazonais(ctx, n as usize);
    let inj_base: BTreeMap<&str, f64> = ctx.usinas.iter().map(|u| (u.id.as_str(), ctx.injetada(u))).collect();

    // créditos não rateados (soma < 100%) viram sobra no escopo da usina
    let mut nao_rateado_a: BTreeMap<&str, f64> = BTreeMap::new();
    let mut nao_rateado_n: BTreeMap<&str, f64> = BTreeMap::new();
    for u in ctx.usinas.iter() {
        let inj = ctx.injetada(u);
        let sa: f64 = linhas.iter().filter(|l| l.usina_id == u.id).map(|l| l.pct_atual).sum::<f64>().min(100.0);
        let sn: f64 = linhas.iter().filter(|l| l.usina_id == u.id).map(|l| l.pct_novo).sum();
        nao_rateado_a.insert(u.id.as_str(), (1.0 - sa / 100.0).max(0.0) * inj);
        nao_rateado_n.insert(u.id.as_str(), (1.0 - sn / 100.0).max(0.0) * inj);
    }

    // escopos: TOTAL, cada distribuidora, cada usina
    // concessões pelo nome canônico; o escopo leva a primeira grafia encontrada
    let mut escopos: Vec<String> = vec!["TOTAL".into()];
    for u in ctx.usinas.iter() {
        if !escopos.iter().skip(1).any(|e| norm(e) == norm(&u.distribuidora)) {
            escopos.push(u.distribuidora.clone());
        }
    }
    for u in ctx.usinas.iter() {
        escopos.push(u.id.clone());
    }
    let dist_usina: BTreeMap<&str, &str> =
        ctx.usinas.iter().map(|u| (u.id.as_str(), u.distribuidora.as_str())).collect();
    let usina_ids: BTreeSet<&str> = ctx.usinas.iter().map(|u| u.id.as_str()).collect();

    // A simulação de cada UC (saldo, sobra e descoberto mês a mês) não depende do escopo:
    // roda uma vez só; cada escopo apenas soma as UCs que lhe pertencem, na mesma ordem.
    let lista: Vec<&UcProj> = ucs.values().collect();
    let dist_de = |id: Option<&str>| id.and_then(|id| dist_usina.get(id)).map(|d| norm(d));
    let dist_a: Vec<Option<String>> = lista.iter().map(|u| dist_de(u.usina_atual)).collect();
    let dist_n: Vec<Option<String>> = lista.iter().map(|u| dist_de(u.usina_nova)).collect();
    let mut st_a: Vec<f64> = lista.iter().map(|u| u.saldo).collect();
    let mut st_n: Vec<f64> = st_a.clone();
    // passos[t][k] = [saldo atual, saldo novo, sobra atual, descoberto atual, sobra nova, descoberto novo]
    let passos: Vec<Vec<[f64; 6]>> = (0..rot.len())
        .map(|t| {
            lista
                .iter()
                .enumerate()
                .map(|(k, u)| {
                    let (ca, cn) = credito_mes(u, &inj_base, &saz, t, vig);
                    let (sa, da) = passo(&mut st_a[k], ca, u.h);
                    let (sn, dn) = passo(&mut st_n[k], cn, u.h);
                    [st_a[k], st_n[k], sa, da, sn, dn]
                })
                .collect()
        })
        .collect();

    escopos
        .into_iter()
        .map(|esc| {
            let e = esc.as_str();
            let ne = norm(e);
            let eh_usina = usina_ids.contains(e);
            // pertence ao escopo no cenário atual / novo
            let pertence = |id: Option<&str>, d: &Option<String>| -> bool {
                match (e, id) {
                    ("TOTAL", Some(_)) => true,
                    (_, Some(id)) if eh_usina => id == e,
                    (_, Some(_)) => d.as_deref() == Some(ne.as_str()),
                    _ => false,
                }
            };
            let no_a: Vec<bool> = lista.iter().zip(&dist_a).map(|(u, d)| pertence(u.usina_atual, d)).collect();
            let no_n: Vec<bool> = lista.iter().zip(&dist_n).map(|(u, d)| pertence(u.usina_nova, d)).collect();
            // para sobra/descoberto em TOTAL e distribuidora, a base é a união (UC fora do rateio
            // continua consumindo); por usina, só as UCs atribuídas no cenário
            let na_uniao: Vec<bool> = lista.iter().map(|u| if e == "TOTAL" { true } else if eh_usina { false } else { norm(&u.dist) == ne }).collect();
            let abertura_a: f64 = lista.iter().zip(&no_a).filter(|(_, &b)| b).map(|(u, _)| u.saldo).sum();
            let abertura_n: f64 = lista.iter().zip(&no_n).filter(|(_, &b)| b).map(|(u, _)| u.saldo).sum();
            let no_escopo = |id: &str| e == "TOTAL" || id == e || (!eh_usina && dist_usina.get(id).map(|d| norm(d)) == Some(ne.clone()));
            let extra = |m: &BTreeMap<&str, f64>, t: usize| -> f64 {
                m.iter()
                    .filter(|(id, _)| no_escopo(id))
                    .map(|(id, v)| v * saz.get(id).and_then(|s| s.get(t)).copied().unwrap_or(1.0))
                    .sum()
            };
            let pontos = rot
                .iter()
                .enumerate()
                .map(|(t, mes)| {
                    let extra_a = extra(&nao_rateado_a, t);
                    let extra_n = if t < vig { extra_a } else { extra(&nao_rateado_n, t) };
                    let mut a = Acum::default();
                    for (k, p) in passos[t].iter().enumerate() {
                        if no_a[k] {
                            a.saldo_a += p[0];
                        }
                        if no_n[k] {
                            a.saldo_n += p[1];
                        }
                        if na_uniao[k] || (eh_usina && no_a[k]) {
                            a.sobra_a += p[2];
                            a.desc_a += p[3];
                        }
                        if na_uniao[k] || (eh_usina && no_n[k]) {
                            a.sobra_n += p[4];
                            a.desc_n += p[5];
                        }
                    }
                    PontoProjecao {
                        mes: mes.clone(),
                        saldo_atual_kwh: a.saldo_a,
                        saldo_novo_kwh: a.saldo_n,
                        sobra_atual_kwh: a.sobra_a + extra_a,
                        sobra_novo_kwh: a.sobra_n + extra_n,
                        descoberto_atual_kwh: a.desc_a,
                        descoberto_novo_kwh: a.desc_n,
                    }
                })
                .collect();
            Projecao { escopo: esc, abertura_atual_kwh: abertura_a, abertura_novo_kwh: abertura_n, pontos }
        })
        .collect()
}

/// Comparação no MESMO universo de UCs (todas as linhas, inclusive as retiradas, que seguem
/// consumindo o próprio saldo com crédito novo zero).
#[derive(Debug, Default, Clone, Copy)]
pub struct Universo {
    pub saldo_fim_atual: f64,
    pub saldo_fim_novo: f64,
    /// Valor (R$) do saldo a mais convertido em desconto no horizonte (atual − novo), tarifa por UC
    /// (a implausível da base vale a mediana da distribuidora).
    pub saldo_convertido_rs: f64,
}

pub fn universo(ctx: &Ctx, linhas: &[Linha]) -> Universo {
    let ucs = montar_filtro(ctx, linhas, true);
    // mesma sazonalidade e mesma vigência da projeção
    let n = ctx.p.horizonte_meses as usize;
    let vig = ctx.p.meses_ate_vigencia as usize;
    let saz = fatores_sazonais(ctx, n);
    let inj: BTreeMap<&str, f64> = ctx.usinas.iter().map(|u| (u.id.as_str(), ctx.injetada(u))).collect();
    let mut r = Universo::default();
    for u in ucs.values() {
        let (mut sa, mut sn) = (u.saldo, u.saldo);
        for k in 0..n {
            let (ca, cn) = credito_mes(u, &inj, &saz, k, vig);
            passo(&mut sa, ca, u.h);
            passo(&mut sn, cn, u.h);
        }
        r.saldo_fim_atual += sa;
        r.saldo_fim_novo += sn;
        r.saldo_convertido_rs += (sa - sn) * u.tarifa;
    }
    r
}
