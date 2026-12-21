//! Base de demonstração determinística (DADOS FICTÍCIOS).
//! Reproduz as situações reais do ciclo: saldo alto, UC em duas usinas,
//! UC de outra distribuidora, desativada, sem fatura, usina com performance baixa,
//! usina com carga baixa e UCs novas na base de faturas.

use crate::model::*;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> f64 {
        // xorshift64*
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545F4914F6CDD1D) >> 11) as f64 / (1u64 << 53) as f64
    }
    fn range(&mut self, a: f64, b: f64) -> f64 {
        a + (b - a) * self.next()
    }
    fn chance(&mut self, p: f64) -> bool {
        self.next() < p
    }
}

struct Spec {
    id: &'static str,
    nome: &'static str,
    dist: &'static str,
    uf: &'static str,
    contratada: f64,
    perf: f64,
    /// carga atual alvo (Σ compensável / contratada)
    carga: f64,
    com_fatura: bool,
    potencia_kw: f64,
}

const CNPJ_RAIZ: &str = "12345678";

pub fn gerar(seed: u64) -> Entrada {
    let mut r = Rng(seed.max(1) ^ 0x9E3779B97F4A7C15);
    let specs = [
        Spec { id: "323", nome: "UFV SERRA AZUL I", dist: "NEOENERGIA PE", uf: "PE", contratada: 420_000.0, perf: 0.94, carga: 0.97, com_fatura: true, potencia_kw: 2_500.0 },
        Spec { id: "341", nome: "UFV VARGEM CLARA", dist: "NEOENERGIA COELBA", uf: "BA", contratada: 380_000.0, perf: 0.91, carga: 1.04, com_fatura: true, potencia_kw: 2_300.0 },
        Spec { id: "347", nome: "UFV RIO MANSO", dist: "NEOENERGIA COELBA", uf: "BA", contratada: 360_000.0, perf: 0.88, carga: 0.71, com_fatura: true, potencia_kw: 2_200.0 },
        Spec { id: "352", nome: "UFV CAMPO DOURADO", dist: "NEOENERGIA COELBA", uf: "BA", contratada: 300_000.0, perf: 0.74, carga: 1.08, com_fatura: false, potencia_kw: 1_900.0 },
        Spec { id: "360", nome: "UFV BOA VISTA", dist: "CEMIG", uf: "MG", contratada: 520_000.0, perf: 0.97, carga: 0.93, com_fatura: true, potencia_kw: 3_000.0 },
    ];
    let mut usinas = vec![];
    let mut ucs: Vec<Uc> = vec![];
    let mut seq = 0u32;

    for s in specs.iter() {
        let gerada = s.contratada * s.perf;
        usinas.push(Usina {
            id: s.id.into(),
            nome: s.nome.into(),
            distribuidora: s.dist.into(),
            cliente: "ALFA".into(),
            contratada_kwh_mes: s.contratada,
            gerada_media_kwh: gerada.round(),
            injetada_media_kwh: if s.com_fatura { (gerada * r.range(0.955, 0.985)).round() } else { 0.0 },
            periodo_media: if s.com_fatura { "jan–nov/26".into() } else { "mar–nov/26".into() },
            potencia_kw: s.potencia_kw,
            modalidade: "autoconsumo_remoto".into(),
            titular_cnpj_raiz: CNPJ_RAIZ.into(),
            injetada_prevista_kwh: Vec::new(),
        });
        // UCs (ERBs) até atingir a carga alvo
        let alvo = s.contratada * s.carga;
        let mut soma = 0.0;
        let mut lista: Vec<Uc> = vec![];
        while soma < alvo {
            seq += 1;
            let h = r.range(900.0, 3_600.0).round();
            let tem_saldo = r.chance(0.32);
            let saldo = if tem_saldo { (h * r.range(0.3, 9.0)).round() } else { 0.0 };
            lista.push(Uc {
                instalacao: instalacao(&mut r, s.uf),
                apelido: format!("{}{}_{:04}", s.uf, sigla(s.nome), seq),
                usina_id: Some(s.id.into()),
                pct_atual: 0.0,
                saldo_kwh: saldo,
                compensavel_kwh_mes: h,
                distribuidora: s.dist.into(),
                ativa: true,
                tem_fatura: true,
                subgrupo: "B3".into(),
                tarifa_rs_kwh: (r.range(0.78, 0.96) * 100.0).round() / 100.0,
                fixa_zero: false,
                titular_cnpj_raiz: CNPJ_RAIZ.into(),
                historico_compensavel_kwh: vec![],
            });
            soma += h;
        }
        // casos especiais
        let n = lista.len();
        let mut k = 0;
        let mut marcar = |f: &mut dyn FnMut(&mut Uc)| {
            k = (k + 7) % n;
            f(&mut lista[k]);
        };
        marcar(&mut |u| u.saldo_kwh = (u.compensavel_kwh_mes * 18.5).round()); // saldo > 12 meses
        marcar(&mut |u| u.saldo_kwh = (u.compensavel_kwh_mes * 64.0).round()); // vence (60 meses)
        marcar(&mut |u| u.compensavel_kwh_mes = 0.0); // sem consumo compensável
        marcar(&mut |u| u.ativa = false);
        marcar(&mut |u| u.tem_fatura = false);
        if s.uf == "BA" {
            marcar(&mut |u| u.distribuidora = "NEOENERGIA PE".into()); // cadastro errado
        }
        // rateio atual ~ proporcional ao consumo com ruído (como está na base)
        let pesos: Vec<f64> = lista.iter().map(|u| (u.compensavel_kwh_mes.max(300.0)) * r.range(0.7, 1.3)).collect();
        let tot: f64 = pesos.iter().sum();
        let mut acc = 0.0;
        for (i, u) in lista.iter_mut().enumerate() {
            let pct = ((pesos[i] / tot * 100.0) * 100.0).round() / 100.0;
            u.pct_atual = pct.max(0.01);
            acc += u.pct_atual;
        }
        // fecha 100% na maior (base às vezes não fecha: deixa a Rio Manso em 99,6%)
        let ajuste = if s.id == "347" { 99.6 - acc } else { 100.0 - acc };
        if let Some(maior) = lista.iter_mut().max_by(|a, b| a.pct_atual.partial_cmp(&b.pct_atual).unwrap()) {
            maior.pct_atual = ((maior.pct_atual + ajuste) * 100.0).round() / 100.0;
        }
        ucs.extend(lista);
    }

    // UC em duas usinas (Vargem Clara e Rio Manso)
    if let Some(u) = ucs.iter().find(|u| u.usina_id.as_deref() == Some("341") && u.saldo_kwh == 0.0 && u.ativa && u.tem_fatura).cloned() {
        let mut d = u.clone();
        d.usina_id = Some("347".into());
        d.pct_atual = 0.35;
        ucs.push(d);
    }

    // base de faturas do mês: UCs novas (BA e PE), algumas com saldo (não podem entrar)
    for (uf, dist, qtd) in [("BA", "NEOENERGIA COELBA", 48), ("PE", "NEOENERGIA PE", 10), ("MG", "CEMIG", 12)] {
        for _ in 0..qtd {
            seq += 1;
            let com_saldo = r.chance(0.12);
            let h = r.range(700.0, 3_200.0).round();
            ucs.push(Uc {
                instalacao: instalacao(&mut r, uf),
                apelido: format!("{}NEW_{:04}", uf, seq),
                usina_id: None,
                pct_atual: 0.0,
                saldo_kwh: if com_saldo { (h * r.range(1.0, 4.0)).round() } else { 0.0 },
                compensavel_kwh_mes: h,
                distribuidora: dist.into(),
                ativa: true,
                tem_fatura: true,
                subgrupo: "B3".into(),
                tarifa_rs_kwh: (r.range(0.78, 0.96) * 100.0).round() / 100.0,
                fixa_zero: false,
                titular_cnpj_raiz: CNPJ_RAIZ.into(),
                historico_compensavel_kwh: vec![],
            });
        }
    }

    Entrada { competencia: "2026-11".into(), usinas, ucs, params: Params::default() }
}

fn sigla(nome: &str) -> String {
    nome.split_whitespace()
        .filter(|w| w.len() > 2 && *w != "UFV")
        .map(|w| w.chars().next().unwrap())
        .collect::<String>()
        .chars()
        .take(3)
        .collect()
}

fn instalacao(r: &mut Rng, uf: &str) -> String {
    let a = (r.next() * 9.0) as u32 + 1;
    let b = (r.next() * 1000.0) as u32;
    let c = (r.next() * 1000.0) as u32;
    let d = (r.next() * 1000.0) as u32;
    let dv = (r.next() * 100.0) as u32;
    match uf {
        "MG" => format!("30{:02}{:03}{:03}", a, b, c),
        _ => format!("{}.{:03}.{:03}.{:03}-{:02}", a, b, c, d, dv),
    }
}
