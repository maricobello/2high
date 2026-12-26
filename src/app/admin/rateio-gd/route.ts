import { NextResponse } from "next/server";
import { getAdminSession } from "@/modules/auth/admin";

export const dynamic = "force-dynamic";

/**
 * Módulo Rateio GD no visual do sistema de origem (tela inteira, fora do layout do painel).
 * A página é estática (public/rateio-gd); os dados vêm de /api/admin/rateio-gd, só para admin.
 */
const V = "69"; // muda junto com os arquivos de public/rateio-gd para furar o cache

const HTML = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Rateio GD · sistema de origem · Aferi</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/rateio-gd/styles.css?v=${V}">
</head>
<body data-aferi="1">
<div class="app collapsed" id="app">
  <header class="oh" id="oh">
    <button class="oh-menu" id="toggleSidebar" aria-label="Abrir menu">☰</button>
    <a class="oh-logo" href="#/home" aria-label="Início"><span class="wm">gd·lab</span><small>Sistema de Gestão de Energia</small></a>
    <ol class="oh-bc" id="bc"></ol>
    <div class="oh-tools" id="ohTools"></div>
  </header>
  <nav class="rail" id="menu" aria-label="Agrupadores de módulos"></nav>
  <div class="main" id="wrapper">
    <div class="modbar" id="modbar">
      <label class="top-select"><span>Competência</span>
        <button class="arrow" id="compPrev" aria-label="Competência anterior">‹</button>
        <input id="competencia" value="" size="7" aria-label="Competência" list="compLista" autocomplete="off"><datalist id="compLista"></datalist>
        <button class="arrow" id="compNext" aria-label="Próxima competência">›</button>
      </label>
      <label class="top-select" id="empresaBox" title="Empresa do rateio (cadastro da base)"><span>Empresa</span>
        <select id="empresa" aria-label="Empresa do rateio"><option value="ALFA">ALFA</option></select>
      </label>
      <div class="busca" id="busca" role="search">
        <input id="buscaQ" type="search" placeholder="Buscar usina, UC, concessão ou mês" aria-label="Buscar usina, UC, concessão ou mês" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="buscaRes" aria-autocomplete="list"><kbd aria-hidden="true">/</kbd>
        <div class="busca-res" id="buscaRes" role="listbox" hidden></div>
      </div>
      <button type="button" class="rotina" id="rotina" title="Ver o log da coleta">Rotina diária</button>
      <div class="top-spacer"></div>
      <button class="btn sm discreto" id="btnAtualizar" title="Atualizar: lê de novo a foto da base guardada no banco e recalcula a sugestão">↻ Atualizar</button>
      <button class="btn sm" id="btnColetar" title="Lê a base agora (somente leitura) e guarda no banco da Aferi">⟳ Coletar agora</button>
      <button class="btn sm" id="btnLog" title="Log de atividades da coleta" aria-label="Log de atividades da coleta">☰ Log</button>
      <button class="btn primary sm" id="btnSalvar" title="Guarda este rateio no banco da Aferi, por competência">Salvar rateio</button>
      <span class="data-badge" id="dataBadge">Carregando…</span>
    </div>
    <div class="area" id="area"><div class="carr-pop" id="cargaPop" role="status" aria-live="polite" hidden><span class="spin" aria-hidden="true"></span><span class="txt"></span></div><main class="content" id="content" tabindex="-1"></main></div>
    <footer class="footer" id="rodape">Módulo Rateio Inteligente GD (Aferi) no visual do sistema de origem · v<span id="ver">1.0</span>. Dados lidos da base pelo robô (somente leitura) e guardados no banco da Aferi. <a href="/admin/rateio">Voltar ao painel Aferi</a> · <button type="button" class="link-stack" id="btnStack">Stack e metodologia</button> · <button type="button" class="link-stack" id="btnClaude">Conectar o Claude</button></footer>
  </div>
</div>

<div class="toast" id="toast" role="status" aria-live="polite"></div>
<div class="tooltip" id="tooltip" role="tooltip"></div>
<input type="file" id="fileInput" accept=".xlsx,.xls,.csv,.json" hidden>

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
