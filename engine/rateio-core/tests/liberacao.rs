use rateio_core::{calcular, demo, model};
#[test]
/// Usinas com performance < 80%: a liberação deixa a carga praticamente em 90% (soma de subconjuntos).
fn usinas_de_performance_baixa_ficam_no_teto() {
    let mut soma = 0.0; let mut n = 0;
    for seed in 1..=10u64 {
        let mut e = demo::gerar(seed);
        e.params.metodo = model::Metodo::Classico;
        let r = calcular(&e);
        for u in &r.usinas { if u.performance < 0.8 && u.carga_atual > 0.9 { soma += (u.carga_nova - 0.9).abs(); n += 1; } }
    }
    let pp = soma / n.max(1) as f64 * 100.0;
    assert!(n >= 5, "poucas usinas no teste: {n}");
    assert!(pp < 0.05, "desvio médio de {pp:.4} p.p. do teto de 90%");
}
