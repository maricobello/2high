//! Rateio GD offline: um servidor HTTP só neste computador (127.0.0.1), com as telas, o motor
//! (wasm) e a carteira simulada embutidos no executável, e a janela aberta no Edge em modo
//! aplicativo (sem barra de endereço). Não usa internet. Fecha sozinho alguns minutos depois que a
//! janela é fechada (a página avisa que está aberta a cada 15 s em /__vivo).
#![cfg_attr(windows, windows_subsystem = "windows")]

use include_dir::{include_dir, Dir};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tiny_http::{Header, Response, Server};

static RECURSOS: Dir = include_dir!("$CARGO_MANIFEST_DIR/../resources");
/// Porta fixa: o navegador guarda os rateios salvos por endereço, então ela não pode mudar.
const PORTA: u16 = 47391;
/// Segundos sem sinal da janela até fechar (abas em segundo plano avisam só 1 vez por minuto).
const ESPERA_SEM_JANELA: u64 = 180;

fn agora() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn tipo(caminho: &str) -> &'static str {
    match caminho.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "json" => "application/json",
        "ttf" => "font/ttf",
        "woff2" => "font/woff2",
        "png" => "image/png",
        _ => "application/octet-stream",
    }
}

/// Decodifica %XX do caminho (nomes de arquivo com espaço ou acento).
fn decodificar(s: &str) -> String {
    let b = s.as_bytes();
    let mut saida = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                saida.push(v);
                i += 3;
                continue;
            }
        }
        saida.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&saida).into_owned()
}

fn abrir_janela(url: &str) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const SEM_CONSOLE: u32 = 0x0800_0000;
        let edges = [
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        ];
        for e in edges {
            if std::path::Path::new(e).exists()
                && Command::new(e)
                    .arg(format!("--app={url}"))
                    .arg("--window-size=1400,900")
                    .creation_flags(SEM_CONSOLE)
                    .spawn()
                    .is_ok()
            {
                return;
            }
        }
        // sem Edge: navegador padrão
        let _ = Command::new("cmd").args(["/C", "start", "", url]).creation_flags(SEM_CONSOLE).spawn();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
}

fn main() {
    let url = format!("http://127.0.0.1:{PORTA}/");
    let servidor = match Server::http(("127.0.0.1", PORTA)) {
        Ok(s) => s,
        Err(_) => {
            // já está aberto (ou a porta está ocupada): só abre outra janela
            abrir_janela(&url);
            return;
        }
    };
    let ultimo_sinal = Arc::new(AtomicU64::new(agora()));
    {
        let ultimo = Arc::clone(&ultimo_sinal);
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(10));
            if agora().saturating_sub(ultimo.load(Ordering::Relaxed)) > ESPERA_SEM_JANELA {
                std::process::exit(0);
            }
        });
    }
    if std::env::var_os("RATEIO_GD_SEM_JANELA").is_none() {
        abrir_janela(&url);
    }
    for req in servidor.incoming_requests() {
        ultimo_sinal.store(agora(), Ordering::Relaxed);
        let caminho = decodificar(req.url().split(['?', '#']).next().unwrap_or("/").trim_start_matches('/'));
        if caminho == "__vivo" {
            let _ = req.respond(Response::empty(204));
            continue;
        }
        let caminho = if caminho.is_empty() { "index.html".to_string() } else { caminho };
        let resposta = match RECURSOS.get_file(&caminho) {
            Some(f) => Response::from_data(f.contents())
                .with_header(Header::from_bytes("Content-Type", tipo(&caminho)).unwrap())
                .with_header(Header::from_bytes("Cache-Control", "no-cache").unwrap()),
            None => Response::from_string("não encontrado")
                .with_status_code(404)
                .with_header(Header::from_bytes("Content-Type", "text/plain; charset=utf-8").unwrap()),
        };
        let _ = req.respond(resposta);
    }
}
