//! rateio-core: motor de rateio de créditos de Geração Distribuída.
//!
//! Compila para WebAssembly (módulo Rateio GD no navegador, dados não saem da máquina)
//! e para nativo (CLI `rateio` e testes).

pub mod backtest;
pub mod demo;
pub mod engine;
pub mod model;
pub mod personalizado;
pub mod projecao;
pub mod validacao;

pub use engine::calcular;
pub use model::*;

use wasm_bindgen::prelude::*;

/// Recebe a `Entrada` em JSON e devolve o `Resultado` em JSON.
#[wasm_bindgen(js_name = calcularRateio)]
pub fn calcular_rateio(entrada_json: &str) -> Result<String, JsValue> {
    let e: Entrada = serde_json::from_str(entrada_json).map_err(|err| JsValue::from_str(&format!("Entrada inválida: {err}")))?;
    let r = calcular(&e);
    serde_json::to_string(&r).map_err(|err| JsValue::from_str(&err.to_string()))
}

/// Base de demonstração determinística (dados fictícios).
#[wasm_bindgen(js_name = gerarDemo)]
pub fn gerar_demo(seed: u32) -> String {
    serde_json::to_string(&demo::gerar(seed as u64)).unwrap()
}

/// Parâmetros padrão da metodologia.
#[wasm_bindgen(js_name = paramsPadrao)]
pub fn params_padrao() -> String {
    serde_json::to_string(&Params::default()).unwrap()
}

#[wasm_bindgen(js_name = versao)]
pub fn versao() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
