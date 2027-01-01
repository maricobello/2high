//! Validação do lote (critério de pronto) + checagens regulatórias.

use std::collections::{BTreeMap, BTreeSet};

use crate::engine::{br, mesma_distribuidora, norm};
use crate::model::*;

const EPS: f64 = 1e-9;

pub const FONTE_REN1000: &str = "Lei 14.300/2022 art. 14; REN ANEEL 1.000/2021 art. 655-G (redação REN 1.059/2023)";
pub const FONTE_LEI14300: &str = "Lei 14.300/2022";
pub const FONTE_METODO: &str = "Metodologia de rateio (regras do ciclo)";

fn v(codigo: &str, descricao: &str, sev: Severidade, detalhe: String, fonte: &str) -> Validacao {
    Validacao {
        codigo: codigo.into(),
        descricao: descricao.into(),
        severidade: sev,
        detalhe,
        fonte: fonte.into(),
    }
}

fn ok_ou(cond_ok: bool, sev_falha: Severidade) -> Severidade {
    if cond_ok {
        Severidade::Ok
    } else {
        sev_falha
    }
}

/// Modalidade em que a usina e as beneficiárias têm o mesmo titular.
const REMOTO: &str = "autoconsumo_remoto";

/// "1 UC", "1.200 UCs".
fn ucs(n: usize) -> String {
    format!("{} UC{}", br(n as f64, 0), if n > 1 { "s" } else { "" })
}

/// Os 12 primeiros e quantos faltam: o aviso cabe na tela e no PDF.
fn lista<T: AsRef<str>>(itens: &[T]) -> String {
    let mostra: Vec<&str> = itens.iter().take(12).map(|x| x.as_ref()).collect();
    let resto = itens.len() - mostra.len();
    format!("{}{}", mostra.join(", "), if resto > 0 { format!(" e mais {}", br(resto as f64, 0)) } else { String::new() })
}

pub fn validar(e: &Entrada, r: &Resultado) -> Vec<Validacao> {
    let p = &e.params;
    let mut out = vec![];

    // V01 soma 100% por usina com UCs
    let erradas: Vec<String> = r
        .usinas
        .iter()
        .filter(|u| u.ucs_novo > 0 && (u.soma_pct_novo - 100.0).abs() > 0.001)
        .map(|u| format!("{} ({}%)", u.nome, br(u.soma_pct_novo, 2)))
        .collect();
    out.push(v(
        "V01",
        "Σ novo rateio por usina = 100,00%",
        ok_ou(erradas.is_empty(), Severidade::Erro),
        if erradas.is_empty() { format!("{} usinas fecham em 100,00%", r.usinas.iter().filter(|u| u.ucs_novo > 0).count()) } else { erradas.join("; ") },
        FONTE_REN1000,
    ));

    // V01b usina com injeção e nenhuma beneficiária
    let vazias: Vec<&str> = r
        .usinas
        .iter()
        .filter(|u| u.injetada_media_kwh > EPS && u.ucs_novo == 0)
        .map(|u| u.nome.as_str())
        .collect();
    out.push(v(
        "V01b",
        "Toda usina com injeção tem beneficiárias",
        ok_ou(vazias.is_empty(), Severidade::Erro),
        if vazias.is_empty() { "ok".into() } else { format!("sem nenhuma UC no novo rateio: {}", vazias.join(", ")) },
        FONTE_REN1000,
    ));

    // V02 nenhuma UC com rateio > 0 em duas usinas
    let mut cont: BTreeMap<&str, usize> = BTreeMap::new();
    for l in r.linhas.iter().filter(|l| l.pct_novo > EPS) {
        *cont.entry(l.instalacao.as_str()).or_default() += 1;
    }
    let dup: Vec<&str> = cont.iter().filter(|(_, n)| **n > 1).map(|(k, _)| *k).collect();
    out.push(v(
        "V02",
        "UC com rateio em duas usinas",
        ok_ou(dup.is_empty(), Severidade::Erro),
        if dup.is_empty() { "nenhuma".into() } else { dup.join(", ") },
        FONTE_METODO,
    ));

    // V03 UCs incluídas como novas sem saldo
    let novas_com_saldo: Vec<&str> = r
        .linhas
        .iter()
        .filter(|l| l.motivo == Motivo::NovaSemSaldo && l.pct_novo > EPS && l.saldo_kwh > EPS)
        .map(|l| l.instalacao.as_str())
        .collect();
    let n_novas = r.linhas.iter().filter(|l| l.motivo == Motivo::NovaSemSaldo && l.pct_novo > EPS).count();
    out.push(v(
        "V03",
        "UCs novas: todas sem saldo",
        ok_ou(novas_com_saldo.is_empty(), Severidade::Erro),
        if novas_com_saldo.is_empty() { format!("{} UCs novas, todas sem saldo", n_novas) } else { novas_com_saldo.join(", ") },
        FONTE_METODO,
    ));

    // V04 mínimo 0,01% para quem fica
    let abaixo: usize = r
        .linhas
        .iter()
        .filter(|l| l.acao != Acao::Zerar && l.pct_novo + EPS < p.pct_minimo)
        .count();
    out.push(v(
        "V04",
        "Nenhuma UC que permanece com 0,00%",
        ok_ou(abaixo == 0, Severidade::Erro),
        if abaixo == 0 { format!("mínimo {}% respeitado", br(p.pct_minimo, 2)) } else { format!("{} UCs abaixo do mínimo", abaixo) },
        FONTE_METODO,
    ));

    // V05 coerência ação × rateio
    let incoerentes = r
        .linhas
        .iter()
        .filter(|l| match l.acao {
            Acao::Incluir => !(l.pct_atual <= EPS && l.pct_novo > EPS),
            Acao::Manter => !(l.pct_atual > EPS && l.pct_novo > EPS),
            Acao::Zerar => !(l.pct_novo <= EPS),
        })
        .count();
    out.push(v(
        "V05",
        "Ação × (rateio atual → novo) coerente",
        ok_ou(incoerentes == 0, Severidade::Erro),
        if incoerentes == 0 { "Incluir 0→x, Manter x→y, Zerar x→0".into() } else { format!("{} linhas incoerentes", incoerentes) },
        FONTE_METODO,
    ));

    // V06 UC na mesma área de concessão da usina (autoconsumo remoto / geração compartilhada)
    let dist_usina: BTreeMap<&str, &str> = e.usinas.iter().map(|u| (u.id.as_str(), u.distribuidora.as_str())).collect();
    let fora: Vec<&str> = r
        .linhas
        .iter()
        .filter(|l| l.pct_novo > EPS)
        .filter(|l| dist_usina.get(l.usina_id.as_str()).map(|x| !mesma_distribuidora(&l.distribuidora, x)).unwrap_or(false))
        .map(|l| l.instalacao.as_str())
        .collect();
    let sinalizadas = r.linhas.iter().filter(|l| l.motivo == Motivo::OutraDistribuidora).count();
    out.push(v(
        "V06",
        "Beneficiárias na mesma área de concessão da usina",
        ok_ou(fora.is_empty(), Severidade::Erro),
        if fora.is_empty() {
            format!("ok; {} instalações de outra distribuidora zeradas e sinalizadas para correção na base", sinalizadas)
        } else {
            fora.join(", ")
        },
        FONTE_LEI14300,
    ));

    // V07 carga mínima
    let baixas: Vec<String> = r
        .usinas
        .iter()
        .filter(|u| u.contratada_kwh_mes > EPS && u.carga_nova + TOL_CARGA < p.carga_minima)
        .map(|u| format!("{} ({}%)", u.nome, br(u.carga_nova * 100.0, 1)))
        .collect();
    out.push(v(
        "V07",
        "Carga ≥ carga mínima do contrato",
        ok_ou(baixas.is_empty(), Severidade::Alerta),
        if baixas.is_empty() { format!("todas ≥ {}%", br(p.carga_minima * 100.0, 0)) } else { format!("abaixo: {}", baixas.join("; ")) },
        FONTE_METODO,
    ));

    // V08 ponte do saldo por concessão
    let ponte_ok = r.concessoes.iter().all(|c| {
        // mesma concessão pelo nome canônico; sem projeção da concessão, a ponte não é dada como fechada
        let proj = r.projecoes.iter().find(|x| x.escopo != "TOTAL" && norm(&x.escopo) == norm(&c.distribuidora));
        proj.map(|x| (x.abertura_novo_kwh - c.saldo_abertura_novo_kwh).abs() < 1.0).unwrap_or(false)
    });
    out.push(v(
        "V08",
        "Ponte do saldo: atual − saídas + entradas = abertura novo",
        ok_ou(ponte_ok, Severidade::Erro),
        if ponte_ok { format!("fecha nas {} concessões", r.concessoes.len()) } else { "não fecha".into() },
        FONTE_METODO,
    ));

    // V09 totais da concessão = soma das usinas
    let tot_ok = r.concessoes.iter().all(|c| {
        let s: f64 = r.usinas.iter().filter(|u| norm(&u.distribuidora) == norm(&c.distribuidora)).map(|u| u.compensavel_novo_kwh).sum();
        (s - c.compensavel_novo_kwh).abs() < 0.5
    });
    out.push(v(
        "V09",
        "Totais da concessão = soma das usinas",
        ok_ou(tot_ok, Severidade::Erro),
        if tot_ok { "iguais".into() } else { "divergem".into() },
        FONTE_METODO,
    ));

    // V10 créditos que vão vencer: saldo maior que a validade em meses de consumo
    let vencer: Vec<&Linha> = r
        .linhas
        .iter()
        .filter(|l| l.compensavel_kwh_mes > EPS && l.saldo_kwh / l.compensavel_kwh_mes > p.validade_credito_meses)
        .collect();
    let mut vist = BTreeSet::new();
    let kwh: f64 = vencer
        .iter()
        .filter(|l| vist.insert(l.instalacao.as_str()))
        .map(|l| l.saldo_kwh - p.validade_credito_meses * l.compensavel_kwh_mes)
        .sum();
    out.push(v(
        "V10",
        &format!("Saldo que vence antes de ser consumido (validade {} meses)", br(p.validade_credito_meses, 0)),
        ok_ou(vencer.is_empty(), Severidade::Alerta),
        if vencer.is_empty() {
            "nenhuma UC".into()
        } else {
            format!("{} UCs; ≈ {} kWh acima de {} meses de consumo: avaliar transferência de saldo/encerramento", vist.len(), br(kwh, 0), br(p.validade_credito_meses, 0))
        },
        FONTE_LEI14300,
    ));

    // V11 performance
    let perf: Vec<String> = r
        .usinas
        .iter()
        .filter(|u| u.abaixo_performance)
        .map(|u| format!("{} ({}%)", u.nome, br(u.performance * 100.0, 0)))
        .collect();
    out.push(v(
        "V11",
        "Performance da usina ≥ 80% do contratado",
        ok_ou(perf.is_empty(), Severidade::Alerta),
        if perf.is_empty() { "todas ≥ 80%".into() } else { format!("{} → carga limitada a {}%", perf.join("; "), br(p.teto_performance_baixa() * 100.0, 0)) },
        FONTE_METODO,
    ));

    // V12 injetada proxy
    let proxy: Vec<&str> = r.usinas.iter().filter(|u| u.injetada_proxy).map(|u| u.nome.as_str()).collect();
    out.push(v(
        "V12",
        "Injetada com fatura da usina",
        ok_ou(proxy.is_empty(), Severidade::Alerta),
        if proxy.is_empty() { "todas com média de faturas".into() } else { format!("proxy 100% da gerada: {}", proxy.join(", ")) },
        FONTE_METODO,
    ));

    // V13 autoconsumo remoto: beneficiária com o mesmo CNPJ raiz da geradora. Só confere quando os dois lados informam
    let usina_de: BTreeMap<&str, &Usina> = e.usinas.iter().map(|u| (u.id.as_str(), u)).collect();
    let tit_uc: BTreeMap<&str, &str> = e.ucs.iter().map(|u| (u.instalacao.as_str(), u.titular_cnpj_raiz.trim())).collect();
    // (linha com rateio, usina, titular da UC)
    let atendidas: Vec<(&Linha, &Usina, &str)> = r
        .linhas
        .iter()
        .filter(|l| l.pct_novo > EPS)
        .filter_map(|l| Some((l, *usina_de.get(l.usina_id.as_str())?, tit_uc.get(l.instalacao.as_str()).copied().unwrap_or(""))))
        .collect();
    let remotas: Vec<_> = atendidas.iter().filter(|(_, u, _)| !u.compartilha()).collect();
    let conferidas: Vec<_> = remotas.iter().filter(|(_, u, t)| !t.is_empty() && !u.titular_cnpj_raiz.trim().is_empty()).collect();
    let mut outro_titular: Vec<&str> = vec![];
    let mut sem_modalidade: BTreeMap<&str, usize> = BTreeMap::new();
    for (l, u, _) in conferidas.iter().filter(|(_, u, t)| *t != u.titular_cnpj_raiz.trim()) {
        if u.modalidade == REMOTO { outro_titular.push(&l.instalacao) } else { *sem_modalidade.entry(&u.nome).or_default() += 1 }
    }
    let (sev, detalhe) = if !outro_titular.is_empty() {
        (Severidade::Erro, format!("CNPJ diferente do da usina: {}", lista(&outro_titular)))
    } else if !sem_modalidade.is_empty() {
        let usinas: Vec<String> = sem_modalidade.iter().map(|(nome, n)| format!("{nome} ({})", ucs(*n))).collect();
        (Severidade::Alerta, format!("sem a modalidade da usina e com CNPJ diferente do dela, só vale se for geração compartilhada: {}", lista(&usinas)))
    } else if remotas.is_empty() && !atendidas.is_empty() {
        (Severidade::Ok, "não se aplica: geração compartilhada".into())
    } else if conferidas.is_empty() {
        (Severidade::Info, "não conferido: falta o CNPJ da usina ou das UCs".into())
    } else if conferidas.len() < remotas.len() {
        (Severidade::Ok, format!("{} de {} conferidas, as outras sem CNPJ", br(conferidas.len() as f64, 0), ucs(remotas.len())))
    } else {
        (Severidade::Ok, format!("{} conferida{}", ucs(conferidas.len()), if conferidas.len() > 1 { "s" } else { "" }))
    };
    out.push(v("V13", "Autoconsumo remoto: beneficiária com o mesmo CNPJ raiz da geradora", sev, detalhe, "Lei 14.300/2022 art. 1º; REN 1.000/2021 art. 655-B"));

    // V14 GD III: compartilhada > 500 kW com titular >= 25% dos créditos. Até 500 kW não é, em nenhuma modalidade
    let mut gd3: Vec<String> = vec![];
    let mut sem_dados: Vec<&str> = vec![];
    for u in e.usinas.iter().filter(|u| u.modalidade != REMOTO && u.modalidade != "emuc" && !(u.potencia_kw > 0.0 && u.potencia_kw <= 500.0)) {
        let mut por_tit: BTreeMap<&str, f64> = BTreeMap::new();
        for (l, _, t) in atendidas.iter().filter(|(l, _, t)| l.usina_id == u.id && !t.is_empty()) {
            *por_tit.entry(t).or_default() += l.pct_novo;
        }
        if !u.compartilha() || u.potencia_kw <= 0.0 || por_tit.is_empty() {
            sem_dados.push(&u.nome);
            continue;
        }
        for (t, s) in por_tit.iter().filter(|(_, s)| **s >= 25.0) {
            gd3.push(format!("{}: titular {} com {}%", u.nome, t, br(*s, 2)));
        }
    }
    let (sev, detalhe) = if !gd3.is_empty() {
        (Severidade::Alerta, format!("{} → custo de rede maior (100% Fio B + parte do Fio A)", gd3.join("; ")))
    } else if !sem_dados.is_empty() {
        (Severidade::Info, format!("não conferido: falta a modalidade, a potência ou o CNPJ das UCs em {}", lista(&sem_dados)))
    } else {
        (Severidade::Ok, "nenhum enquadramento".into())
    };
    out.push(v("V14", "GD III: titular com ≥ 25% em geração compartilhada > 500 kW", sev, detalhe, "Lei 14.300/2022 art. 27 §1º"));

    // V15 carga acima do teto em usina com performance baixa
    let estouro: Vec<String> = r
        .usinas
        .iter()
        .filter(|u| u.abaixo_performance && u.incluidas > 0 && u.carga_nova > p.teto_performance_baixa() + TOL_CARGA)
        .map(|u| format!("{} ({}%)", u.nome, br(u.carga_nova * 100.0, 1)))
        .collect();
    out.push(v(
        "V15",
        "Usina com performance baixa não recebe carga acima do teto",
        ok_ou(estouro.is_empty(), Severidade::Alerta),
        if estouro.is_empty() { "ok".into() } else { estouro.join("; ") },
        FONTE_METODO,
    ));

    // V16 linhas apontando para usina não cadastrada
    out.push(v(
        "V16",
        "UCs ligadas a usina cadastrada",
        ok_ou(r.orfas.is_empty(), Severidade::Erro),
        if r.orfas.is_empty() { "ok".into() } else { format!("usina não encontrada: {}", r.orfas.join(", ")) },
        FONTE_METODO,
    ));

    // V17 energia contratada cadastrada
    let sem_contrato: Vec<&str> =
        e.usinas.iter().filter(|u| u.contratada_kwh_mes <= EPS).map(|u| u.nome.as_str()).collect();
    out.push(v(
        "V17",
        "Energia contratada cadastrada em todas as usinas",
        ok_ou(sem_contrato.is_empty(), Severidade::Erro),
        if sem_contrato.is_empty() { "ok".into() } else { sem_contrato.join(", ") },
        FONTE_METODO,
    ));

    // V18 distribuidora informada nas UCs do rateio
    let sem_dist = r.linhas.iter().filter(|l| l.pct_novo > EPS && l.distribuidora.trim().is_empty()).count();
    let usinas_sem: Vec<&str> = e.usinas.iter().filter(|u| u.distribuidora.trim().is_empty()).map(|u| u.nome.as_str()).collect();
    let mut det: Vec<String> = vec![];
    if sem_dist > 0 {
        det.push(format!("{} UCs sem distribuidora", sem_dist));
    }
    if !usinas_sem.is_empty() {
        det.push(format!("usina(s) sem distribuidora: {}", usinas_sem.join(", ")));
    }
    out.push(v(
        "V18",
        "Distribuidora informada nas UCs do novo rateio",
        ok_ou(det.is_empty(), Severidade::Alerta),
        if det.is_empty() { "ok".into() } else { format!("{}: mesma concessão não verificada", det.join("; ")) },
        FONTE_LEI14300,
    ));

    // V19 a mesma instalação duas vezes na mesma usina: conta uma vez (a primeira linha)
    let rep: Vec<String> = crate::engine::repetidas_na_usina(&e.ucs)
        .into_iter()
        .map(|i| {
            let u = &e.ucs[i];
            let nome = e.usinas.iter().find(|x| u.usina_id.as_deref() == Some(x.id.as_str())).map_or("", |x| x.nome.as_str());
            format!("{} ({})", u.instalacao, nome)
        })
        .collect();
    out.push(v(
        "V19",
        "Instalação repetida na mesma usina",
        ok_ou(rep.is_empty(), Severidade::Alerta),
        if rep.is_empty() { "nenhuma".into() } else { format!("{} linha(s) repetida(s), contadas uma vez: {}; corrigir o cadastro", rep.len(), rep.join(", ")) },
        FONTE_METODO,
    ));

    // I01 rateio atual < 100% (informativo)
    let atual: Vec<String> = r
        .usinas
        .iter()
        .filter(|u| u.ucs_atual > 0 && (u.soma_pct_atual - 100.0).abs() > 0.005)
        .map(|u| format!("{} ({}%)", u.nome, br(u.soma_pct_atual, 2)))
        .collect();
    out.push(v(
        "I01",
        "Rateio atual da base soma 100%",
        if atual.is_empty() {
            Severidade::Ok
        } else if r.usinas.iter().any(|u| u.soma_pct_atual > 100.005) {
            Severidade::Alerta
        } else {
            Severidade::Info
        },
        if atual.is_empty() { "todas".into() } else { atual.join("; ") },
        FONTE_METODO,
    ));

    // I02 prazo regulatório
    out.push(v(
        "I02",
        "Envio da nova lista à distribuidora",
        Severidade::Info,
        "Pedido feito pelo titular da geradora; a nova lista vale a partir do ciclo de faturamento seguinte (REN 655-G §1º). Algumas distribuidoras pedem 30 dias de antecedência: enviar até a data de corte. Sem limite de frequência na regra vigente (CP ANEEL 43/2026 propõe permanência mínima de 12 meses).".into(),
        FONTE_REN1000,
    ));
    out
}
