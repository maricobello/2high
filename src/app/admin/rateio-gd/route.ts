import { NextResponse } from "next/server";
import { getAdminSession } from "@/modules/auth/admin";

export const dynamic = "force-dynamic";

/**
 * Módulo Rateio GD no visual do sistema de origem (tela inteira, fora do layout do painel).
 * A página é estática (public/rateio-gd); os dados vêm de /api/admin/rateio-gd, só para admin.
 */
const V = "4"; // muda junto com os arquivos de public/rateio-gd para furar o cache

const HTML = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Rateio GD · sistema de origem · Aferi</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/rateio-gd/styles.css?v=${V}">
</head>
<body data-aferi="1">
<div class="app" id="app">
  <aside class="sidebar" id="sidebar">
    <div class="brand"><span class="brand-dot"></span><span class="brand-name">base</span><span class="brand-sys">system</span></div>
    <div class="menu-search"><input type="search" id="menuSearch" placeholder="Buscar no menu" aria-label="Buscar no menu"></div>
    <nav class="menu" id="menu" aria-label="Módulos"></nav>
    <a class="back-aferi" href="/admin/rateio">← Voltar ao painel Aferi</a>
    <div class="sidebar-foot">módulo Rateio GD v<span id="ver">1.0</span> · motor Rust/wasm</div>
  </aside>

  <div class="main">
    <header class="topbar">
      <button class="icon-btn" id="toggleSidebar" aria-label="Recolher menu">☰</button>
      <label class="top-select"><span>Empresa</span>
        <select id="empresa"><option>ALFA</option></select>
      </label>
      <label class="top-select"><span>Competência</span>
        <button class="arrow" id="compPrev" aria-label="Competência anterior">‹</button>
        <input id="competencia" value="" size="7" aria-label="Competência">
        <button class="arrow" id="compNext" aria-label="Próxima competência">›</button>
      </label>
      <div class="top-spacer"></div>
      <button class="btn sm" id="btnColetar" title="Lê a base agora (somente leitura) e guarda no banco da Aferi">⟳ Coletar agora</button>
      <button class="btn primary sm" id="btnSalvar" title="Guarda este rateio no banco da Aferi, por competência">Salvar rateio</button>
      <span class="data-badge" id="dataBadge">Carregando…</span>
    </header>

    <main class="content" id="content" tabindex="-1"></main>
    <footer class="footer" id="rodape">Módulo Rateio GD da Aferi no visual do sistema de origem. Dados lidos da base pelo robô (somente leitura) e guardados no banco da Aferi; o cálculo roda no navegador, no motor em Rust/WebAssembly.</footer>
  </div>
</div>

<div class="toast" id="toast" role="status" aria-live="polite"></div>
<div class="tooltip" id="tooltip" role="tooltip"></div>
<input type="file" id="fileInput" accept=".xlsx,.xls,.csv,.json" hidden>

<script src="/rateio-gd/vendor/xlsx.full.min.js"></script>
<script type="module" src="/rateio-gd/app.js?v=${V}"></script>
</body>
</html>`;

export async function GET(req: Request) {
  if (!(await getAdminSession())) {
    const url = new URL("/admin/login", req.url);
    url.searchParams.set("next", "/admin/rateio-gd");
    return NextResponse.redirect(url);
  }
  return new NextResponse(HTML, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" },
  });
}
