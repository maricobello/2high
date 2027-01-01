use rateio_core::engine::{arredondar_100, colunas_lm, water_filling};
use rateio_core::*;

fn usina(id: &str, dist: &str, contratada: f64, gerada: f64) -> Usina {
    Usina {
        id: id.into(), nome: format!("U{id}"), distribuidora: dist.into(), cliente: "X".into(),
        contratada_kwh_mes: contratada, gerada_media_kwh: gerada, injetada_media_kwh: gerada,
        periodo_media: "jan–nov/26".into(), potencia_kw: 1000.0, modalidade: "autoconsumo_remoto".into(),
        titular_cnpj_raiz: "11111111".into(), injetada_prevista_kwh: Vec::new(),
    }
}
fn uc(inst: &str, usina: Option<&str>, pct: f64, saldo: f64, h: f64, dist: &str) -> Uc {
    Uc {
        instalacao: inst.into(), apelido: inst.into(), usina_id: usina.map(|s| s.into()), pct_atual: pct,
        saldo_kwh: saldo, compensavel_kwh_mes: h, distribuidora: dist.into(), ativa: true, tem_fatura: true,
        subgrupo: "B3".into(), tarifa_rs_kwh: 0.9, fixa_zero: false, titular_cnpj_raiz: "11111111".into(),
        historico_compensavel_kwh: vec![],
    }
}
fn entrada(usinas: Vec<Usina>, ucs: Vec<Uc>) -> Entrada {
    Entrada { competencia: "2026-11".into(), usinas, ucs, params: Params::default() }
}
fn linha<'a>(r: &'a Resultado, usina: &str, inst: &str) -> &'a Linha {
    r.linhas.iter().find(|l| l.usina_id == usina && l.instalacao == inst).expect("linha")
}

#[test]
fn arredondamento_soma_100_e_minimo() {
    let v = arredondar_100(&[1000.0, 1.0, 0.0001, 333.0, 333.0], 0.01);
    let s: f64 = v.iter().sum();
    assert!((s - 100.0).abs() < 1e-9, "soma {s}");
    assert!(v.iter().all(|x| *x >= 0.01));
    assert!(v.iter().all(|x| ((x * 100.0).round() - x * 100.0).abs() < 1e-9), "2 casas");
}

#[test]
fn formula_classica_l_m() {
    let p = Params::default();
    // sem saldo: M = H
    assert_eq!(colunas_lm(0.0, 1000.0, true, &p), (0.0, 1000.0));
    // saldo 2000, carga excede: L = 600, M = 400
    assert_eq!(colunas_lm(2000.0, 1000.0, true, &p), (600.0, 400.0));
    // L > H → M = 10% H
    let (l, m) = colunas_lm(5000.0, 1000.0, true, &p);
    assert_eq!(l, 1500.0);
    assert_eq!(m, 100.0);
    // carga não excede: L = 0
    assert_eq!(colunas_lm(2000.0, 1000.0, false, &p), (0.0, 1000.0));
    // saldo > 12 meses: zera
    assert_eq!(colunas_lm(13000.0, 1000.0, true, &p), (0.0, 0.0));
}

#[test]
fn water_filling_nao_passa_de_h_quando_ha_folga() {
    let w = water_filling(&[100.0, 1000.0], &[1000.0, 1000.0], 1500.0);
    assert!((w[0] - 500.0).abs() < 1e-6 && (w[1] - 1000.0).abs() < 1e-6, "{w:?}");
    // escassez: proporcional à demanda
    assert_eq!(water_filling(&[100.0, 1000.0], &[1000.0, 1000.0], 500.0), vec![100.0, 1000.0]);
}

#[test]
fn criterios_de_zerar() {
    let mut ucs = vec![
        uc("ok", Some("1"), 20.0, 0.0, 1000.0, "D1"),
        uc("saldo13", Some("1"), 20.0, 13_000.0, 1000.0, "D1"),
        uc("semcons", Some("1"), 20.0, 0.0, 0.0, "D1"),
        uc("outra", Some("1"), 20.0, 0.0, 1000.0, "D2"),
        uc("desat", Some("1"), 10.0, 0.0, 1000.0, "D1"),
        uc("semfat", Some("1"), 10.0, 0.0, 1000.0, "D1"),
    ];
    ucs[4].ativa = false;
    ucs[5].tem_fatura = false;
    let r = calcular(&entrada(vec![usina("1", "D1", 1100.0, 1000.0)], ucs));
    assert_eq!(linha(&r, "1", "ok").acao, Acao::Manter);
    assert_eq!(linha(&r, "1", "ok").pct_novo, 100.0);
    for (i, m) in [("saldo13", Motivo::SaldoAcimaLimite), ("semcons", Motivo::SemConsumoCompensavel),
                   ("outra", Motivo::OutraDistribuidora), ("desat", Motivo::Desativada), ("semfat", Motivo::SemFatura)] {
        let l = linha(&r, "1", i);
        assert_eq!((l.acao, l.motivo), (Acao::Zerar, m), "{i}");
        assert_eq!(l.pct_novo, 0.0);
    }
}

#[test]
fn duplicidade_fica_na_usina_de_maior_rateio() {
    let r = calcular(&entrada(
        vec![usina("1", "D", 1000.0, 1000.0), usina("2", "D", 1000.0, 1000.0)],
        vec![
            uc("a", Some("1"), 60.0, 0.0, 950.0, "D"),
            uc("dup", Some("1"), 40.0, 0.0, 100.0, "D"),
            uc("b", Some("2"), 90.0, 0.0, 900.0, "D"),
            uc("dup", Some("2"), 10.0, 0.0, 100.0, "D"),
        ],
    ));
    assert_eq!(linha(&r, "1", "dup").acao, Acao::Manter);
    let z = linha(&r, "2", "dup");
    assert_eq!((z.acao, z.motivo), (Acao::Zerar, Motivo::Duplicidade));
    assert!(z.motivo_texto.contains("U1"));
    assert!(r.validacoes.iter().find(|v| v.codigo == "V02").unwrap().severidade == Severidade::Ok);
}

#[test]
fn novas_so_sem_saldo_e_preenche_ate_carga_minima() {
    let r = calcular(&entrada(
        vec![usina("1", "D", 10_000.0, 9_500.0)],
        vec![
            uc("base", Some("1"), 100.0, 0.0, 5_000.0, "D"),
            uc("n1", None, 0.0, 0.0, 2_500.0, "D"),
            uc("n2", None, 0.0, 0.0, 2_000.0, "D"),
            uc("n3", None, 0.0, 0.0, 1_500.0, "D"),
            uc("comsaldo", None, 0.0, 900.0, 3_000.0, "D"),
            uc("outra", None, 0.0, 0.0, 3_000.0, "OUTRA"),
        ],
    ));
    let u = &r.usinas[0];
    assert!(u.carga_nova >= 0.90, "carga {}", u.carga_nova);
    assert!(u.carga_nova <= 1.00, "carga {}", u.carga_nova);
    assert!(!r.linhas.iter().any(|l| l.instalacao == "comsaldo" && l.pct_novo > 0.0));
    assert!(!r.linhas.iter().any(|l| l.instalacao == "outra" && l.pct_novo > 0.0));
    assert!(r.novas_nao_alocadas.iter().any(|l| l.instalacao == "comsaldo"));
    assert!(r.linhas.iter().filter(|l| l.acao == Acao::Incluir).all(|l| l.saldo_kwh == 0.0));
}

#[test]
fn performance_baixa_libera_e_transfere_na_concessao() {
    // U1 performance 70% e carga 120% → libera UCs sem saldo até ~90%; U2 com carga 60% recebe
    let mut ucs = vec![];
    for i in 0..12 { ucs.push(uc(&format!("a{i}"), Some("1"), 100.0 / 12.0, 0.0, 1_000.0, "D")); }
    for i in 0..6 { ucs.push(uc(&format!("b{i}"), Some("2"), 100.0 / 6.0, 0.0, 1_000.0, "D")); }
    let r = calcular(&entrada(vec![usina("1", "D", 10_000.0, 7_000.0), usina("2", "D", 10_000.0, 9_500.0)], ucs));
    let u1 = &r.usinas[0];
    let u2 = &r.usinas[1];
    assert!(u1.abaixo_performance);
    assert!((u1.carga_nova - 0.90).abs() < 0.0001, "u1 {}", u1.carga_nova);
    assert_eq!(u1.liberadas, 3);
    assert_eq!(u2.realocadas_entrada, 3);
    assert!((u2.carga_nova - 0.90).abs() < 0.0001, "u2 {}", u2.carga_nova);
    assert!(r.linhas.iter().any(|l| l.motivo == Motivo::LiberadaPerformance && l.motivo_texto.contains("transferida para U2")));
}

#[test]
fn demo_passa_em_todas_as_validacoes_bloqueantes() {
    for seed in [1u64, 7, 42, 2026] {
        let r = calcular(&demo::gerar(seed));
        let erros: Vec<_> = r.validacoes.iter().filter(|v| v.severidade == Severidade::Erro).collect();
        assert!(erros.is_empty(), "seed {seed}: {erros:?}");
        for u in r.usinas.iter().filter(|u| u.ucs_novo > 0) {
            assert!((u.soma_pct_novo - 100.0).abs() < 1e-6);
        }
    }
}

#[test]
fn otimizado_tem_eficiencia_maior_ou_igual_ao_classico() {
    let mut e = demo::gerar(7);
    e.params.metodo = Metodo::Classico;
    let c = calcular(&e);
    e.params.metodo = Metodo::Otimizado;
    let o = calcular(&e);
    assert!(o.kpis.eficiencia_nova + 1e-9 >= c.kpis.eficiencia_nova);
    assert!(o.kpis.descoberto_novo_kwh <= c.kpis.descoberto_novo_kwh + 1e-6);
}

// ---------------- casos de borda da revisão GD

#[test]
fn duplicidade_vencedora_zerada_fica_na_outra_usina() {
    // 60% em U1 (D1), 10% em U2 (D2); a UC é da D2 → zera em U1 por distribuidora e FICA em U2
    let r = calcular(&entrada(
        vec![usina("1", "D1", 1000.0, 1000.0), usina("2", "D2", 1000.0, 1000.0)],
        vec![
            uc("a", Some("1"), 40.0, 0.0, 900.0, "D1"),
            uc("dup", Some("1"), 60.0, 0.0, 300.0, "D2"),
            uc("b", Some("2"), 90.0, 0.0, 700.0, "D2"),
            uc("dup", Some("2"), 10.0, 0.0, 300.0, "D2"),
        ],
    ));
    assert_eq!(linha(&r, "1", "dup").motivo, Motivo::OutraDistribuidora);
    assert_eq!(linha(&r, "2", "dup").acao, Acao::Manter);
    assert!(linha(&r, "2", "dup").pct_novo > 0.0);
}

#[test]
fn usina_sem_beneficiaria_e_erro() {
    let r = calcular(&entrada(
        vec![usina("1", "D", 1000.0, 1000.0)],
        vec![uc("a", Some("1"), 50.0, 20_000.0, 1000.0, "D"), uc("b", Some("1"), 50.0, 0.0, 0.0, "D")],
    ));
    assert_eq!(r.validacoes.iter().find(|v| v.codigo == "V01b").unwrap().severidade, Severidade::Erro);
}

#[test]
fn preenchimento_nunca_passa_do_teto() {
    // performance 70%, carga 80%, só existe uma UC nova enorme: não entra
    let r = calcular(&entrada(
        vec![usina("1", "D", 10_000.0, 7_000.0)],
        vec![uc("a", Some("1"), 100.0, 0.0, 8_000.0, "D"), uc("grande", None, 0.0, 0.0, 6_000.0, "D")],
    ));
    assert!(r.usinas[0].carga_nova <= 0.92 + 1e-9, "carga {}", r.usinas[0].carga_nova);
    assert!(r.novas_nao_alocadas.iter().any(|l| l.instalacao == "grande"));
}

#[test]
fn rateio_atual_acima_de_100_nao_cria_credito() {
    let r = calcular(&entrada(
        vec![usina("1", "D", 2000.0, 1000.0)],
        vec![uc("a", Some("1"), 60.0, 0.0, 900.0, "D"), uc("b", Some("1"), 60.0, 0.0, 900.0, "D")],
    ));
    let t = r.projecoes.iter().find(|p| p.escopo == "TOTAL").unwrap();
    // crédito atual normalizado: 1000/mês para 1800 de consumo → nada sobra
    assert!(t.pontos.iter().all(|x| x.sobra_atual_kwh.abs() < 1e-6));
    assert!((t.pontos[0].descoberto_atual_kwh - 800.0).abs() < 1e-6);
    assert_eq!(r.validacoes.iter().find(|v| v.codigo == "I01").unwrap().severidade, Severidade::Alerta);
}

#[test]
fn uc_com_usina_inexistente_vira_erro() {
    let r = calcular(&entrada(
        vec![usina("1", "D", 1000.0, 1000.0)],
        vec![uc("a", Some("1"), 100.0, 0.0, 950.0, "D"), uc("orf", Some("9"), 100.0, 0.0, 500.0, "D")],
    ));
    let v = r.validacoes.iter().find(|v| v.codigo == "V16").unwrap();
    assert_eq!(v.severidade, Severidade::Erro);
    assert!(v.detalhe.contains("orf"));
}

#[test]
fn contrato_zero_nao_dispara_performance_nem_divide_por_zero() {
    let r = calcular(&entrada(vec![usina("1", "D", 0.0, 1000.0)], vec![uc("a", Some("1"), 100.0, 0.0, 950.0, "D")]));
    let u = &r.usinas[0];
    assert!(!u.abaixo_performance);
    assert!(u.carga_nova.is_finite() && u.carga_nova == 0.0);
    assert_eq!(r.validacoes.iter().find(|v| v.codigo == "V17").unwrap().severidade, Severidade::Erro);
}

#[test]
fn listada_com_zero_entra_como_reativada() {
    let r = calcular(&entrada(
        vec![usina("1", "D", 10_000.0, 9_500.0)],
        vec![uc("a", Some("1"), 100.0, 0.0, 6_000.0, "D"), uc("z", Some("1"), 0.0, 0.0, 3_000.0, "D")],
    ));
    let l = linha(&r, "1", "z");
    assert_eq!((l.acao, l.motivo), (Acao::Incluir, Motivo::Reativada));
}

#[test]
fn universo_igual_inclui_saldo_das_retiradas() {
    let r = calcular(&demo::gerar(7));
    let k = &r.kpis;
    assert!(k.saldo_saida_kwh > 0.0);
    // no mesmo universo o saldo final novo não "some" com as retiradas
    assert!(k.saldo_fim_universo_novo_kwh > k.saldo_fim_novo_kwh);
}

#[test]
fn otimizado_ganha_em_varias_sementes() {
    for seed in [1u64, 7, 42, 2026] {
        let mut e = demo::gerar(seed);
        e.params.metodo = Metodo::Classico;
        let c = calcular(&e);
        e.params.metodo = Metodo::Otimizado;
        let o = calcular(&e);
        assert!(o.kpis.eficiencia_nova + 1e-9 >= c.kpis.eficiencia_nova, "seed {seed}");
    }
}

#[test]
fn formula_classica_e_a_do_chefe() {
    // G=2000,H=1000 (L=600,M=400) e G=0,H=1000 (M=1000): N = 28,57% / 71,43%
    let mut e = entrada(
        vec![usina("1", "CEMIG", 2000.0, 1500.0)],
        vec![uc("A", Some("1"), 50.0, 2000.0, 1000.0, "CEMIG"), uc("B", Some("1"), 50.0, 0.0, 1000.0, "CEMIG")],
    );
    e.params.metodo = Metodo::Classico;
    let r = calcular(&e);
    assert_eq!(linha(&r, "1", "A").pct_novo, 28.57);
    assert_eq!(linha(&r, "1", "B").pct_novo, 71.43);
}

#[test]
fn distribuidora_com_grafia_diferente_e_a_mesma() {
    let r = calcular(&entrada(
        vec![usina("1", "Enel SP", 1000.0, 1000.0)],
        vec![uc("A", Some("1"), 100.0, 0.0, 950.0, "ENEL-SP")],
    ));
    assert_eq!(linha(&r, "1", "A").acao, Acao::Manter);
}

#[test]
fn sazonalidade_muda_a_projecao_mes_a_mes() {
    let mut u = usina("1", "CEMIG", 1000.0, 1000.0);
    let base = calcular(&entrada(vec![u.clone()], vec![uc("A", Some("1"), 100.0, 0.0, 1000.0, "CEMIG")]));
    u.injetada_prevista_kwh = vec![500.0, 1500.0];
    let saz = calcular(&entrada(vec![u], vec![uc("A", Some("1"), 100.0, 0.0, 1000.0, "CEMIG")]));
    let pb = &base.projecoes.iter().find(|p| p.escopo == "TOTAL").unwrap().pontos;
    let ps = &saz.projecoes.iter().find(|p| p.escopo == "TOTAL").unwrap().pontos;
    assert!(pb[0].descoberto_novo_kwh.abs() < 1e-6);
    assert!((ps[0].descoberto_novo_kwh - 500.0).abs() < 1e-6, "{:?}", ps[0]);
    assert!((ps[1].sobra_novo_kwh - 500.0).abs() < 1e-6, "{:?}", ps[1]);
    // 3º mês em diante volta para a média
    assert!(ps[2].descoberto_novo_kwh.abs() < 1e-6 && ps[2].sobra_novo_kwh.abs() < 1e-6);
}

#[test]
fn carteira_transfere_excedente_para_usina_abaixo_do_minimo() {
    // U1: contrato 1000, carga 130% (UCs sem saldo de 100); U2: contrato 1000, carga 70%
    let mut ucs: Vec<Uc> = (0..13).map(|i| uc(&format!("A{i}"), Some("1"), 100.0 / 13.0, 0.0, 100.0, "CEMIG")).collect();
    ucs.extend((0..7).map(|i| uc(&format!("B{i}"), Some("2"), 100.0 / 7.0, 0.0, 100.0, "CEMIG")));
    let r = calcular(&entrada(vec![usina("1", "CEMIG", 1000.0, 1000.0), usina("2", "CEMIG", 1000.0, 1000.0)], ucs));
    let carga = |id: &str| -> f64 {
        r.linhas.iter().filter(|l| l.usina_id == id && l.pct_novo > 0.0).map(|l| l.compensavel_kwh_mes).sum::<f64>() / 1000.0
    };
    assert!(carga("2") + 1e-9 >= 0.9, "U2 {}", carga("2"));
    assert!(carga("1") + 1e-9 >= 1.0, "U1 não pode cair abaixo da injetada: {}", carga("1"));
    let t: Vec<_> = r.linhas.iter().filter(|l| l.motivo == Motivo::TransferidaExcedente).collect();
    assert_eq!(t.len(), 2);
    assert!(t.iter().all(|l| l.motivo_texto.contains("transferida para")), "{:?}", t[0].motivo_texto);
    // nenhuma UC com rateio > 0 em duas usinas
    let mut vistos = std::collections::BTreeSet::new();
    assert!(r.linhas.iter().filter(|l| l.pct_novo > 0.0).all(|l| vistos.insert(l.instalacao.clone())));
}

#[test]
fn usina_sem_distribuidora_nao_troca_ucs_com_outras() {
    // mesmo cenário da carteira, mas sem distribuidora nas usinas: nada é transferido
    let mut ucs: Vec<Uc> = (0..13).map(|i| uc(&format!("A{i}"), Some("1"), 100.0 / 13.0, 0.0, 100.0, "")).collect();
    ucs.extend((0..7).map(|i| uc(&format!("B{i}"), Some("2"), 100.0 / 7.0, 0.0, 100.0, "")));
    let r = calcular(&entrada(vec![usina("1", "", 1000.0, 1000.0), usina("2", "", 1000.0, 1000.0)], ucs));
    assert!(r.linhas.iter().all(|l| l.motivo != Motivo::TransferidaExcedente && l.motivo != Motivo::Realocada));
    assert!(r.linhas.iter().filter(|l| l.usina_id == "2").all(|l| l.instalacao.starts_with('B')));
}


#[test]
fn liberacao_por_performance_chega_mais_perto_do_teto() {
    // contrato 1000, performance 70% (< 80%) → teto 90% = 900 kWh; carga 1300 → folga 400.
    // sem saldo: A 300, B 200, C 200. O guloso (maiores primeiro) libera só A (carga 100%);
    // a soma de subconjuntos libera B + C = 400 e a carga fecha em 90%.
    let ucs = vec![
        uc("A", Some("1"), 23.0, 0.0, 300.0, "D"),
        uc("B", Some("1"), 15.0, 0.0, 200.0, "D"),
        uc("C", Some("1"), 15.0, 0.0, 200.0, "D"),
        uc("S", Some("1"), 47.0, 3000.0, 600.0, "D"),
    ];
    let r = calcular(&entrada(vec![usina("1", "D", 1000.0, 700.0)], ucs));
    let mut lib: Vec<&str> = r.linhas.iter().filter(|l| l.motivo == Motivo::LiberadaPerformance).map(|l| l.instalacao.as_str()).collect();
    lib.sort();
    assert_eq!(lib, vec!["B", "C"]);
    let u = &r.usinas[0];
    assert!((u.carga_nova - 0.9).abs() < 1e-6, "carga nova {}", u.carga_nova);
}

#[test]
fn tarifa_implausivel_nao_infla_o_credito_convertido() {
    let base = demo::gerar(7);
    let conv = |e: &Entrada| calcular(e).kpis.saldo_convertido_rs;
    // tarifa plausível passa direto: tudo a 1,20 dá 1,2× o mesmo cálculo a 1,00
    let com = |t: f64| {
        let mut e = base.clone();
        for u in e.ucs.iter_mut() {
            u.tarifa_rs_kwh = t;
        }
        e
    };
    let (c1, c12) = (conv(&com(1.0)), conv(&com(1.2)));
    assert!(c1.abs() > 1.0, "demo sem crédito convertido: {c1}");
    assert!((c12 - 1.2 * c1).abs() < 1e-6 * c1.abs().max(1.0), "{c12} vs {c1}");
    // R$ 168/kWh numa UC (fatura acumulada na base): vale a mediana, o total não explode
    let mut e = com(1.0);
    let alvo = e.ucs.iter().max_by(|a, b| a.saldo_kwh.partial_cmp(&b.saldo_kwh).unwrap()).unwrap().instalacao.clone();
    e.ucs.iter_mut().filter(|u| u.instalacao == alvo).for_each(|u| u.tarifa_rs_kwh = 168.2);
    assert!((conv(&e) - c1).abs() < 1e-6 * c1.abs().max(1.0), "absurda deveria valer a mediana 1,00");
    // R$ 0,002/kWh também
    e.ucs.iter_mut().filter(|u| u.instalacao == alvo).for_each(|u| u.tarifa_rs_kwh = 0.002);
    assert!((conv(&e) - c1).abs() < 1e-6 * c1.abs().max(1.0));
}

#[test]
fn duplicidade_empatada_vai_para_a_usina_com_espaco_nao_para_o_menor_id() {
    // carteira repetida: as mesmas 8 UCs com o mesmo % em 4 usinas (caso CELPE). Antes ficavam todas na
    // usina de menor id e as outras 3 caíam a ~0% de carga; agora cada uma fica onde há espaço até a carga-alvo.
    let usinas = vec![
        usina("1", "D", 1000.0, 1000.0),
        usina("2", "D", 1000.0, 1000.0),
        usina("3", "D", 1000.0, 1000.0),
        usina("4", "D", 1000.0, 1000.0),
    ];
    let mut ucs = vec![];
    for k in 0..8 {
        for u in ["1", "2", "3", "4"] {
            ucs.push(uc(&format!("c{k}"), Some(u), 12.5, 0.0, 450.0, "D"));
        }
    }
    let r = calcular(&entrada(usinas, ucs));
    for u in &r.usinas {
        assert!(u.carga_nova >= 0.89 && u.carga_nova <= 0.91, "usina {} carga {}", u.id, u.carga_nova);
    }
    // cada UC continua em uma só usina
    for k in 0..8 {
        let n = r.linhas.iter().filter(|l| l.instalacao == format!("c{k}") && l.pct_novo > 0.0).count();
        assert_eq!(n, 1, "c{k} em {n} usinas");
    }
}

#[test]
fn uc_nova_vai_primeiro_para_a_usina_com_credito_sobrando() {
    // U1: carga 56% e injeção acima do consumo (sobra crédito). U2: carga 82% mas já consome mais do que gera.
    // Faltam UCs para as duas chegarem a 90%: a UC nova deve ir para U1, onde vira crédito compensado.
    let r = calcular(&entrada(
        vec![usina("1", "D", 1000.0, 900.0), usina("2", "D", 1000.0, 500.0)],
        vec![
            uc("a", Some("1"), 100.0, 0.0, 560.0, "D"),
            uc("b", Some("2"), 100.0, 0.0, 820.0, "D"),
            uc("n1", None, 0.0, 0.0, 60.0, "D"),
            uc("n2", None, 0.0, 0.0, 50.0, "D"),
        ],
    ));
    assert!(linha(&r, "1", "n1").pct_novo > 0.0);
    assert!(linha(&r, "1", "n2").pct_novo > 0.0);
    assert!(!r.linhas.iter().any(|l| l.usina_id == "2" && l.instalacao.starts_with('n') && l.pct_novo > 0.0));
}

#[test]
fn carteira_repetida_enche_primeiro_ate_a_injetada_de_cada_usina() {
    // 400 UCs iguais em 4 usinas, 960 MWh/mês; injetadas 170, 240, 380 e 170 MWh
    let usinas = vec![
        usina("11", "X", 160_000.0, 170_000.0),
        usina("12", "X", 470_000.0, 240_000.0),
        usina("13", "X", 360_000.0, 380_000.0),
        usina("14", "X", 410_000.0, 170_000.0),
    ];
    let mut ucs = vec![];
    for k in 0..400 {
        for u in ["11", "12", "13", "14"] {
            ucs.push(uc(&format!("c{k}"), Some(u), 0.25, 0.0, 2_400.0, "X"));
        }
    }
    let r = calcular(&entrada(usinas, ucs));
    for u in &r.usinas {
        let alocado = u.carga_nova * u.contratada_kwh_mes;
        // cada usina fica perto da própria injeção: sem crédito encalhado numa e consumo sem crédito na outra
        assert!((alocado / u.injetada_media_kwh - 1.0).abs() < 0.06, "usina {} alocado {} injetada {}", u.id, alocado, u.injetada_media_kwh);
    }
}

fn validacao<'a>(r: &'a Resultado, codigo: &str) -> &'a Validacao {
    r.validacoes.iter().find(|v| v.codigo == codigo).expect("validação")
}

#[test]
fn distribuidora_com_grafias_diferentes_e_a_mesma() {
    // "Enel-SP" na usina e "ENEL SP" na UC: mesma concessão (não zera e a V06 não acusa erro)
    let r = calcular(&entrada(vec![usina("1", "Enel-SP", 10_000.0, 9_500.0)], vec![uc("a", Some("1"), 100.0, 0.0, 9_200.0, "ENEL SP")]));
    assert!(linha(&r, "1", "a").pct_novo > 0.0);
    assert_eq!(validacao(&r, "V06").severidade, Severidade::Ok);
}

#[test]
fn usina_sem_distribuidora_nao_zera_as_ucs() {
    let r = calcular(&entrada(vec![usina("1", "", 10_000.0, 9_500.0)], vec![uc("a", Some("1"), 60.0, 0.0, 5_000.0, "D"), uc("b", Some("1"), 40.0, 0.0, 4_200.0, "D")]));
    assert!(r.linhas.iter().all(|l| l.motivo != Motivo::OutraDistribuidora && l.pct_novo > 0.0));
    assert_eq!(validacao(&r, "V06").severidade, Severidade::Ok);
    let v18 = validacao(&r, "V18");
    assert_eq!(v18.severidade, Severidade::Alerta);
    assert!(v18.detalhe.contains("U1"), "{}", v18.detalhe);
}

#[test]
fn sem_uc_que_caiba_na_falta_entra_a_menor_que_cabe_no_teto() {
    // carga 88%, falta 200 kWh: nenhuma nova cabe na falta; entra a de 300 (91%), não a de 1.000 (98%)
    let r = calcular(&entrada(
        vec![usina("1", "D", 10_000.0, 9_500.0)],
        vec![uc("base", Some("1"), 100.0, 0.0, 8_800.0, "D"), uc("media", None, 0.0, 0.0, 1_000.0, "D"), uc("pequena", None, 0.0, 0.0, 300.0, "D")],
    ));
    assert!(linha(&r, "1", "pequena").pct_novo > 0.0);
    assert!(!r.linhas.iter().any(|l| l.instalacao == "media" && l.pct_novo > 0.0));
    assert!((r.usinas[0].carga_nova - 0.91).abs() < 1e-9, "carga {}", r.usinas[0].carga_nova);
}

#[test]
fn uc_em_dois_pools_entra_em_uma_usina_so() {
    // "x" listada com 0% em duas usinas de concessões diferentes (UC sem distribuidora): entra numa só
    let r = calcular(&entrada(
        vec![usina("1", "D", 10_000.0, 9_500.0), usina("2", "E", 10_000.0, 9_500.0)],
        vec![
            uc("a", Some("1"), 100.0, 0.0, 8_500.0, "D"),
            uc("b", Some("2"), 100.0, 0.0, 8_500.0, "E"),
            uc("x", Some("1"), 0.0, 0.0, 800.0, ""),
            uc("x", Some("2"), 0.0, 0.0, 800.0, ""),
        ],
    ));
    let com_x = r.linhas.iter().filter(|l| l.instalacao == "x" && l.pct_novo > 0.0).count();
    assert_eq!(com_x, 1);
}

#[test]
fn carteira_da_concessao_respeita_o_titular_da_uc() {
    // doadora e recebedora do mesmo titular, mas as UCs da doadora são de outro CNPJ: não migram
    let mut ucs = vec![];
    for i in 0..12 {
        let mut u = uc(&format!("a{i}"), Some("1"), 100.0 / 12.0, 0.0, 1_000.0, "D");
        u.titular_cnpj_raiz = "22222222".into();
        ucs.push(u);
    }
    for i in 0..6 { ucs.push(uc(&format!("b{i}"), Some("2"), 100.0 / 6.0, 0.0, 1_000.0, "D")); }
    let r = calcular(&entrada(vec![usina("1", "D", 10_000.0, 9_500.0), usina("2", "D", 10_000.0, 9_500.0)], ucs));
    assert_eq!(r.usinas[1].realocadas_entrada, 0);
    assert!(r.linhas.iter().filter(|l| l.usina_id == "2" && l.pct_novo > 0.0).all(|l| l.instalacao.starts_with('b')));
}

/// Uma usina do titular 11111111 com duas UCs: a "a", do mesmo titular, e a "b", do titular dado.
fn duas_ucs(modalidade: &str, titular_usina: &str, titular_b: &str) -> Resultado {
    let mut u = usina("1", "D", 1_000.0, 1_000.0);
    u.modalidade = modalidade.into();
    u.titular_cnpj_raiz = titular_usina.into();
    let mut b = uc("b", Some("1"), 50.0, 0.0, 450.0, "D");
    b.titular_cnpj_raiz = titular_b.into();
    calcular(&entrada(vec![u], vec![uc("a", Some("1"), 50.0, 0.0, 450.0, "D"), b]))
}

#[test]
fn titular_da_beneficiaria_so_e_ok_quando_deu_para_conferir() {
    let v13 = |modalidade: &str, titular_usina: &str, titular_b: &str| {
        let r = duas_ucs(modalidade, titular_usina, titular_b);
        let v = validacao(&r, "V13");
        (v.severidade, v.detalhe.clone())
    };
    assert_eq!(v13("autoconsumo_remoto", "11111111", "11111111"), (Severidade::Ok, "2 UCs conferidas".into()));
    assert_eq!(v13("autoconsumo_remoto", "11111111", "22222222"), (Severidade::Erro, "CNPJ diferente do da usina: b".into()));
    assert_eq!(v13("autoconsumo_remoto", "11111111", ""), (Severidade::Ok, "1 de 2 UCs conferidas, as outras sem CNPJ".into()));
    assert_eq!(v13("autoconsumo_remoto", "", "22222222"), (Severidade::Info, "não conferido: falta o CNPJ da usina ou das UCs".into()));
    // sem a modalidade, CNPJ diferente pode ser geração compartilhada: não é erro, mas também não é ok
    assert_eq!(v13("", "11111111", "22222222"), (Severidade::Alerta, "sem a modalidade da usina e com CNPJ diferente do dela, só vale se for geração compartilhada: U1 (1 UC)".into()));
    assert_eq!(v13("", "11111111", "11111111"), (Severidade::Ok, "2 UCs conferidas".into()));
    assert_eq!(v13("compartilhada", "11111111", "22222222"), (Severidade::Ok, "não se aplica: geração compartilhada".into()));
}

#[test]
fn gd3_diz_quando_nao_deu_para_conferir() {
    let v14 = |modalidade: &str, potencia: f64, titular_uc: &str| {
        let mut u = usina("1", "D", 1_000.0, 1_000.0);
        u.modalidade = modalidade.into();
        u.potencia_kw = potencia;
        let mut a = uc("a", Some("1"), 100.0, 0.0, 950.0, "D");
        a.titular_cnpj_raiz = titular_uc.into();
        let r = calcular(&entrada(vec![u], vec![a]));
        let v = validacao(&r, "V14");
        (v.severidade, v.detalhe.clone())
    };
    assert_eq!(v14("autoconsumo_remoto", 0.0, ""), (Severidade::Ok, "nenhum enquadramento".into()));
    assert_eq!(v14("compartilhada", 1_000.0, "22222222").0, Severidade::Alerta);
    assert_eq!(v14("compartilhada", 300.0, "22222222"), (Severidade::Ok, "nenhum enquadramento".into()));
    let falta = (Severidade::Info, "não conferido: falta a modalidade, a potência ou o CNPJ das UCs em U1".to_string());
    assert_eq!(v14("", 0.0, "22222222"), falta);
    assert_eq!(v14("", 1_000.0, "22222222"), falta);
    assert_eq!(v14("compartilhada", 0.0, "22222222"), falta);
    assert_eq!(v14("compartilhada", 1_000.0, ""), falta);
    assert_eq!(v14("", 300.0, "22222222"), (Severidade::Ok, "nenhum enquadramento".into())); // até 500 kW não é GD III em nenhuma
}

#[test]
fn compartilhada_recebe_uc_nova_de_quem_ja_e_beneficiario_dela() {
    // a usina é do consórcio (11111111) e atende a consorciada 22222222
    let entra = |modalidade: &str, titular_nova: &str| {
        let mut u = usina("1", "D", 10_000.0, 9_500.0);
        u.modalidade = modalidade.into();
        let mut a = uc("a", Some("1"), 100.0, 0.0, 8_000.0, "D");
        a.titular_cnpj_raiz = "22222222".into();
        let mut nova = uc("nova", None, 0.0, 0.0, 1_000.0, "D");
        nova.titular_cnpj_raiz = titular_nova.into();
        calcular(&entrada(vec![u], vec![a, nova])).linhas.iter().any(|l| l.instalacao == "nova" && l.pct_novo > 0.0)
    };
    assert!(entra("compartilhada", "22222222"));
    assert!(entra("emuc", "22222222"));
    assert!(!entra("compartilhada", "33333333"), "quem não é do consórcio não entra");
    assert!(!entra("autoconsumo_remoto", "22222222"), "no remoto, só o titular da usina");
    assert!(entra("autoconsumo_remoto", "11111111"));
}

#[test]
fn compartilhada_troca_ucs_entre_usinas_do_mesmo_consorcio() {
    // a 1 tem consumo de sobra e a 2 está abaixo da carga: as duas do consórcio 11111111, com UCs das consorciadas
    let caso = |modalidade: &str| {
        let mut ucs = vec![];
        for i in 0..12 {
            let mut u = uc(&format!("a{i}"), Some("1"), 100.0 / 12.0, 0.0, 1_000.0, "D");
            u.titular_cnpj_raiz = "22222222".into();
            ucs.push(u);
        }
        for i in 0..6 {
            let mut u = uc(&format!("b{i}"), Some("2"), 100.0 / 6.0, 0.0, 1_000.0, "D");
            u.titular_cnpj_raiz = "33333333".into();
            ucs.push(u);
        }
        let mut usinas = vec![usina("1", "D", 10_000.0, 9_500.0), usina("2", "D", 10_000.0, 9_500.0)];
        usinas.iter_mut().for_each(|u| u.modalidade = modalidade.into());
        calcular(&entrada(usinas, ucs)).usinas[1].realocadas_entrada
    };
    assert_eq!(caso("autoconsumo_remoto"), 0);
    assert!(caso("compartilhada") > 0);
}

// ---------- releitura do motor: um teste por comportamento documentado no TDD (seção 9)

#[test]
fn saldo_de_exatamente_12_meses_fica() {
    // a regra zera só acima de 12 meses (estrito)
    let r = calcular(&entrada(vec![usina("1", "D", 1_100.0, 1_000.0)], vec![uc("a", Some("1"), 100.0, 12_000.0, 1_000.0, "D")]));
    assert_eq!(linha(&r, "1", "a").acao, Acao::Manter);
}

#[test]
fn uso_do_saldo_so_quando_o_consumo_passa_da_injecao() {
    let p = Params::default();
    // carga cabe na injeção: L = 0, M = H
    assert_eq!(colunas_lm(1_000.0, 500.0, false, &p), (0.0, 500.0));
    // carga passa da injeção: L = 30% do saldo
    let (l, m) = colunas_lm(1_000.0, 500.0, true, &p);
    assert!((l - 300.0).abs() < 1e-9 && (m - 200.0).abs() < 1e-9);
    // L maior que H: M = 10% de H
    assert_eq!(colunas_lm(3_000.0, 500.0, true, &p).1, 50.0);
}

#[test]
fn liberada_sem_destino_fica_disponivel_para_outros_projetos() {
    // performance 70% e carga 120%, sozinha na concessão: as liberadas não têm para onde ir
    let ucs: Vec<Uc> = (0..12).map(|i| uc(&format!("a{i}"), Some("1"), 100.0 / 12.0, 0.0, 1_000.0, "D")).collect();
    let r = calcular(&entrada(vec![usina("1", "D", 10_000.0, 7_000.0)], ucs));
    let lib: Vec<&Linha> = r.linhas.iter().filter(|l| l.motivo == Motivo::LiberadaPerformance).collect();
    assert_eq!(lib.len(), 3);
    assert!(lib.iter().all(|l| l.pct_novo == 0.0 && l.motivo_texto.contains("disponível para outros projetos")));
}

#[test]
fn listada_com_zero_sem_vaga_nao_aparece_e_segue_com_zero() {
    // usina já acima da carga mínima: a UC com 0% não entra e não vira linha
    let r = calcular(&entrada(
        vec![usina("1", "D", 10_000.0, 9_500.0)],
        vec![uc("a", Some("1"), 100.0, 0.0, 9_500.0, "D"), uc("z", Some("1"), 0.0, 0.0, 300.0, "D")],
    ));
    assert!(!r.linhas.iter().any(|l| l.instalacao == "z" && l.pct_novo > 0.0));
}

#[test]
fn empate_de_duplicidade_vai_para_a_usina_com_credito_sobrando() {
    // mesmo % nas duas: U2 tem crédito sobrando (injeção maior que o consumo), U1 não
    let r = calcular(&entrada(
        vec![usina("1", "D", 10_000.0, 9_000.0), usina("2", "D", 10_000.0, 9_500.0)],
        vec![
            uc("a", Some("1"), 50.0, 0.0, 9_000.0, "D"),
            uc("dup", Some("1"), 50.0, 0.0, 500.0, "D"),
            uc("b", Some("2"), 50.0, 0.0, 8_000.0, "D"),
            uc("dup", Some("2"), 50.0, 0.0, 500.0, "D"),
        ],
    ));
    assert!(linha(&r, "2", "dup").pct_novo > 0.0);
    assert_eq!(linha(&r, "1", "dup").motivo, Motivo::Duplicidade);
}

#[test]
fn otimizado_soma_100_e_nao_da_credito_acima_do_consumo_quando_o_consumo_cobre_a_injecao() {
    let otimizado = |ucs: Vec<Uc>| {
        let mut e = entrada(vec![usina("1", "D", 10_000.0, 9_500.0)], ucs);
        e.params.metodo = Metodo::Otimizado;
        calcular(&e)
    };
    // consumo (10.000) cobre a injeção (9.500): ninguém recebe acima do próprio consumo
    let r = otimizado(vec![uc("a", Some("1"), 50.0, 2_000.0, 4_000.0, "D"), uc("b", Some("1"), 50.0, 0.0, 6_000.0, "D")]);
    let soma: f64 = r.linhas.iter().map(|l| l.pct_novo).sum();
    assert!((soma - 100.0).abs() < 1e-9, "soma {soma}");
    for l in r.linhas.iter().filter(|l| l.pct_novo > 0.0) {
        // tolerância: 0,01 p.p. de arredondamento da injeção
        assert!(l.credito_novo_kwh <= l.compensavel_kwh_mes + 0.0001 * 9_500.0 + 1e-6, "{} {}", l.instalacao, l.credito_novo_kwh);
    }
    // consumo (9.000) abaixo da injeção: a sobra vai proporcional ao consumo, e a soma continua 100%
    let r = otimizado(vec![uc("a", Some("1"), 50.0, 2_000.0, 4_000.0, "D"), uc("b", Some("1"), 50.0, 0.0, 5_000.0, "D")]);
    let soma: f64 = r.linhas.iter().map(|l| l.pct_novo).sum();
    assert!((soma - 100.0).abs() < 1e-9, "soma {soma}");
    assert!(r.linhas.iter().all(|l| l.credito_novo_kwh >= l.compensavel_kwh_mes - 1e-6));
}

// ---------- auditoria original, itens 9 a 11

#[test]
fn concessao_com_grafias_diferentes_vira_um_resumo_so() {
    let r = calcular(&entrada(
        vec![usina("1", "Enel SP", 10_000.0, 9_500.0), usina("2", "ENEL-SP", 10_000.0, 9_500.0)],
        vec![uc("a", Some("1"), 100.0, 0.0, 9_200.0, "Enel SP"), uc("b", Some("2"), 100.0, 0.0, 9_200.0, "ENEL-SP")],
    ));
    assert_eq!(r.concessoes.len(), 1);
    assert_eq!(r.concessoes[0].usinas, 2);
    // projeção: TOTAL + 1 concessão + 2 usinas
    assert_eq!(r.projecoes.len(), 4);
}

#[test]
fn eficiencia_usa_a_mesma_sazonalidade_da_sobra() {
    // média 1.000/mês, mas a previsão concentra 2.000 kWh no 1º mês e zero nos outros:
    // a sobra (1.500) e a geração (2.000) ficam na mesma base → eficiência 25%
    let mut u = usina("1", "D", 600.0, 1_000.0);
    u.injetada_prevista_kwh = vec![2_000.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    let r = calcular(&entrada(vec![u], vec![uc("a", Some("1"), 100.0, 0.0, 500.0, "D")]));
    assert!((r.kpis.eficiencia_nova - 0.25).abs() < 1e-6, "eficiência {}", r.kpis.eficiencia_nova);
}

#[test]
fn uc_com_a_outra_linha_zerada_por_criterio_pode_ser_liberada() {
    // "dup" também está na usina 1 como outra distribuidora (zerada por critério): não é duplicidade de verdade,
    // então pode ser liberada pela usina 2 (performance 70%, carga 120%)
    let mut ucs = vec![uc("dup", Some("1"), 10.0, 0.0, 3_000.0, "OUTRA"), uc("x", Some("1"), 90.0, 0.0, 9_000.0, "D")];
    ucs.push(uc("dup", Some("2"), 25.0, 0.0, 3_000.0, "D"));
    for i in 0..9 { ucs.push(uc(&format!("c{i}"), Some("2"), 75.0 / 9.0, 500.0, 1_000.0, "D")); }
    let r = calcular(&entrada(vec![usina("1", "D", 10_000.0, 9_500.0), usina("2", "D", 10_000.0, 7_000.0)], ucs));
    let l = linha(&r, "2", "dup");
    assert_eq!(l.motivo, Motivo::LiberadaPerformance, "{:?}", l.motivo);
    assert!((r.usinas[1].carga_nova - 0.90).abs() < 1e-9, "carga {}", r.usinas[1].carga_nova);
}

fn com_historico(mut u: Uc, h: &[f64]) -> Uc {
    u.historico_compensavel_kwh = h.iter().map(|v| Some(*v)).collect();
    u
}

#[test]
fn estabilidade_e_a_variacao_do_consumo_e_pede_4_meses() {
    let estavel = com_historico(uc("e", None, 0.0, 0.0, 1_000.0, "D"), &[1_000.0; 6]);
    assert_eq!(estavel.estabilidade(), Some(0.0));
    let instavel = com_historico(uc("i", None, 0.0, 0.0, 1_000.0, "D"), &[0.0, 2_000.0, 0.0, 2_000.0]);
    assert!((instavel.estabilidade().unwrap() - 1.0).abs() < 1e-9, "desvio = média → 1,0");
    let curto = com_historico(uc("c", None, 0.0, 0.0, 1_000.0, "D"), &[1_000.0, 1_000.0, 1_000.0]);
    assert_eq!(curto.estabilidade(), None, "3 meses não bastam");
    let mut falhas = uc("f", None, 0.0, 0.0, 1_000.0, "D");
    falhas.historico_compensavel_kwh = vec![Some(1_000.0), None, Some(1_000.0), None, Some(1_000.0), Some(1_000.0)];
    assert_eq!(falhas.estabilidade(), Some(0.0), "mês sem fatura não entra na conta");
}

fn base_estavel() -> Entrada {
    // falta 3.000 kWh para a carga mínima; a maior UC que cabe é a instável
    entrada(
        vec![usina("1", "D", 10_000.0, 9_500.0)],
        vec![
            uc("base", Some("1"), 100.0, 0.0, 6_000.0, "D"),
            com_historico(uc("instavel", None, 0.0, 0.0, 3_000.0, "D"), &[1_000.0, 5_000.0, 1_000.0, 5_000.0, 3_000.0, 3_000.0]),
            com_historico(uc("estavel", None, 0.0, 0.0, 2_000.0, "D"), &[2_000.0; 6]),
            com_historico(uc("estavel2", None, 0.0, 0.0, 1_000.0, "D"), &[950.0, 1_050.0, 1_000.0, 1_000.0, 980.0, 1_020.0]),
        ],
    )
}

#[test]
fn cenario_estavel_completa_a_carga_com_as_ucs_estaveis() {
    let classico = calcular(&base_estavel());
    let inc = |r: &Resultado| -> Vec<String> { r.linhas.iter().filter(|l| l.acao == Acao::Incluir).map(|l| l.instalacao.clone()).collect() };
    assert_eq!(inc(&classico), vec!["instavel"], "regra padrão: a maior que cabe na falta");
    let mut e = base_estavel();
    e.params.prioridade_estavel = true;
    let estavel = calcular(&e);
    let mut i = inc(&estavel);
    i.sort();
    assert_eq!(i, vec!["estavel", "estavel2"], "Estável: as de consumo estável primeiro");
    assert!(estavel.usinas[0].carga_nova >= 0.90 - TOL_CARGA, "mesma carga mínima: {}", estavel.usinas[0].carga_nova);
    // na comparação em R$, o Estável aproveita mais do crédito do mês e deixa menos sobra
    let (bc, be) = (classico.backtest.unwrap(), estavel.backtest.unwrap());
    assert!(be.novo.sobra_kwh_mes < bc.novo.sobra_kwh_mes, "sobra {} × {}", be.novo.sobra_kwh_mes, bc.novo.sobra_kwh_mes);
    assert!(be.novo.economia_rs_mes > bc.novo.economia_rs_mes);
    assert!(be.novo.credito_em_estaveis > bc.novo.credito_em_estaveis);
}

#[test]
fn backtest_aplica_o_rateio_ao_consumo_de_cada_mes() {
    // injetada 1.000/mês, toda para uma UC; consumo 500 e 1.500: 500 + 1.000 aproveitados, 500 sobram
    let r = calcular(&entrada(
        vec![usina("1", "D", 1_100.0, 1_000.0)],
        vec![com_historico(uc("a", Some("1"), 100.0, 0.0, 1_000.0, "D"), &[500.0, 1_500.0])],
    ));
    let b = r.backtest.expect("com histórico");
    assert_eq!(b.meses, 2);
    assert!((b.atual.aproveitado_kwh_mes - 750.0).abs() < 1e-6);
    assert!((b.atual.sobra_kwh_mes - 250.0).abs() < 1e-6);
    assert!((b.atual.economia_rs_mes - 675.0).abs() < 1e-6, "tarifa 0,90");
    assert!((b.atual.economia_rs_pior_mes - 450.0).abs() < 1e-6);
    assert_eq!(b.atual.economia_rs_por_mes.len(), 2);
}

#[test]
fn sem_historico_nao_ha_backtest_e_o_cenario_estavel_nao_muda_nada() {
    let mut e = entrada(
        vec![usina("1", "D", 10_000.0, 9_500.0)],
        vec![uc("base", Some("1"), 100.0, 0.0, 6_000.0, "D"), uc("n1", None, 0.0, 0.0, 3_000.0, "D"), uc("n2", None, 0.0, 0.0, 2_000.0, "D")],
    );
    let a = calcular(&e);
    e.params.prioridade_estavel = true;
    let b = calcular(&e);
    assert!(a.backtest.is_none());
    let pct = |r: &Resultado| r.linhas.iter().map(|l| (l.instalacao.clone(), l.pct_novo)).collect::<Vec<_>>();
    assert_eq!(pct(&a), pct(&b));
}

#[test]
fn uc_em_duas_usinas_compensa_uma_vez_so_no_backtest() {
    // a mesma UC com 50% em cada usina: recebe 1.000 no total e consome 600 → 400 sobram, não 0
    let r = calcular(&entrada(
        vec![usina("1", "D", 1_100.0, 1_000.0), usina("2", "D", 1_100.0, 1_000.0)],
        vec![
            com_historico(uc("dup", Some("1"), 50.0, 0.0, 600.0, "D"), &[600.0; 4]),
            com_historico(uc("x", Some("1"), 50.0, 0.0, 900.0, "D"), &[900.0; 4]),
            com_historico(uc("dup", Some("2"), 50.0, 0.0, 600.0, "D"), &[600.0; 4]),
            com_historico(uc("y", Some("2"), 50.0, 0.0, 900.0, "D"), &[900.0; 4]),
        ],
    ));
    let b = r.backtest.unwrap();
    // atual: dup recebe 500 + 500 = 1.000 e usa 600; x e y recebem 500 cada e usam 500
    assert!((b.atual.aproveitado_kwh_mes - 1_600.0).abs() < 1e-6, "{}", b.atual.aproveitado_kwh_mes);
    assert!((b.atual.sobra_kwh_mes - 400.0).abs() < 1e-6);
}

#[test]
fn cenario_estavel_mantem_liberadas_da_empresa_antes_das_novas() {
    // U1 libera 3 UCs instáveis (performance 70%); U2 precisa de 3.000 kWh; há 3 UCs novas estáveis na base.
    // Regra padrão: a liberada (transferência interna) vem antes da nova; o Estável só desempata dentro do mesmo tipo.
    let instavel = [500.0, 1_500.0, 500.0, 1_500.0, 1_000.0, 1_000.0];
    let mut ucs = vec![];
    for i in 0..12 { ucs.push(com_historico(uc(&format!("a{i}"), Some("1"), 100.0 / 12.0, 0.0, 1_000.0, "D"), &instavel)); }
    for i in 0..6 { ucs.push(uc(&format!("b{i}"), Some("2"), 100.0 / 6.0, 0.0, 1_000.0, "D")); }
    for i in 0..3 { ucs.push(com_historico(uc(&format!("n{i}"), None, 0.0, 0.0, 1_000.0, "D"), &[1_000.0; 6])); }
    let mut e = entrada(vec![usina("1", "D", 10_000.0, 7_000.0), usina("2", "D", 10_000.0, 9_500.0)], ucs);
    e.params.prioridade_estavel = true;
    let r = calcular(&e);
    assert_eq!(r.usinas[1].realocadas_entrada, 3, "as 3 liberadas da U1 vão para a U2");
    assert!(!r.linhas.iter().any(|l| l.motivo == Motivo::NovaSemSaldo && l.acao == Acao::Incluir), "nenhuma nova entra no lugar delas");
    assert!(!r.linhas.iter().any(|l| l.motivo_texto.contains("disponível para outros projetos")));
}

#[test]
fn backtest_usa_a_mesma_tarifa_plausivel_da_projecao() {
    // UC "a" com tarifa absurda na base (R$ 50/kWh): na comparação em R$ vale a referência (0,90), como na projeção
    let mut a = com_historico(uc("a", Some("1"), 50.0, 0.0, 500.0, "D"), &[500.0; 4]);
    a.tarifa_rs_kwh = 50.0;
    let b = com_historico(uc("b", Some("1"), 50.0, 0.0, 500.0, "D"), &[500.0; 4]);
    let r = calcular(&entrada(vec![usina("1", "D", 1_100.0, 1_000.0)], vec![a, b]));
    let bt = r.backtest.expect("com histórico");
    assert!((bt.atual.economia_rs_mes - 900.0).abs() < 1e-6, "R$ {}", bt.atual.economia_rs_mes);
}

#[test]
fn totais_e_ponte_da_concessao_com_grafias_diferentes_entre_usinas() {
    // duas usinas da mesma concessão escritas de jeitos diferentes: V08 e V09 somam as duas
    let r = calcular(&entrada(
        vec![usina("1", "Enel SP", 1000.0, 1000.0), usina("2", "ENEL-SP", 1000.0, 1000.0)],
        vec![
            uc("A", Some("1"), 100.0, 500.0, 950.0, "Enel SP"),
            uc("B", Some("2"), 100.0, 300.0, 950.0, "ENEL-SP"),
        ],
    ));
    assert_eq!(r.concessoes.len(), 1);
    assert_eq!(validacao(&r, "V09").severidade, Severidade::Ok, "{}", validacao(&r, "V09").detalhe);
    assert_eq!(validacao(&r, "V08").severidade, Severidade::Ok, "{}", validacao(&r, "V08").detalhe);
}

#[test]
fn uc_em_duas_usinas_com_saldo_diferente_usa_um_saldo_so() {
    // a base às vezes mostra a mesma UC com saldo 0 numa usina e o saldo real na outra:
    // a UC tem um saldo só (o maior), e a ponte da concessão fecha com a projeção
    let r = calcular(&entrada(
        vec![usina("1", "LIGHT", 1000.0, 1000.0), usina("2", "LIGHT", 1000.0, 1000.0)],
        vec![
            uc("A", Some("1"), 40.0, 0.0, 400.0, "LIGHT"),
            uc("A", Some("2"), 60.0, 800.0, 400.0, "LIGHT"),
            uc("B", Some("1"), 60.0, 0.0, 600.0, "LIGHT"),
            uc("C", Some("2"), 40.0, 300.0, 600.0, "LIGHT"),
        ],
    ));
    assert_eq!(validacao(&r, "V08").severidade, Severidade::Ok, "{}", validacao(&r, "V08").detalhe);
    let c = &r.concessoes[0];
    assert!((c.saldo_atual_kwh - 1100.0).abs() < 1e-6, "saldo da concessão {}", c.saldo_atual_kwh);
    assert!(r.linhas.iter().filter(|l| l.instalacao == "A").all(|l| (l.saldo_kwh - 800.0).abs() < 1e-6));
}

#[test]
fn saldo_negativo_da_base_e_credito_sem_o_sinal() {
    // a distribuidora grava o crédito com sinal negativo ("36,65-"): é crédito a favor da UC,
    // não dívida (não existe saldo devedor em kWh no SCEE). Vale o valor sem o sinal.
    let r = calcular(&entrada(
        vec![usina("1", "LIGHT", 1000.0, 1000.0)],
        vec![uc("A", Some("1"), 50.0, -300.0, 500.0, "LIGHT"), uc("B", Some("1"), 50.0, 0.0, 500.0, "LIGHT")],
    ));
    let a = r.linhas.iter().find(|l| l.instalacao == "A").unwrap();
    assert!((a.saldo_kwh - 300.0).abs() < 1e-6, "saldo da UC A {}", a.saldo_kwh);
    assert!((r.concessoes[0].saldo_atual_kwh - 300.0).abs() < 1e-6, "saldo da concessão {}", r.concessoes[0].saldo_atual_kwh);
    assert_eq!(validacao(&r, "V08").severidade, Severidade::Ok, "{}", validacao(&r, "V08").detalhe);
}

#[test]
fn concessao_soma_usinas_com_grafias_diferentes_da_distribuidora() {
    // "Enel SP" e "ENEL-SP" são a mesma concessão: a UC descoberta da usina 2 entra no escopo dela
    let r = calcular(&entrada(
        vec![usina("1", "Enel SP", 10_000.0, 9_500.0), usina("2", "ENEL-SP", 10_000.0, 1_000.0)],
        vec![uc("a", Some("1"), 100.0, 0.0, 9_000.0, "Enel SP"), uc("b", Some("2"), 100.0, 0.0, 9_000.0, "ENEL-SP")],
    ));
    let tot = r.projecoes.iter().find(|p| p.escopo == "TOTAL").unwrap();
    let conc = r.projecoes.iter().find(|p| p.escopo == "Enel SP").unwrap();
    assert_eq!(r.projecoes.iter().filter(|p| p.escopo == "ENEL-SP").count(), 0, "uma concessão só");
    for (a, b) in tot.pontos.iter().zip(&conc.pontos) {
        assert!((a.descoberto_novo_kwh - b.descoberto_novo_kwh).abs() < 1.0);
        assert!((a.sobra_novo_kwh - b.sobra_novo_kwh).abs() < 1.0);
        assert!((a.saldo_novo_kwh - b.saldo_novo_kwh).abs() < 1.0);
    }
}

#[test]
fn novo_rateio_so_vale_no_ciclo_seguinte_ao_pedido() {
    // mês 1 da projeção: a distribuidora ainda aplica o rateio atual nos dois cenários
    let mk = |v: u32| {
        let mut e = entrada(
            vec![usina("1", "X", 10_000.0, 9_500.0)],
            vec![uc("a", Some("1"), 80.0, 0.0, 2_000.0, "X"), uc("b", Some("1"), 20.0, 0.0, 7_000.0, "X")],
        );
        e.params.meses_ate_vigencia = v;
        calcular(&e)
    };
    let r1 = mk(1);
    let tot = r1.projecoes.iter().find(|p| p.escopo == "TOTAL").unwrap();
    let m1 = &tot.pontos[0];
    assert!((m1.descoberto_novo_kwh - m1.descoberto_atual_kwh).abs() < 1e-6, "mês 1 igual ao atual");
    assert!((m1.sobra_novo_kwh - m1.sobra_atual_kwh).abs() < 1e-6);
    let m2 = &tot.pontos[1];
    assert!(m2.descoberto_novo_kwh < m2.descoberto_atual_kwh, "do mês 2 em diante vale o novo");
    // sem a espera, o mês 1 já melhora
    let r0 = mk(0);
    let t0 = r0.projecoes.iter().find(|p| p.escopo == "TOTAL").unwrap();
    assert!(t0.pontos[0].descoberto_novo_kwh < t0.pontos[0].descoberto_atual_kwh);
}

#[test]
fn saldo_final_e_credito_convertido_contam_os_meses_ate_o_novo_rateio_valer() {
    // "a" recebe 7.600 e consome 2.000: sobra 5.600 por mês enquanto vale o rateio atual. Ninguém sai do rateio,
    // então o saldo final do resumo é o último ponto da projeção
    let com = |vigencia: u32| {
        let mut e = entrada(
            vec![usina("1", "X", 10_000.0, 9_500.0)],
            vec![uc("a", Some("1"), 80.0, 0.0, 2_000.0, "X"), uc("b", Some("1"), 20.0, 0.0, 7_000.0, "X")],
        );
        e.params.horizonte_meses = 6;
        e.params.meses_ate_vigencia = vigencia;
        calcular(&e)
    };
    for vigencia in [0, 1, 3, 6] {
        let r = com(vigencia);
        let fim = r.projecoes.iter().find(|p| p.escopo == "TOTAL").unwrap().pontos.last().unwrap();
        assert!((r.kpis.saldo_fim_universo_atual_kwh - 33_600.0).abs() < 1e-6, "{}", r.kpis.saldo_fim_universo_atual_kwh);
        assert!(
            (r.kpis.saldo_fim_universo_novo_kwh - fim.saldo_novo_kwh).abs() < 1e-6,
            "vigência {vigencia}: resumo {} e projeção {}",
            r.kpis.saldo_fim_universo_novo_kwh,
            fim.saldo_novo_kwh
        );
    }
    // vale só depois do horizonte: nada muda nele e nenhum saldo vira desconto
    assert!((com(6).kpis.saldo_fim_universo_novo_kwh - 33_600.0).abs() < 1e-6);
    assert!(com(6).kpis.saldo_convertido_rs.abs() < 1e-6, "{}", com(6).kpis.saldo_convertido_rs);
}

// ---------- passo 5c: UC com 0% e saldo de até N meses volta para completar a carga
fn cenario_reinclusao(n: f64) -> Resultado {
    cenario_reinclusao_m(n, Params::default().metodo)
}

fn cenario_reinclusao_m(n: f64, metodo: Metodo) -> Resultado {
    // usina 1 com 6.000 de 10.000 (60%); na lista com 0%: "s" sem saldo (1.000), "c1" com 1 mês de saldo
    // (1.500), "c3" com 3 meses (1.500), "c5" com 5 meses (1.500). Mínimo 90% = 9.000
    let mut e = entrada(
        vec![usina("1", "X", 10_000.0, 9_500.0)],
        vec![
            uc("a", Some("1"), 100.0, 0.0, 6_000.0, "X"),
            uc("s", Some("1"), 0.0, 0.0, 1_000.0, "X"),
            uc("c3", Some("1"), 0.0, 4_500.0, 1_500.0, "X"),
            uc("c1", Some("1"), 0.0, 1_500.0, 1_500.0, "X"),
            uc("c5", Some("1"), 0.0, 7_500.0, 1_500.0, "X"),
        ],
    );
    e.params.reincluir_saldo_meses = n;
    e.params.metodo = metodo;
    calcular(&e)
}

#[test]
fn reinclusao_desligada_nao_muda_nada() {
    let r = cenario_reinclusao(0.0);
    assert!(linha(&r, "1", "s").pct_novo > 0.0, "sem saldo continua entrando");
    for i in ["c1", "c3", "c5"] {
        assert!(r.linhas.iter().all(|l| l.instalacao != i || l.pct_novo == 0.0), "{i} fica de fora");
    }
}

#[test]
fn reinclusao_entra_depois_das_sem_saldo_menor_saldo_primeiro_e_so_ate_o_minimo() {
    let r = cenario_reinclusao(3.0);
    // 6.000 + 1.000 (sem saldo) = 7.000; + c1 (1.500) = 8.500; + c3 (1.500) = 10.000 → passa de 9.000 e para
    assert!(linha(&r, "1", "s").pct_novo > 0.0);
    let c1 = linha(&r, "1", "c1");
    assert!(c1.pct_novo > 0.0 && c1.acao == Acao::Incluir && c1.motivo == Motivo::Reativada);
    assert!(c1.motivo_texto.contains("com saldo de 1,0 meses"));
    assert!(linha(&r, "1", "c3").pct_novo > 0.0, "3 meses ainda entra (≤ N)");
    assert!(r.linhas.iter().all(|l| l.instalacao != "c5" || l.pct_novo == 0.0), "5 meses não entra");
    assert!((r.usinas[0].carga_nova - 1.0).abs() < 1e-9);
    let soma: f64 = r.linhas.iter().filter(|l| l.usina_id == "1").map(|l| l.pct_novo).sum();
    assert!((soma - 100.0).abs() < 1e-6);
    assert!(r.validacoes.iter().all(|v| v.severidade != Severidade::Erro), "{:?}", r.validacoes.iter().filter(|v| v.severidade == Severidade::Erro).collect::<Vec<_>>());
}

#[test]
fn reinclusao_para_quando_a_usina_chega_ao_minimo() {
    // com N = 1 só c1 é elegível: 6.000 + 1.000 + 1.500 = 8.500, ainda abaixo; c3 e c5 ficam de fora
    let r = cenario_reinclusao(1.0);
    assert!(linha(&r, "1", "c1").pct_novo > 0.0);
    assert!(r.linhas.iter().all(|l| l.instalacao != "c3" || l.pct_novo == 0.0));
}

#[test]
fn reinclusao_peso_baixa_o_saldo_em_n_meses() {
    // M = máx(10% H, H − G/N): c1 → 1.500 − 1.500/3 = 1.000; c3 → máx(150, 1.500 − 1.500) = 150 (peso da fórmula clássica)
    let r = cenario_reinclusao_m(3.0, Metodo::Classico);
    assert!((linha(&r, "1", "c1").demanda_kwh - 1_000.0).abs() < 1e-6);
    assert!((linha(&r, "1", "c3").demanda_kwh - 150.0).abs() < 1e-6);
}

#[test]
fn padrao_e_o_personalizado() {
    assert_eq!(Params::default().metodo, Metodo::Personalizado);
}

#[test]
fn reinclusao_nao_mexe_em_usina_que_ja_esta_no_minimo() {
    let mut e = entrada(
        vec![usina("1", "X", 10_000.0, 9_500.0)],
        vec![uc("a", Some("1"), 100.0, 0.0, 9_200.0, "X"), uc("c1", Some("1"), 0.0, 500.0, 500.0, "X")],
    );
    e.params.reincluir_saldo_meses = 3.0;
    let r = calcular(&e);
    assert!(r.linhas.iter().all(|l| l.instalacao != "c1" || l.pct_novo == 0.0));
}

#[test]
fn linha_repetida_na_mesma_usina_conta_uma_vez_e_avisa() {
    let us = vec![usina("1", "D", 3000.0, 3000.0)];
    let limpas = vec![uc("a", Some("1"), 60.0, 900.0, 1500.0, "D"), uc("b", Some("1"), 40.0, 0.0, 1500.0, "D")];
    let mut repetidas = limpas.clone();
    let mut dup = uc("a", Some("1"), 60.0, 900.0, 1500.0, "D");
    dup.apelido = "outro apelido".into();
    repetidas.push(dup);
    let r0 = calcular(&entrada(us.clone(), limpas));
    let r1 = calcular(&entrada(us, repetidas));
    let pct = |r: &Resultado| r.linhas.iter().map(|l| (l.usina_id.clone(), l.instalacao.clone(), l.pct_novo)).collect::<Vec<_>>();
    assert_eq!(pct(&r0), pct(&r1), "a linha repetida não muda o rateio");
    let v = r1.validacoes.iter().find(|v| v.codigo == "V19").expect("V19");
    assert_eq!(v.severidade, Severidade::Alerta);
    assert!(v.detalhe.contains('a'), "{}", v.detalhe);
    let v0 = r0.validacoes.iter().find(|v| v.codigo == "V19").expect("V19");
    assert_eq!(v0.severidade, Severidade::Ok);
}

/// Performance 70%, contrato 1000 (mínimo 900) e carga 850: as UCs novas têm 80, 120 e 300 kWh.
fn baixa_perto_do_minimo(folga: f64) -> Resultado {
    let mut ucs = vec![uc("A", Some("1"), 100.0, 0.0, 850.0, "LIGHT")];
    ucs.extend([("N80", 80.0), ("N120", 120.0), ("N300", 300.0)].map(|(i, h)| uc(i, None, 0.0, 0.0, h, "LIGHT")));
    let mut e = entrada(vec![usina("1", "LIGHT", 1000.0, 700.0)], ucs);
    e.params.folga_performance_baixa = folga;
    calcular(&e)
}

#[test]
fn performance_baixa_so_passa_do_minimo_com_folga() {
    let novas = |r: &Resultado| r.linhas.iter().filter(|l| l.instalacao.starts_with('N') && l.pct_novo > 0.0).map(|l| l.instalacao.clone()).collect::<Vec<_>>();
    // padrão: nunca passa dos 90%, e fica abaixo
    let r = baixa_perto_do_minimo(0.0);
    assert!(novas(&r).is_empty());
    assert!((r.usinas[0].carga_nova - 0.85).abs() < 1e-9);
    // com folga de 5 p.p., entra só a menor que completa o mínimo
    let r = baixa_perto_do_minimo(0.05);
    assert_eq!(novas(&r), vec!["N80"]);
    assert!((r.usinas[0].carga_nova - 0.93).abs() < 1e-9);
    assert!(r.usinas[0].alertas.iter().any(|a| a.contains("carga limitada a 95% do contrato")), "{:?}", r.usinas[0].alertas);
    assert!(r.validacoes.iter().any(|v| v.codigo == "V11" && v.detalhe.ends_with("carga limitada a 95%")));
    assert!(r.validacoes.iter().all(|v| v.severidade != Severidade::Erro), "{:?}", r.validacoes);
    // folga menor que a UC que falta: continua abaixo
    assert!(novas(&baixa_perto_do_minimo(0.02)).is_empty());
    // folga negativa ou inválida não baixa o limite
    assert!((baixa_perto_do_minimo(-0.5).usinas[0].carga_nova - 0.85).abs() < 1e-9);
    assert!((baixa_perto_do_minimo(f64::NAN).usinas[0].carga_nova - 0.85).abs() < 1e-9);
}
