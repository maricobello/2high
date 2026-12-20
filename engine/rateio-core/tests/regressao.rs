//! Testes de regressão: o resultado de bases fixas (demo com sementes 1..10, nos dois métodos)
//! fica gravado em `tests/golden/regressao.txt`. Qualquer mudança de número quebra o teste.
//! Mudança intencional na metodologia: rode `ATUALIZAR_GOLDEN=1 cargo test --test regressao`
//! e revise o diff do arquivo antes de publicar.
//! Também confere as invariantes do rateio ALFA em todas as bases.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write;

use rateio_core::*;

const SEMENTES: std::ops::RangeInclusive<u64> = 1..=10;
const ZERAR_VALIDOS: [Motivo; 9] = [
    Motivo::SaldoAcimaLimite,
    Motivo::SemConsumoCompensavel,
    Motivo::Desativada,
    Motivo::SemFatura,
    Motivo::OutraDistribuidora,
    Motivo::Duplicidade,
    Motivo::LiberadaPerformance,
    Motivo::TransferidaExcedente,
    Motivo::FixaZero,
];

fn rodar(seed: u64, metodo: Metodo) -> Resultado {
    let mut e = demo::gerar(seed);
    e.params.metodo = metodo;
    calcular(&e)
}

fn invariantes(r: &Resultado, ctx: &str) {
    // soma 100,00% por usina, 2 casas, mínimo 0,01% para quem fica
    let mut soma: BTreeMap<&str, f64> = BTreeMap::new();
    for l in r.linhas.iter() {
        assert!(((l.pct_novo * 100.0).round() - l.pct_novo * 100.0).abs() < 1e-6, "{ctx}: 2 casas em {}", l.instalacao);
        match l.acao {
            Acao::Zerar => {
                assert!(l.pct_novo.abs() < 1e-9, "{ctx}: Zerar com rateio {}", l.instalacao);
                assert!(ZERAR_VALIDOS.contains(&l.motivo), "{ctx}: zerada por motivo fora da lista: {:?}", l.motivo);
            }
            _ => assert!(l.pct_novo >= 0.01 - 1e-9, "{ctx}: {} fica com {}", l.instalacao, l.pct_novo),
        }
        *soma.entry(l.usina_id.as_str()).or_default() += l.pct_novo;
    }
    for (u, s) in soma {
        assert!(s.abs() < 1e-6 || (s - 100.0).abs() < 1e-6, "{ctx}: usina {u} soma {s}");
    }
    // nenhuma UC com rateio > 0 em duas usinas
    let mut vistos = BTreeSet::new();
    for l in r.linhas.iter().filter(|l| l.pct_novo > 0.0) {
        assert!(vistos.insert(l.instalacao.as_str()), "{ctx}: {} em duas usinas", l.instalacao);
    }
    // UC incluída é sempre sem saldo
    for l in r.linhas.iter().filter(|l| l.acao == Acao::Incluir) {
        assert!(l.saldo_kwh <= 1e-9, "{ctx}: incluída com saldo {}", l.instalacao);
    }
    // nada de número inválido nos indicadores
    let k = &r.kpis;
    for (n, v) in [("carga", k.carga_nova), ("eficiência", k.eficiencia_nova), ("saldo fim", k.saldo_fim_novo_kwh)] {
        assert!(v.is_finite(), "{ctx}: {n} = {v}");
    }
}

fn digest(r: &Resultado) -> String {
    let k = &r.kpis;
    // assinatura dos percentuais (ordem estável do motor)
    let assinatura: u64 = r
        .linhas
        .iter()
        .enumerate()
        .map(|(i, l)| (i as u64 + 1) * ((l.pct_novo * 100.0).round() as u64 + 7 * l.acao as u64))
        .fold(0u64, |a, x| a.wrapping_mul(31).wrapping_add(x));
    format!(
        "ucs {}→{} incl {} zer {} realoc {} carga {:.4}→{:.4} efic {:.4}→{:.4} saldo_fim {:.0}→{:.0} assin {}",
        k.ucs_atual,
        k.ucs_novo,
        k.incluidas,
        k.zeradas,
        k.realocadas,
        k.carga_atual,
        k.carga_nova,
        k.eficiencia_atual,
        k.eficiencia_nova,
        k.saldo_fim_universo_atual_kwh,
        k.saldo_fim_universo_novo_kwh,
        assinatura
    )
}

#[test]
fn bases_fixas_batem_com_o_golden_e_respeitam_as_regras() {
    let mut atual = String::new();
    for seed in SEMENTES {
        for (nome, metodo) in [("classico", Metodo::Classico), ("otimizado", Metodo::Otimizado)] {
            let r = rodar(seed, metodo);
            invariantes(&r, &format!("semente {seed} {nome}"));
            writeln!(atual, "semente {seed:>2} {nome:<9} {}", digest(&r)).unwrap();
        }
    }
    let caminho = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/golden/regressao.txt");
    if std::env::var("ATUALIZAR_GOLDEN").is_ok() {
        std::fs::create_dir_all(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/golden")).unwrap();
        std::fs::write(caminho, &atual).unwrap();
        return;
    }
    let esperado = std::fs::read_to_string(caminho).expect("golden ausente: rode com ATUALIZAR_GOLDEN=1");
    for (a, b) in esperado.lines().zip(atual.lines()) {
        assert_eq!(a, b, "resultado mudou em relação ao golden");
    }
    assert_eq!(esperado.lines().count(), atual.lines().count());
}

#[test]
fn mesmo_resultado_em_execucoes_repetidas() {
    for seed in [3, 7] {
        let a = serde_json::to_string(&rodar(seed, Metodo::Classico)).unwrap();
        let b = serde_json::to_string(&rodar(seed, Metodo::Classico)).unwrap();
        assert_eq!(a, b, "semente {seed}: motor não determinístico");
    }
}

#[test]
fn otimizado_nunca_perde_eficiencia_para_o_classico_nas_bases_fixas() {
    for seed in SEMENTES {
        let c = rodar(seed, Metodo::Classico).kpis.eficiencia_nova;
        let o = rodar(seed, Metodo::Otimizado).kpis.eficiencia_nova;
        assert!(o + 1e-9 >= c, "semente {seed}: otimizado {o} < clássico {c}");
    }
}
