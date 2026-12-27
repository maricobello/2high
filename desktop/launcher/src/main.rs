//! Rateio GD offline: um servidor HTTP só neste computador (127.0.0.1), com as telas, o motor
//! (wasm) e a carteira simulada embutidos no executável, e a janela aberta no Edge em modo
//! aplicativo (sem barra de endereço). Não usa internet. Fecha sozinho alguns minutos depois que a
//! janela é fechada (a página avisa que está aberta a cada 15 s em /__vivo).
#![cfg_attr(windows, windows_subsystem = "windows")]

use include_dir::{include_dir, Dir};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static RECURSOS: Dir = include_dir!("$CARGO_MANIFEST_DIR/../resources");
/// Porta fixa: abrir de novo com o aplicativo aberto cai na mesma porta e só abre outra janela.
const PORTA: u16 = 47391;
/// Segundos sem sinal da janela até fechar (abas em segundo plano avisam só 1 vez por minuto).
const ESPERA_SEM_JANELA: u64 = 180;
/// Último pedido da janela (segundos).
static ULTIMO_SINAL: AtomicU64 = AtomicU64::new(0);

fn agora() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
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
        if b[i] == b'%' {
            if let Some(Ok(v)) = s.get(i + 1..i + 3).map(|h| u8::from_str_radix(h, 16)) {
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
                    .arg("--inprivate") // o Edge não grava nada do que passa pela janela, e as extensões ficam desligadas
                    .arg("--window-size=1400,900")
                    .creation_flags(SEM_CONSOLE)
                    .spawn()
                    .is_ok()
            {
                return;
            }
        }
        // sem Edge: navegador padrão
        let _ = Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(SEM_CONSOLE)
            .spawn();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
}

/// Responde um pedido e fecha a conexão.
fn atender(mut conexao: TcpStream) -> std::io::Result<()> {
    conexao.set_nodelay(true)?;
    conexao.set_read_timeout(Some(Duration::from_secs(30)))?; // o navegador abre conexões de reserva e nem sempre usa
    let mut linhas = BufReader::new(conexao.try_clone()?.take(1 << 20)).split(b'\n');
    let Some(pedido) = linhas.next() else {
        return Ok(());
    };
    let pedido = String::from_utf8_lossy(&pedido?).into_owned(); // GET /caminho?consulta HTTP/1.1
    for cabecalho in linhas {
        if matches!(cabecalho?.as_slice(), b"" | b"\r") {
            break;
        }
    }
    ULTIMO_SINAL.store(agora(), Ordering::Relaxed);
    let alvo = pedido.split(' ').nth(1).unwrap_or("/");
    let mut caminho = decodificar(
        alvo.split(['?', '#'])
            .next()
            .unwrap_or("/")
            .trim_start_matches('/'),
    );
    if caminho == "__vivo" {
        return conexao.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
    }
    if caminho.is_empty() {
        caminho = "index.html".into();
    }
    let (situacao, tipo, corpo) = match RECURSOS.get_file(&caminho) {
        Some(f) => ("200 OK", tipo(&caminho), f.contents()),
        None => (
            "404 Not Found",
            "text/plain; charset=utf-8",
            "não encontrado".as_bytes(),
        ),
    };
    write!(
        conexao,
        "HTTP/1.1 {situacao}\r\nContent-Type: {tipo}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
        corpo.len()
    )?;
    conexao.write_all(corpo)?;
    conexao.shutdown(Shutdown::Write)
}

fn main() {
    let url = format!("http://127.0.0.1:{PORTA}/");
    let Ok(servidor) = TcpListener::bind(("127.0.0.1", PORTA)) else {
        // já está aberto (ou a porta está ocupada): só abre outra janela
        abrir_janela(&url);
        return;
    };
    ULTIMO_SINAL.store(agora(), Ordering::Relaxed);
    thread::spawn(|| loop {
        thread::sleep(Duration::from_secs(10));
        if agora().saturating_sub(ULTIMO_SINAL.load(Ordering::Relaxed)) > ESPERA_SEM_JANELA {
            std::process::exit(0);
        }
    });
    if std::env::var_os("RATEIO_GD_SEM_JANELA").is_none() {
        abrir_janela(&url);
    }
    // uma thread por conexão: o navegador abre várias ao mesmo tempo, e nenhuma pode esperar outra fechar
    for conexao in servidor.incoming() {
        match conexao {
            Ok(c) => drop(thread::Builder::new().spawn(|| atender(c))),
            Err(_) => thread::sleep(Duration::from_millis(50)),
        }
    }
}
