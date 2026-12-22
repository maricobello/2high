//! Horizonte por usina ("meses para zerar o saldo"), re-rateio agendado e trajetória planejada.

use rateio_core::*;

/// Assinatura completa do resultado (percentuais + indicadores) para comparar com o golden.
fn digest(r: &Resultado) -> String {
    let k = &r.kpis;
    let pcts: Vec<String> = r.linhas.iter().map(|l| format!("{}:{}:{:.2}", l.usina_id, l.instalacao, l.pct_novo)).collect();
    format!(
        "efic {:.6} desc {:.3} sobra {:.3} saldo_fim {:.3} pcts {}",
        k.eficiencia_nova, k.descoberto_novo_kwh, k.sobra_novo_kwh, k.saldo_fim_universo_novo_kwh, pcts.join(",")
    )
}

/// Demo com histórico de 12 meses e injeção sazonal (para o golden cobrir o perfil sazonal).
#[allow(clippy::approx_constant)] // 0,5236 fixo: o golden foi gravado com ele
fn demo_sazonal(seed: u64) -> Entrada {
    let mut e = demo::gerar(seed);
    for (i, u) in e.ucs.iter_mut().enumerate() {
        let h = u.compensavel_kwh_mes;
        let amp = 0.1 + 0.03 * (i % 13) as f64;
        u.historico_compensavel_kwh = (0..12).map(|j| Some(h * (1.0 + amp * ((j + i) as f64 * 0.5236).cos()))).collect();
    }
    for u in e.usinas.iter_mut() {
        let b = if u.injetada_media_kwh > 0.0 { u.injetada_media_kwh } else { u.gerada_media_kwh };
        u.injetada_prevista_kwh = (0..24).map(|k| b * (1.0 + 0.18 * ((k + 1) as f64 * 0.5236).cos())).collect();
    }
    e
}

fn fixo(mut e: Entrada) -> Entrada {
    e.params.metodo = Metodo::Personalizado;
    e.params.horizonte_por_usina = false;
    e
}

#[test]
fn desligado_e_identico_ao_metodo_de_horizonte_fixo() {
    let mut atual = String::new();
    for seed in 1..=10u64 {
        for (nome, e) in [("demo", demo::gerar(seed)), ("sazonal", demo_sazonal(seed))] {
            let r = calcular(&fixo(e));
            atual.push_str(&format!("{seed} {nome} {}\n", digest(&r)));
        }
    }
    let caminho = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/golden/personalizado_fixo.txt");
    if std::env::var("ATUALIZAR_GOLDEN_FIXO").is_ok() {
        std::fs::write(caminho, &atual).unwrap();
        return;
    }
    let esperado = std::fs::read_to_string(caminho).expect("golden ausente");
    for (a, b) in esperado.lines().zip(atual.lines()) {
        assert_eq!(a, b, "horizonte_por_usina=false mudou o resultado");
    }
    assert_eq!(esperado.lines().count(), atual.lines().count());
}

// ---------------- casos sintéticos

fn usina(id: &str, consumo_total: f64, inj: f64) -> Usina {
    Usina {
        id: id.into(), nome: format!("U{id}"), distribuidora: "D1".into(), cliente: "X".into(),
        contratada_kwh_mes: consumo_total, gerada_media_kwh: inj, injetada_media_kwh: inj,
        periodo_media: "jan–nov/26".into(), potencia_kw: 1000.0, modalidade: "autoconsumo_remoto".into(),
        titular_cnpj_raiz: "11111111".into(), injetada_prevista_kwh: Vec::new(),
    }
}
fn uc(inst: &str, usina: &str, pct: f64, saldo: f64, h: f64) -> Uc {
    Uc {
        instalacao: inst.into(), apelido: inst.into(), usina_id: Some(usina.into()), pct_atual: pct,
        saldo_kwh: saldo, compensavel_kwh_mes: h, distribuidora: "D1".into(), ativa: true, tem_fatura: true,
        subgrupo: "B3".into(), tarifa_rs_kwh: 0.9, fixa_zero: false, titular_cnpj_raiz: "11111111".into(),
        historico_compensavel_kwh: vec![],
    }
}

/// Usina "1": 10 UCs de 1.000 kWh/mês, 4 delas com 5.000 kWh de saldo; injeção 8.500 (falta 1.500/mês).
/// Usina "2": 5 UCs sem saldo, injeção = consumo.
fn caso(metodo: Metodo) -> Entrada {
    let mut ucs: Vec<Uc> = (0..10).map(|i| uc(&format!("a{i}"), "1", 10.0, if i < 4 { 5000.0 } else { 0.0 }, 1000.0)).collect();
    ucs.extend((0..5).map(|i| uc(&format!("b{i}"), "2", 20.0, 0.0, 1000.0)));
    let mut e = Entrada {
        competencia: "2026-11".into(),
        usinas: vec![usina("1", 10_000.0, 8_500.0), usina("2", 5_000.0, 5_000.0)],
        ucs,
        params: Params::default(),
    };
    e.params.metodo = metodo;
    e.params.horizonte_meses = 12; // projeção longa o bastante para conferir o plano
    e.params.horizonte_otimizacao_meses = 6; // padrão de quem não tem saldo
    e
}
fn usina_res<'a>(r: &'a Resultado, id: &str) -> &'a UsinaResultado {
    r.usinas.iter().find(|u| u.id == id).unwrap()
}

#[test]
fn saldo_planejado_bate_com_a_projecao_do_motor() {
    for m in [Metodo::Personalizado, Metodo::Classico, Metodo::Otimizado] {
        let e = caso(m);
        let r = calcular(&e);
        let vig = e.params.meses_ate_vigencia as usize;
        for id in ["1", "2"] {
            let u = usina_res(&r, id);
            let proj = r.projecoes.iter().find(|p| p.escopo == id).unwrap();
            assert_eq!(u.saldo_planejado_kwh.len(), u.horizonte_meses as usize);
            assert!(proj.pontos.len() >= vig + 6);
            for (j, s) in u.saldo_planejado_kwh.iter().enumerate().take(proj.pontos.len() - vig) {
                let p = proj.pontos[vig + j].saldo_novo_kwh;
                assert!((s - p).abs() < 1e-6, "{m:?} usina {id} mês {j}: plano {s} × projeção {p}");
            }
        }
    }
}

#[test]
fn classico_e_otimizado_tambem_trazem_o_plano() {
    for m in [Metodo::Classico, Metodo::Otimizado] {
        let r = calcular(&caso(m));
        for u in &r.usinas {
            assert!(u.horizonte_meses >= 3 && u.horizonte_meses <= 12, "{m:?} {u:?}");
            assert_eq!(u.saldo_planejado_kwh.len(), u.horizonte_meses as usize);
            assert!(u.proximo_rateio.starts_with("202"));
        }
        // desligado: todos no horizonte padrão
        let mut e = caso(m);
        e.params.horizonte_por_usina = false;
        assert!(calcular(&e).usinas.iter().all(|u| u.horizonte_meses == 6));
    }
}

#[test]
fn campos_novos_no_json_em_camel_case() {
    let j = serde_json::to_string(&calcular(&caso(Metodo::Personalizado))).unwrap();
    for c in ["\"mesesParaZerar\"", "\"horizonteMeses\"", "\"proximoRateio\"", "\"saldoPlanejadoKwh\"", "\"horizontePorUsina\"", "\"ganhoRerateioRsMes\"", "\"ganhoMinimoRerateioRsMes\""] {
        assert!(j.contains(c), "{c}");
    }
}

#[test]
fn quinhentas_ucs_com_curva_de_rerateio_em_menos_de_300ms() {
    // pior caso: saldo grande e crédito sobrando ⇒ nunca zera ⇒ testa todos os horizontes (3..12)
    let n = 500;
    let mut u = usina("1", 1_500_000.0, 1_800_000.0);
    u.injetada_prevista_kwh = (0..13).map(|k| 1_800_000.0 * (1.0 + 0.15 * (k as f64 * 0.5).cos())).collect();
    let ucs: Vec<Uc> = (0..n)
        .map(|i| {
            let h = 1000.0 + (i * 37 % 3000) as f64;
            let mut x = uc(&format!("{i:05}"), "1", 100.0 / n as f64, h * (i % 11) as f64, h);
            x.tarifa_rs_kwh = 0.8 + (i % 17) as f64 * 0.01;
            x.historico_compensavel_kwh = (0..12).map(|j| Some(h * (1.0 + 0.3 * ((j + i) as f64 * 0.52).sin()))).collect();
            x
        })
        .collect();
    let e = Entrada { competencia: "2026-11".into(), usinas: vec![u], ucs, params: Params::default() };
    let _ = calcular(&e);
    let t = std::time::Instant::now();
    let r = calcular(&e);
    let ms = t.elapsed().as_secs_f64() * 1e3;
    let us = usina_res(&r, "1");
    assert_eq!(us.ganho_rerateio_rs_mes.len(), 12);
    println!("500 UCs, plano + curva de re-rateio (12 re-otimizações por iteração): {ms:.1} ms");
    let limite = if cfg!(debug_assertions) { 8000.0 } else { 300.0 };
    assert!(ms < limite, "{ms:.1} ms");
}

// ---------------- re-rateio por arrependimento (saldo UC a UC)

/// Usina com 4 UCs (kWh/mês): A 10.000 com 3 meses de saldo; B 20.000 com 11,5 meses de saldo;
/// C e D 10.000 sem saldo. Injeção 23.000 (falta crédito). O saldo AGREGADO só chega a 1 mês de
/// consumo no mês 9, mas A zera no mês 3 com a lista do Otimizado e passa a pagar 9.000 kWh/mês.
fn caso_regret(metodo: Metodo) -> Entrada {
    let ucs = vec![
        uc("A", "1", 4.35, 30_000.0, 10_000.0),
        uc("B", "1", 8.70, 230_000.0, 20_000.0),
        uc("C", "1", 43.48, 0.0, 10_000.0),
        uc("D", "1", 43.47, 0.0, 10_000.0),
    ];
    let mut e = Entrada { competencia: "2026-11".into(), usinas: vec![usina("1", 50_000.0, 23_000.0)], ucs, params: Params::default() };
    e.params.metodo = metodo;
    e.params.horizonte_meses = 12;
    e.params.horizonte_otimizacao_meses = 6;
    e
}
fn linha<'a>(r: &'a Resultado, inst: &str) -> &'a Linha {
    r.linhas.iter().find(|l| l.instalacao == inst).unwrap()
}

#[test]
fn uc_que_zera_cedo_antecipa_o_rerateio_mesmo_com_saldo_agregado_alto() {
    let r = calcular(&caso_regret(Metodo::Otimizado));
    let u = usina_res(&r, "1");
    // o agregado escondia: o saldo somado só fica ≤ 1 mês de consumo no mês 9 …
    assert!(u.meses_para_zerar.is_some_and(|m| m >= 8), "{:?}", u.meses_para_zerar);
    // … mas a UC A zera no mês 3 e passa a pagar: refazer já ganha ≥ R$ 300/mês
    assert_eq!(linha(&r, "A").meses_para_zerar, Some(3));
    assert!(u.ganho_rerateio_rs_mes[2] >= 300.0, "{:?}", u.ganho_rerateio_rs_mes);
    assert_eq!(u.horizonte_meses, 3, "re-rateio no mínimo (3), não no mês do agregado");
    assert_eq!(u.proximo_rateio, "2027-02");
    // no mês do re-rateio o saldo agregado ainda é alto (> 1 mês de consumo da usina)
    assert!(*u.saldo_planejado_kwh.last().unwrap() > 50_000.0);
    // o Personalizado já entrega um plano sem esse arrependimento (B fica no mínimo e usa o saldo)
    let p = calcular(&caso_regret(Metodo::Personalizado));
    let up = usina_res(&p, "1");
    assert!(up.ganho_rerateio_rs_mes.iter().all(|g| *g < 300.0), "{:?}", up.ganho_rerateio_rs_mes);
    assert_eq!(linha(&p, "B").pct_novo, 0.01);
}

#[test]
fn ganho_de_rerateio_nunca_e_negativo() {
    for seed in 1..=5 {
        for e in [demo::gerar(seed), demo_sazonal(seed)] {
            for m in [Metodo::Personalizado, Metodo::Otimizado, Metodo::Classico] {
                let mut x = e.clone();
                x.params.metodo = m;
                let r = calcular(&x);
                for u in &r.usinas {
                    assert_eq!(u.ganho_rerateio_rs_mes.len(), 12);
                    assert!(u.ganho_rerateio_rs_mes.iter().all(|g| *g >= 0.0 && g.is_finite()), "{m:?} {}: {:?}", u.id, u.ganho_rerateio_rs_mes);
                }
            }
        }
    }
}

#[test]
fn limiar_maior_nunca_antecipa_o_rerateio() {
    for seed in 1..=4 {
        let mut anterior: Option<Vec<String>> = None;
        for limiar in [0.0, 300.0, 3_000.0, 30_000.0, 1e9] {
            let mut e = demo_sazonal(seed);
            e.params.ganho_minimo_rerateio_rs_mes = limiar;
            let r = calcular(&e);
            let prox: Vec<String> = r.usinas.iter().map(|u| u.proximo_rateio.clone()).collect();
            if let Some(a) = &anterior {
                for (x, y) in a.iter().zip(&prox) {
                    assert!(y >= x, "semente {seed}, limiar {limiar}: {y} antes de {x}");
                }
            }
            if limiar >= 1e9 {
                assert!(r.usinas.iter().all(|u| u.horizonte_meses == 12), "sem ganho suficiente: máximo");
            }
            anterior = Some(prox);
        }
    }
}

#[test]
fn meses_para_zerar_por_uc_bate_com_a_projecao() {
    // usina só com A (saldo) e C, D sem saldo, sem sobra: o saldo da usina na projeção é o de A
    let ucs = vec![uc("A", "1", 10.0, 30_000.0, 10_000.0), uc("C", "1", 45.0, 0.0, 10_000.0), uc("D", "1", 45.0, 0.0, 10_000.0)];
    for m in [Metodo::Otimizado, Metodo::Personalizado] {
        let mut e = Entrada { competencia: "2026-11".into(), usinas: vec![usina("1", 30_000.0, 20_000.0)], ucs: ucs.clone(), params: Params::default() };
        e.params.metodo = m;
        e.params.horizonte_meses = 12;
        let r = calcular(&e);
        let proj = r.projecoes.iter().find(|p| p.escopo == "1").unwrap();
        let vig = e.params.meses_ate_vigencia as usize;
        let lim = (0.01_f64 * 30_000.0).max(1.0);
        let esperado = (0..12 - vig).find(|j| proj.pontos[vig + j].saldo_novo_kwh <= lim + 1e-9).map(|j| j as u32 + 1);
        assert_eq!(linha(&r, "A").meses_para_zerar, esperado, "{m:?}");
        assert!(esperado.is_some());
        assert_eq!(linha(&r, "C").meses_para_zerar, None, "sem saldo: None");
    }
}

#[test]
fn plano_vale_ate_o_rerateio_e_respeita_os_limites() {
    for seed in 1..=4 {
        for (min, max) in [(3u32, 12u32), (5, 8), (9, 9)] {
            let mut e = demo_sazonal(seed);
            e.params.horizonte_min_meses = min;
            e.params.horizonte_max_meses = max;
            let r = calcular(&e);
            for u in &r.usinas {
                assert!(u.horizonte_meses >= min && u.horizonte_meses <= max, "{} {}", u.id, u.horizonte_meses);
                assert_eq!(u.saldo_planejado_kwh.len(), u.horizonte_meses as usize);
                assert_eq!(u.proximo_rateio, personalizado::competencia_mais(&e.competencia, u.horizonte_meses as i64));
            }
        }
    }
}
