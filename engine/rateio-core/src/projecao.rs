//! Saldo projetado (memorial): cenário atual × novo rateio, mês a mês.
//!
//! Por UC e mês: crédito novo = rateio% × injetada; necessidade = compensável − crédito;
//! se necessidade > 0, uso = min(saldo, necessidade) e o resto é consumo descoberto;
//! senão a sobra vira saldo. Créditos novos são os mesmos nos dois cenários
//! (Σ injetada das usinas): o que não é rateado conta como sobra.

use std::collections::{BTreeMap, BTreeSet};

use crate::engine::Ctx;
use crate::model::*;

const EPS: f64 = 1e-9;
const MESES: [&str; 12] = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/// Tarifa usada quando a UC não traz R$/kWh (estimativa B3 com tributos).
pub const TARIFA_PADRAO: f64 = 0.85;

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
    let mut m: BTreeMap<&str, UcProj> = BTreeMap::new();
    let mut melhor_atual: BTreeMap<&str, f64> = BTreeMap::new();
    for l in linhas.iter().filter(|l| todas || l.pct_atual > EPS || l.pct_novo > EPS) {
        let i = inj.get(l.usina_id.as_str()).copied().unwrap_or(0.0);
        let e = m.entry(l.instalacao.as_str()).or_insert_with(|| UcProj {
            saldo: l.saldo_kwh,
            h: l.compensavel_kwh_mes,
            tarifa: if l.tarifa_rs_kwh > EPS { l.tarifa_rs_kwh } else { TARIFA_PADRAO },
            credito_atual: 0.0,
            credito_novo: 0.0,
            usina_atual: None,
            usina_nova: None,
            dist: String::new(),
        });
        e.credito_atual += l.pct_atual / 100.0 * i * fat.get(l.usina_id.as_str()).copied().unwrap_or(1.0);
        e.credito_novo += l.pct_novo / 100.0 * i;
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
    let rot = rotulos(competencia, n);
    let ucs = montar(ctx, linhas);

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
    let mut escopos: Vec<String> = vec!["TOTAL".into()];
    for u in ctx.usinas.iter() {
        if !escopos.contains(&u.distribuidora) {
            escopos.push(u.distribuidora.clone());
        }
    }
    for u in ctx.usinas.iter() {
        escopos.push(u.id.clone());
    }
    let dist_usina: BTreeMap<&str, &str> =
        ctx.usinas.iter().map(|u| (u.id.as_str(), u.distribuidora.as_str())).collect();
    let usina_ids: BTreeSet<&str> = ctx.usinas.iter().map(|u| u.id.as_str()).collect();

    escopos
        .into_iter()
        .map(|esc| {
            let e = esc.as_str();
            let eh_usina = usina_ids.contains(e);
            // pertence ao escopo no cenário atual / novo
            let no_a = |u: &UcProj| -> bool {
                match (e, u.usina_atual) {
                    ("TOTAL", Some(_)) => true,
                    (_, Some(id)) if eh_usina => id == e,
                    (_, Some(id)) => dist_usina.get(id).copied() == Some(e),
                    _ => false,
                }
            };
            let no_n = |u: &UcProj| -> bool {
                match (e, u.usina_nova) {
                    ("TOTAL", Some(_)) => true,
                    (_, Some(id)) if eh_usina => id == e,
                    (_, Some(id)) => dist_usina.get(id).copied() == Some(e),
                    _ => false,
                }
            };
            // para sobra/descoberto em TOTAL e distribuidora, a base é a união (UC fora do rateio
            // continua consumindo); por usina, só as UCs atribuídas no cenário
            let na_uniao = |u: &UcProj| -> bool {
                if e == "TOTAL" {
                    true
                } else if eh_usina {
                    false
                } else {
                    u.dist == e
                }
            };
            let mut st_a: Vec<f64> = ucs.values().map(|u| u.saldo).collect();
            let mut st_n: Vec<f64> = st_a.clone();
            let abertura_a: f64 = ucs.values().filter(|u| no_a(u)).map(|u| u.saldo).sum();
            let abertura_n: f64 = ucs.values().filter(|u| no_n(u)).map(|u| u.saldo).sum();
            let extra_a: f64 = nao_rateado_a
                .iter()
                .filter(|(id, _)| e == "TOTAL" || **id == e || dist_usina.get(*id).copied() == Some(e))
                .map(|(_, v)| v)
                .sum();
            let extra_n: f64 = nao_rateado_n
                .iter()
                .filter(|(id, _)| e == "TOTAL" || **id == e || dist_usina.get(*id).copied() == Some(e))
                .map(|(_, v)| v)
                .sum();
            let pontos = rot
                .iter()
                .map(|mes| {
                    let mut a = Acum::default();
                    for (k, u) in ucs.values().enumerate() {
                        let (sa, da) = passo(&mut st_a[k], u.credito_atual, u.h);
                        let (sn, dn) = passo(&mut st_n[k], u.credito_novo, u.h);
                        if no_a(u) {
                            a.saldo_a += st_a[k];
                        }
                        if no_n(u) {
                            a.saldo_n += st_n[k];
                        }
                        if na_uniao(u) || (eh_usina && no_a(u)) {
                            a.sobra_a += sa;
                            a.desc_a += da;
                        }
                        if na_uniao(u) || (eh_usina && no_n(u)) {
                            a.sobra_n += sn;
                            a.desc_n += dn;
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
    /// Valor (R$) do saldo a mais convertido em desconto no horizonte (atual − novo), tarifa por UC.
    pub saldo_convertido_rs: f64,
}

pub fn universo(ctx: &Ctx, linhas: &[Linha]) -> Universo {
    let ucs = montar_filtro(ctx, linhas, true);
    let mut r = Universo::default();
    for u in ucs.values() {
        let (mut sa, mut sn) = (u.saldo, u.saldo);
        for _ in 0..ctx.p.horizonte_meses {
            passo(&mut sa, u.credito_atual, u.h);
            passo(&mut sn, u.credito_novo, u.h);
        }
        r.saldo_fim_atual += sa;
        r.saldo_fim_novo += sn;
        r.saldo_convertido_rs += (sa - sn) * u.tarifa;
    }
    r
}
