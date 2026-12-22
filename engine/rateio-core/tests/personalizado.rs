//! Método Personalizado: invariantes do rateio, otimalidade frente ao Clássico e ao Otimizado,
//! prioridades (tarifa, saldo), tempo e determinismo. Benchmark nas bases de demonstração:
//! `cargo test --release --test personalizado -- --nocapture benchmark`.

use std::collections::BTreeMap;
use std::time::Instant;

use rateio_core::personalizado::{avaliar, otimizar, Avaliacao, UcOtim};
use rateio_core::*;

fn usina(id: &str, contratada: f64, inj: f64) -> Usina {
    Usina {
        id: id.into(), nome: format!("U{id}"), distribuidora: "D1".into(), cliente: "X".into(),
        contratada_kwh_mes: contratada, gerada_media_kwh: inj, injetada_media_kwh: inj,
        periodo_media: "jan–nov/26".into(), potencia_kw: 1000.0, modalidade: "autoconsumo_remoto".into(),
        titular_cnpj_raiz: "11111111".into(), injetada_prevista_kwh: Vec::new(),
    }
}
fn uc(inst: &str, pct: f64, saldo: f64, h: f64, tarifa: f64) -> Uc {
    Uc {
        instalacao: inst.into(), apelido: inst.into(), usina_id: Some("1".into()), pct_atual: pct,
        saldo_kwh: saldo, compensavel_kwh_mes: h, distribuidora: "D1".into(), ativa: true, tem_fatura: true,
        subgrupo: "B3".into(), tarifa_rs_kwh: tarifa, fixa_zero: false, titular_cnpj_raiz: "11111111".into(),
        historico_compensavel_kwh: vec![],
    }
}
fn entrada(usinas: Vec<Usina>, ucs: Vec<Uc>, metodo: Metodo) -> Entrada {
    let mut e = Entrada { competencia: "2026-11".into(), usinas, ucs, params: Params::default() };
    e.params.metodo = metodo;
    e.params.horizonte_por_usina = false;
    e
}
/// Horizonte fixo (o da projeção): a garantia de otimalidade frente aos outros métodos vale nessa janela.
fn com(e: &Entrada, metodo: Metodo) -> Entrada {
    let mut x = e.clone();
    x.params.metodo = metodo;
    x.params.horizonte_por_usina = false;
    x
}
fn pct(r: &Resultado, inst: &str) -> f64 {
    r.linhas.iter().find(|l| l.instalacao == inst).map(|l| l.pct_novo).expect("linha")
}
const METODOS: [(&str, Metodo); 3] =
    [("classico", Metodo::Classico), ("otimizado", Metodo::Otimizado), ("personalizado", Metodo::Personalizado)];

fn invariantes(r: &Resultado, ctx: &str) {
    let mut soma: BTreeMap<&str, f64> = BTreeMap::new();
    for l in r.linhas.iter() {
        assert!(((l.pct_novo * 100.0).round() - l.pct_novo * 100.0).abs() < 1e-6, "{ctx}: 2 casas em {}", l.instalacao);
        if l.acao == Acao::Zerar {
            assert_eq!(l.pct_novo, 0.0, "{ctx}");
        } else {
            assert!(l.pct_novo >= 0.01 - 1e-9, "{ctx}: {} fica com {}", l.instalacao, l.pct_novo);
        }
        *soma.entry(l.usina_id.as_str()).or_default() += l.pct_novo;
    }
    for (u, s) in soma {
        assert!(s.abs() < 1e-6 || (s - 100.0).abs() < 1e-6, "{ctx}: usina {u} soma {s}");
    }
}

/// Base demo com histórico sazonal de 12 meses por UC (fase e amplitude por UC) e injeção sazonal.
fn demo_sazonal(seed: u64) -> Entrada {
    let mut e = demo::gerar(seed);
    let mut x = seed.wrapping_mul(0x9E3779B97F4A7C15) | 1;
    let mut rnd = move || {
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        (x.wrapping_mul(0x2545F4914F6CDD1D) >> 11) as f64 / (1u64 << 53) as f64
    };
    for u in e.usinas.iter_mut() {
        let base = if u.injetada_media_kwh > 0.0 { u.injetada_media_kwh } else { u.gerada_media_kwh };
        // solar no NE/MG: mais injeção em set–jan, menos em mai–jul (competência nov: mês 0 = dez)
        u.injetada_prevista_kwh = (0..24).map(|k| base * (1.0 + 0.18 * ((k as f64 + 1.0) * std::f64::consts::PI / 6.0).cos())).collect();
    }
    for u in e.ucs.iter_mut() {
        let amp = 0.1 + 0.4 * rnd();
        let fase = (rnd() * 12.0).floor();
        let h = u.compensavel_kwh_mes;
        u.historico_compensavel_kwh =
            (0..12).map(|j| Some(h * (1.0 + amp * ((j as f64 - fase) * std::f64::consts::PI / 6.0).cos()))).collect();
    }
    e
}

// (1) soma 100,00% e mínimo 0,01% (e 2 casas) nas bases fixas, com e sem sazonalidade
#[test]
fn soma_100_minimo_e_duas_casas() {
    for seed in 1..=10 {
        invariantes(&calcular(&com(&demo::gerar(seed), Metodo::Personalizado)), &format!("demo {seed}"));
        invariantes(&calcular(&com(&demo_sazonal(seed), Metodo::Personalizado)), &format!("sazonal {seed}"));
    }
    // otimizador direto, caso extremo: muitas UCs com saldo que cobre tudo
    let ucs: Vec<UcOtim> = (0..300).map(|i| UcOtim { tarifa: 0.9, saldo: 1e6, consumo: vec![100.0 + i as f64; 12], h_media: 100.0 }).collect();
    let v = otimizar(&ucs, &[1000.0; 12], 0.01);
    assert!((v.iter().sum::<f64>() - 100.0).abs() < 1e-6 && v.iter().all(|x| *x >= 0.01));
}

/// Consumo sazonal oposto em duas UCs + injeção sazonal: a UC de pico no início do horizonte
/// precisa de mais crédito; a outra acumula saldo cedo e o usa no fim.
fn caso_sazonal() -> (Entrada, Vec<Vec<f64>>) {
    let mut u = usina("1", 2000.0, 2200.0);
    // mês 0 (pré-vigência) e meses 1..12 da otimização: injeção maior no 1º semestre
    u.injetada_prevista_kwh = (0..13).map(|k| if k <= 6 { 2400.0 } else { 2000.0 }).collect();
    // histórico de 12 meses: história[j] = mesmo mês do horizonte t = j (e t = 12 → j = 0)
    let pico_cedo: Vec<f64> = (0..12).map(|j| if (1..=6).contains(&j) { 1500.0 } else { 500.0 }).collect();
    let pico_tarde: Vec<f64> = pico_cedo.iter().map(|v| 2000.0 - v).collect();
    let mut a = uc("A", 50.0, 0.0, 1000.0, 0.9);
    let mut b = uc("B", 50.0, 0.0, 1000.0, 0.9);
    a.historico_compensavel_kwh = pico_cedo.iter().map(|v| Some(*v)).collect();
    b.historico_compensavel_kwh = pico_tarde.iter().map(|v| Some(*v)).collect();
    let real = vec![(0..13).map(|t| pico_cedo[t % 12]).collect(), (0..13).map(|t| pico_tarde[t % 12]).collect()];
    let mut e = entrada(vec![u], vec![a, b], Metodo::Personalizado);
    e.params.horizonte_otimizacao_meses = 12;
    (e, real)
}

/// Descoberto em R$ com o consumo REAL do caso (sem a credibilidade que puxa o índice para 1).
fn descoberto_real(e: &Entrada, r: &Resultado, real: &[Vec<f64>]) -> f64 {
    let u = &e.usinas[0];
    let mut rs = 0.0;
    for (i, inst) in ["A", "B"].iter().enumerate() {
        let (pa, pn) = (50.0, pct(r, inst));
        let cred = (0..13).map(|k| if k == 0 { pa } else { pn } / 100.0 * u.injetada_prevista_kwh[k]);
        rs += personalizado::simular(0.0, &real[i], cred).descoberto * 0.9;
    }
    rs
}

// (2) sazonal oposto: Personalizado ≤ Otimizado e ≤ Clássico em R$ (e estritamente melhor aqui)
#[test]
fn sazonal_oposto_personalizado_tem_menor_descoberto() {
    let (e, real) = caso_sazonal();
    let av: Vec<(Avaliacao, f64)> = METODOS
        .iter()
        .map(|(_, m)| {
            let x = com(&e, *m);
            let r = calcular(&x);
            (avaliar(&x, &r), descoberto_real(&x, &r, &real))
        })
        .collect();
    let (c, o, p) = (av[0], av[1], av[2]);
    assert!(p.0.descoberto_rs <= o.0.descoberto_rs + 1e-6 && p.0.descoberto_rs <= c.0.descoberto_rs + 1e-6, "{av:?}");
    assert!(p.0.descoberto_rs < o.0.descoberto_rs * 0.9, "deveria ser estritamente melhor: {av:?}");
    // também no consumo real (fora do modelo de previsão)
    assert!(p.1 < o.1 && p.1 < c.1, "real: {av:?}");
    let r = calcular(&e);
    assert!(pct(&r, "A") > pct(&r, "B"), "A (pico cedo) deveria receber mais");
}

// (3) falta crédito: a UC de tarifa maior tem prioridade
#[test]
fn tarifa_maior_tem_prioridade_na_escassez() {
    let ucs = vec![uc("cara", 50.0, 0.0, 1000.0, 1.10), uc("barata", 50.0, 0.0, 1000.0, 0.80)];
    let e = entrada(vec![usina("1", 2000.0, 1700.0)], ucs, Metodo::Personalizado);
    let r = calcular(&e);
    invariantes(&r, "tarifa");
    // 1700 de crédito: a cara fica coberta (1000 ⇒ 58,82%) e a barata recebe o resto
    assert!(pct(&r, "cara") >= 58.8 && pct(&r, "cara") <= 59.0, "{}", pct(&r, "cara"));
    let o = calcular(&com(&e, Metodo::Otimizado));
    assert!(avaliar(&e, &r).descoberto_rs < avaliar(&e, &o).descoberto_rs);
}

// (4) UC com saldo grande recebe menos crédito (consome o próprio saldo)
#[test]
fn saldo_grande_recebe_menos_credito() {
    let ucs = vec![uc("comsaldo", 50.0, 6000.0, 1000.0, 0.9), uc("semsaldo", 50.0, 0.0, 1000.0, 0.9)];
    let e = entrada(vec![usina("1", 2000.0, 1500.0)], ucs, Metodo::Personalizado);
    let r = calcular(&e);
    invariantes(&r, "saldo");
    assert!(pct(&r, "comsaldo") < pct(&r, "semsaldo") * 0.7, "{} vs {}", pct(&r, "comsaldo"), pct(&r, "semsaldo"));
    let a = avaliar(&e, &r);
    for m in [Metodo::Classico, Metodo::Otimizado] {
        let x = com(&e, m);
        let b = avaliar(&x, &calcular(&x));
        assert!(a.descoberto_rs <= b.descoberto_rs + 1e-6, "{m:?}: {a:?} vs {b:?}");
        assert!(a.saldo_fim_kwh <= b.saldo_fim_kwh + 1e-6, "{m:?}: saldo antigo deveria baixar mais");
    }
}

// (5) sem histórico e injeção plana: coerente com o Otimizado e nunca pior (bases fixas)
#[test]
fn sem_historico_nao_perde_para_o_otimizado() {
    for seed in 1..=10 {
        let e = demo::gerar(seed);
        let av = |m: Metodo| {
            let x = com(&e, m);
            avaliar(&x, &calcular(&x))
        };
        let (c, o, p) = (av(Metodo::Classico), av(Metodo::Otimizado), av(Metodo::Personalizado));
        let tol = 1e-6 * o.descoberto_rs.max(1.0);
        assert!(p.descoberto_rs <= o.descoberto_rs + tol, "semente {seed}: {p:?} vs {o:?}");
        assert!(p.descoberto_rs <= c.descoberto_rs + tol, "semente {seed}: {p:?} vs {c:?}");
        // mesmo universo de UCs: mesmo crédito total
        assert!((p.credito_kwh - o.credito_kwh).abs() < 1e-6 * o.credito_kwh.max(1.0));
    }
    // UCs iguais, sem saldo: reparte igual (desempate proporcional à necessidade, como a planilha)
    let ucs = (0..4).map(|i| uc(&format!("u{i}"), 25.0, 0.0, 1000.0, 0.9)).collect();
    let r = calcular(&entrada(vec![usina("1", 4000.0, 3000.0)], ucs, Metodo::Personalizado));
    for i in 0..4 {
        assert!((pct(&r, &format!("u{i}")) - 25.0).abs() <= 0.011, "{}", pct(&r, &format!("u{i}")));
    }
}

fn grande(n: usize) -> Entrada {
    let mut u = usina("1", 2_000_000.0, 1_800_000.0);
    u.injetada_prevista_kwh = (0..13).map(|k| 1_800_000.0 * (1.0 + 0.15 * (k as f64 * 0.5).cos())).collect();
    let ucs = (0..n)
        .map(|i| {
            let h = 1000.0 + (i * 37 % 3000) as f64;
            let mut x = uc(&format!("{i:05}"), 100.0 / n as f64, if i % 3 == 0 { h * (i % 7) as f64 } else { 0.0 }, h, 0.8 + (i % 17) as f64 * 0.01);
            x.historico_compensavel_kwh = (0..12).map(|j| Some(h * (1.0 + 0.3 * ((j + i) as f64 * 0.52).sin()))).collect();
            x
        })
        .collect();
    entrada(vec![u], ucs, Metodo::Personalizado)
}

// (6) tempo: 500 UCs × 12 meses em < 200 ms (release)
#[test]
fn quinhentas_ucs_em_menos_de_200ms() {
    let e = grande(500);
    let _ = calcular(&e); // aquece
    let t = Instant::now();
    let r = calcular(&e);
    let ms = t.elapsed().as_secs_f64() * 1e3;
    invariantes(&r, "500 UCs");
    assert_eq!(r.linhas.iter().filter(|l| l.pct_novo > 0.0).count(), 500);
    let limite = if cfg!(debug_assertions) { 3000.0 } else { 200.0 };
    println!("500 UCs × 12 meses: calcular completo em {ms:.1} ms");
    assert!(ms < limite, "{ms:.1} ms");
}

// (7) determinístico
#[test]
fn deterministico() {
    for e in [grande(120), demo_sazonal(3), com(&demo::gerar(7), Metodo::Personalizado)] {
        let a = serde_json::to_string(&calcular(&e)).unwrap();
        let b = serde_json::to_string(&calcular(&e)).unwrap();
        assert_eq!(a, b);
    }
}

// Benchmark: os três métodos nas bases de demonstração (como estão e com sazonalidade sintética).
#[test]
fn benchmark_metodos_nas_bases_demo() {
    for (nome, gerar) in [("demo (sem histórico, injeção plana)", demo::gerar as fn(u64) -> Entrada), ("demo sazonal (histórico 12m + injeção sazonal)", demo_sazonal)] {
        println!("\n{nome} — horizonte: vigência + 6 meses (o da projeção); soma das sementes 1..10");
        println!("{:<14} {:>16} {:>14} {:>14} {:>16} {:>11} {:>16}", "método", "descoberto R$", "descob. MWh", "sobra MWh", "saldo fim MWh", "eficiência", "proj. kWh descob.");
        let mut tot: Vec<(Avaliacao, f64)> = vec![(Avaliacao::default(), 0.0); 3];
        for seed in 1..=10 {
            let e = gerar(seed);
            let mut rs = vec![];
            for (i, (_, m)) in METODOS.iter().enumerate() {
                let x = com(&e, *m);
                let r = calcular(&x);
                invariantes(&r, &format!("{nome} {seed}"));
                let a = avaliar(&x, &r);
                rs.push(a.descoberto_rs);
                let t = &mut tot[i];
                t.0.descoberto_rs += a.descoberto_rs;
                t.0.descoberto_kwh += a.descoberto_kwh;
                t.0.sobra_kwh += a.sobra_kwh;
                t.0.saldo_fim_kwh += a.saldo_fim_kwh;
                t.0.credito_kwh += a.credito_kwh;
                t.1 += r.kpis.descoberto_novo_kwh;
            }
            let tol = 1e-6 * rs[1].max(1.0);
            assert!(rs[2] <= rs[0] + tol && rs[2] <= rs[1] + tol, "{nome} semente {seed}: {rs:?}");
        }
        for (i, (n, _)) in METODOS.iter().enumerate() {
            let a = tot[i].0;
            println!(
                "{:<14} {:>16.0} {:>14.1} {:>14.1} {:>16.1} {:>10.2}% {:>16.1}",
                n, a.descoberto_rs, a.descoberto_kwh / 1e3, a.sobra_kwh / 1e3, a.saldo_fim_kwh / 1e3,
                100.0 * (1.0 - a.sobra_kwh / a.credito_kwh), tot[i].1 / 1e3
            );
        }
    }
}

// ---------------- rolagem mensal (o uso real: o rateio é refeito a cada pedido com os saldos novos)

/// Ruído determinístico em [−1, 1] por (UC, mês).
fn ruido(inst: &str, a: usize) -> f64 {
    let mut x: u64 = 1469598103934665603;
    for b in inst.bytes().chain((a as u32).to_le_bytes()) {
        x ^= b as u64;
        x = x.wrapping_mul(1099511628211);
    }
    x ^= x >> 33;
    x = x.wrapping_mul(0xff51afd7ed558ccd);
    x ^= x >> 33;
    (x >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0
}

/// Consumo real da UC no mês absoluto `a` (0 = mês seguinte à competência inicial): padrão periódico
/// do histórico original (ou H) com erro de previsão ±`erro`.
fn consumo_real(u: &Uc, a: usize, erro: f64) -> f64 {
    let h = &u.historico_compensavel_kwh;
    let base = if h.len() >= 12 { h[a % 12].unwrap_or(u.compensavel_kwh_mes) } else { u.compensavel_kwh_mes };
    base * (1.0 + erro * ruido(&u.instalacao, a))
}

fn competencia_mais(c: &str, k: i32) -> String {
    let (a, m) = c.split_once('-').unwrap();
    let t = a.parse::<i32>().unwrap() * 12 + m.parse::<i32>().unwrap() - 1 + k;
    format!("{}-{:02}", t / 12, t % 12 + 1)
}

#[derive(Default, Clone, Copy)]
struct Rolagem {
    descoberto_rs: f64,
    descoberto_kwh: f64,
    sobra_kwh: f64,
    saldo_fim_kwh: f64,
    /// Pedidos de rateio feitos (usina × pedido).
    pedidos: usize,
}

/// Quando pedir o novo rateio na rolagem.
#[derive(Clone, Copy, Debug)]
enum Politica {
    /// Todas as usinas a cada `n` meses (horizonte fixo do método).
    Fixo(usize),
    /// Horizonte por usina; cada usina pede no `proximoRateio` agendado.
    Agenda,
    /// Agenda + pedido antecipado quando o saldo real desvia do planejado mais de 1 mês de consumo.
    AgendaDesvio,
    /// Horizonte por usina, mas pedido todo mês (separa o efeito do horizonte do da agenda).
    PorUsinaMensal,
}

fn mes_abs(c: &str) -> i64 {
    let (a, m) = c.split_once('-').unwrap();
    a.parse::<i64>().unwrap() * 12 + m.parse::<i64>().unwrap() - 1
}

/// Rolagem: a cada mês roda o motor com os saldos atualizados; o rateio novo vale no mês seguinte e
/// só é pedido conforme a política. Custo: descoberto de todas as UCs ativas (mesmo universo).
fn rolar(e0: &Entrada, metodo: Metodo, meses: usize, pol: Politica, erro: f64) -> Rolagem {
    let orig: BTreeMap<String, Uc> = e0.ucs.iter().map(|u| (u.instalacao.clone(), u.clone())).collect();
    let mut e = com(e0, metodo);
    e.params.horizonte_por_usina = !matches!(pol, Politica::Fixo(_));
    let base = |u: &Usina| if u.injetada_media_kwh > 0.0 { u.injetada_media_kwh } else { u.gerada_media_kwh };
    let inj_abs = |id: &str, a: usize| -> f64 {
        let u = e0.usinas.iter().find(|x| x.id == id).unwrap();
        u.injetada_prevista_kwh.get(a).copied().unwrap_or(base(u))
    };
    let mut saldo: BTreeMap<String, f64> = orig.iter().map(|(k, u)| (k.clone(), u.saldo_kwh.abs())).collect();
    let mut out = Rolagem::default();
    // por usina: mês do próximo pedido, plano vigente (mês do pedido, UCs, saldo planejado, limiar)
    let mut prox: BTreeMap<String, usize> = e0.usinas.iter().map(|u| (u.id.clone(), 0)).collect();
    let mut plano: BTreeMap<String, (usize, Vec<String>, Vec<f64>, f64)> = BTreeMap::new();
    for a in 0..meses {
        let r = calcular(&e);
        // crédito do mês = rateio em vigor (pct_atual da entrada; acima de 100% reduz a 100%)
        let mut soma: BTreeMap<&str, f64> = BTreeMap::new();
        for u in &e.ucs {
            if let Some(id) = u.usina_id.as_deref() {
                *soma.entry(id).or_default() += u.pct_atual;
            }
        }
        let mut cred: BTreeMap<&str, f64> = BTreeMap::new();
        for u in &e.ucs {
            let Some(id) = u.usina_id.as_deref() else { continue };
            let f = if soma[id] > 100.0 { 100.0 / soma[id] } else { 1.0 };
            *cred.entry(u.instalacao.as_str()).or_default() += u.pct_atual / 100.0 * f * inj_abs(id, a);
        }
        // quem pede agora (o pedido usa o cálculo deste mês e vale a partir do mês seguinte)
        let pede: BTreeMap<String, bool> = e
            .usinas
            .iter()
            .map(|u| {
                let sim = match pol {
                    Politica::Fixo(n) => a % n == 0,
                    Politica::PorUsinaMensal => true,
                    _ => a >= prox[&u.id],
                };
                (u.id.clone(), sim)
            })
            .collect();
        for u in r.usinas.iter().filter(|u| pede[&u.id]) {
            let m = (mes_abs(&u.proximo_rateio) - mes_abs(&e.competencia)).max(1) as usize;
            prox.insert(u.id.clone(), a + m);
            pedidos_inc(&mut out);
            let ucs: Vec<String> = r.linhas.iter().filter(|l| l.usina_id == u.id && l.pct_novo > 0.0).map(|l| l.instalacao.clone()).collect();
            let lim: f64 = r.linhas.iter().filter(|l| l.usina_id == u.id && l.pct_novo > 0.0).map(|l| l.compensavel_kwh_mes).sum();
            plano.insert(u.id.clone(), (a, ucs, u.saldo_planejado_kwh.clone(), lim));
        }
        for (inst, u) in orig.iter().filter(|(_, u)| u.ativa && u.tem_fatura) {
            let h = consumo_real(u, a, erro);
            let c = cred.get(inst.as_str()).copied().unwrap_or(0.0);
            let s = personalizado::simular(saldo[inst], &[h], std::iter::once(c));
            out.descoberto_kwh += s.descoberto;
            out.descoberto_rs += s.descoberto * u.tarifa_rs_kwh;
            out.sobra_kwh += s.sobra;
            saldo.insert(inst.clone(), s.saldo_fim);
        }
        // acompanhamento: saldo real × planejado no fim do mês (o plano começa no mês seguinte ao pedido)
        if matches!(pol, Politica::AgendaDesvio) {
            for (id, (a0, ucs, traj, lim)) in plano.iter() {
                let Some(k) = a.checked_sub(a0 + 1) else { continue };
                let Some(planejado) = traj.get(k) else { continue };
                let real: f64 = ucs.iter().map(|i| saldo[i]).sum();
                if (real - planejado).abs() > DESVIO_MAX * *lim {
                    let p = prox.get_mut(id).unwrap();
                    *p = (*p).min(a + 1);
                }
            }
        }
        // próximo ciclo: rateio novo vira o atual nas usinas que pediram; saldo e histórico atualizados
        let hist = |u: &Uc| (0..12).map(|j| Some(consumo_real(u, a + 1 + j, erro))).collect::<Vec<_>>();
        let saz = e0.ucs.iter().any(|u| u.historico_compensavel_kwh.len() >= 12);
        let mut ucs: Vec<Uc> = vec![];
        let mut vistos = std::collections::BTreeSet::new();
        for l in r.linhas.iter().filter(|l| !l.usina_id.is_empty()) {
            let mut u = orig[&l.instalacao].clone();
            u.usina_id = Some(l.usina_id.clone());
            u.pct_atual = if pede[&l.usina_id] { l.pct_novo } else { l.pct_atual };
            u.saldo_kwh = saldo[&l.instalacao];
            if saz {
                u.historico_compensavel_kwh = hist(&orig[&l.instalacao]);
            }
            vistos.insert(l.instalacao.clone());
            ucs.push(u);
        }
        for l in r.novas_nao_alocadas.iter().filter(|l| !vistos.contains(&l.instalacao)) {
            let mut u = orig[&l.instalacao].clone();
            u.saldo_kwh = saldo[&l.instalacao];
            if saz {
                u.historico_compensavel_kwh = hist(&orig[&l.instalacao]);
            }
            ucs.push(u);
        }
        e.ucs = ucs;
        e.competencia = competencia_mais(&e0.competencia, a as i32 + 1);
        for u in e.usinas.iter_mut() {
            u.injetada_prevista_kwh = (0..24).map(|k| inj_abs(&u.id, a + 1 + k)).collect();
        }
    }
    out.saldo_fim_kwh = saldo.values().sum();
    out
}

/// Desvio (fração de 1 mês de consumo da usina) que antecipa o re-rateio no acompanhamento.
const DESVIO_MAX: f64 = 0.1;

fn pedidos_inc(r: &mut Rolagem) {
    r.pedidos += 1;
}

/// Benchmark de rolagem (lento: ~1 min em release). Rode com
/// `cargo test --release --test personalizado -- --ignored --nocapture rolagem`.
#[test]
#[ignore]
fn rolagem_mensal_nas_bases_demo() {
    let meses = 24;
    let erro = 0.2;
    let politicas: [(&str, Metodo, Politica); 8] = [
        ("clássico mensal", Metodo::Classico, Politica::Fixo(1)),
        ("otimizado mensal", Metodo::Otimizado, Politica::Fixo(1)),
        ("otimizado trimestral", Metodo::Otimizado, Politica::Fixo(3)),
        ("pers. fixo 6 mensal", Metodo::Personalizado, Politica::Fixo(1)),
        ("pers. fixo 6 trimestral", Metodo::Personalizado, Politica::Fixo(3)),
        ("pers. por usina agendado", Metodo::Personalizado, Politica::Agenda),
        ("pers. por usina + desvio", Metodo::Personalizado, Politica::AgendaDesvio),
        ("pers. por usina mensal", Metodo::Personalizado, Politica::PorUsinaMensal),
    ];
    for (nome, gerar) in [("demo", demo::gerar as fn(u64) -> Entrada), ("demo sazonal", demo_sazonal)] {
        println!("\n{nome}: rolagem {meses} meses, erro de previsão ±{:.0}%, sementes 1..10", erro * 100.0);
        println!("{:<26} {:>14} {:>12} {:>11} {:>14} {:>8}", "política", "descoberto R$", "descob. MWh", "sobra MWh", "saldo fim MWh", "pedidos");
        let mut tot = [Rolagem::default(); 8];
        for seed in 1..=10 {
            let mut e = gerar(seed);
            for u in e.usinas.iter_mut() {
                let b = if u.injetada_media_kwh > 0.0 { u.injetada_media_kwh } else { u.gerada_media_kwh };
                if u.injetada_prevista_kwh.is_empty() {
                    u.injetada_prevista_kwh = vec![b; meses + 24];
                }
            }
            for (i, (_, m, pol)) in politicas.iter().enumerate() {
                let x = rolar(&e, *m, meses, *pol, erro);
                tot[i].descoberto_rs += x.descoberto_rs;
                tot[i].descoberto_kwh += x.descoberto_kwh;
                tot[i].sobra_kwh += x.sobra_kwh;
                tot[i].saldo_fim_kwh += x.saldo_fim_kwh;
                tot[i].pedidos += x.pedidos;
            }
        }
        for (i, (n, _, _)) in politicas.iter().enumerate() {
            let t = tot[i];
            println!("{:<26} {:>14.0} {:>12.1} {:>11.1} {:>14.1} {:>8}", n, t.descoberto_rs, t.descoberto_kwh / 1e3, t.sobra_kwh / 1e3, t.saldo_fim_kwh / 1e3, t.pedidos);
        }
        assert!(tot[3].descoberto_rs < tot[1].descoberto_rs, "{nome}: Personalizado deveria ganhar do Otimizado na rolagem");
    }
}
