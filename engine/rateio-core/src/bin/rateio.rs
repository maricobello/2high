//! CLI: `rateio entrada.json > resultado.json` ou `rateio --demo [seed]`.
use std::io::Read;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let entrada = match args.first().map(|s| s.as_str()) {
        Some("--demo") => {
            let seed = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(7);
            rateio_core::demo::gerar(seed)
        }
        Some("--demo-entrada") => {
            let seed = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(7);
            println!("{}", serde_json::to_string_pretty(&rateio_core::demo::gerar(seed)).unwrap());
            return;
        }
        Some(path) => serde_json::from_str(&std::fs::read_to_string(path).expect("ler arquivo")).expect("JSON inválido"),
        None => {
            let mut s = String::new();
            std::io::stdin().read_to_string(&mut s).unwrap();
            serde_json::from_str(&s).expect("JSON inválido")
        }
    };
    let r = rateio_core::calcular(&entrada);
    println!("{}", serde_json::to_string_pretty(&r).unwrap());
}
