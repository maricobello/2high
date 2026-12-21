//! Comparação em R$ no histórico real: aplica o rateio (atual e novo) ao consumo de cada mês do histórico
//! das UCs e mede quanto do crédito do mês virou economia na hora e quanto sobrou (vira saldo parado).
//! A injetada é a mesma nos dois lados (média da usina); o que varia é o consumo, mês a mês.
//! UC em mais de uma usina recebe a soma dos créditos e compensa uma vez só (por instalação).

use std::collections::BTreeMap;

use crate::engine::Ctx;
use crate::model::*;

/// Roda o backtest quando alguma UC traz histórico; None sem histórico.
pub fn backtest(ctx: &Ctx, e: &Entrada, linhas: &[Linha]) -> Option<Backtest> {
    let meses = e.ucs.iter().map(|u| u.historico_compensavel_kwh.len()).max().unwrap_or(0);
    if meses == 0 {
        return None;
    }
    // histórico, média e tarifa por instalação (a mesma UC em duas usinas tem o mesmo consumo)
    let mut por_inst: BTreeMap<&str, &Uc> = BTreeMap::new();
    for u in &e.ucs {
        let atual = por_inst.get(u.instalacao.as_str());
        if atual.is_none_or(|a| a.historico_compensavel_kwh.iter().flatten().count() < u.historico_compensavel_kwh.iter().flatten().count()) {
            por_inst.insert(u.instalacao.as_str(), u);
        }
    }
    let injetada: BTreeMap<&str, f64> = ctx.usinas.iter().map(|u| (u.id.as_str(), ctx.injetada(u))).collect();
    // mesma tarifa da projeção: a implausível da base vale a mediana da distribuidora
    let refs = crate::projecao::RefTarifa::de(ctx, linhas);
    let dist: BTreeMap<&str, &str> = ctx.usinas.iter().map(|u| (u.id.as_str(), u.distribuidora.as_str())).collect();
    let tarifa = |l: &Linha| refs.tarifa(l.tarifa_rs_kwh, dist.get(l.usina_id.as_str()).copied().unwrap_or(""));
    let estavel = |inst: &str| por_inst.get(inst).and_then(|u| u.estabilidade()).is_some_and(|cv| cv <= ctx.p.cv_estavel);
    let cenario = |pct: &dyn Fn(&Linha) -> f64| -> CenarioBacktest {
        // crédito do mês por instalação (soma das usinas) e tarifa da linha
        let mut credito: BTreeMap<&str, (f64, f64)> = BTreeMap::new();
        for l in linhas {
            let c = pct(l) / 100.0 * injetada.get(l.usina_id.as_str()).copied().unwrap_or(0.0);
            if c <= 0.0 {
                continue;
            }
            let t = credito.entry(l.instalacao.as_str()).or_insert((0.0, tarifa(l)));
            t.0 += c;
        }
        let total: f64 = credito.values().map(|(c, _)| c).sum();
        let em_estaveis: f64 = credito.iter().filter(|(i, _)| estavel(i)).map(|(_, (c, _))| c).sum();
        let mut aproveitado = 0.0;
        let mut sobra = 0.0;
        let mut rs_mes = vec![0.0; meses];
        for (inst, (c, tarifa)) in &credito {
            let uc = por_inst.get(inst);
            let media = uc.map(|u| u.compensavel_kwh_mes.max(0.0)).unwrap_or(0.0);
            for (m, rs) in rs_mes.iter_mut().enumerate() {
                // mês sem fatura: usa a média da UC
                let consumo = uc.and_then(|u| u.historico_compensavel_kwh.get(m).copied().flatten()).filter(|v| v.is_finite() && *v >= 0.0).unwrap_or(media);
                let usado = c.min(consumo);
                aproveitado += usado;
                sobra += c - usado;
                *rs += usado * tarifa;
            }
        }
        let n = meses as f64;
        CenarioBacktest {
            aproveitado_kwh_mes: aproveitado / n,
            sobra_kwh_mes: sobra / n,
            economia_rs_mes: rs_mes.iter().sum::<f64>() / n,
            economia_rs_pior_mes: rs_mes.iter().copied().fold(f64::INFINITY, f64::min),
            economia_rs_por_mes: rs_mes,
            credito_em_estaveis: if total > 0.0 { (em_estaveis / total).max(0.0) } else { 0.0 },
        }
    };
    let com_hist: Vec<&&Uc> = por_inst.values().filter(|u| u.estabilidade().is_some()).collect();
    Some(Backtest {
        meses,
        ucs_com_historico: com_hist.len(),
        ucs_estaveis: com_hist.iter().filter(|u| u.estabilidade().is_some_and(|cv| cv <= ctx.p.cv_estavel)).count(),
        atual: cenario(&|l| l.pct_atual),
        novo: cenario(&|l| l.pct_novo),
    })
}
