/**
 * Página do módulo Rateio GD (tela inteira). A mesma página serve o site (/admin/rateio-gd, dados
 * pela API) e o aplicativo offline (desktop/), onde offline.js responde no lugar da API.
 * Sem tradutor, corretor nem sugestão de texto on-line do navegador: mandam o texto da tela para fora.
 */
/** O próprio navegador barra envio para fora: a página só fala com quem a entregou (o site ou este computador). */
const POLITICA =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

export function paginaRateioGd({ v, offline = false }: { v: string; offline?: boolean }): string {
  const base = "/";
  return `<!DOCTYPE html>
<html lang="pt-BR" translate="no">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLITICA}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="google" content="notranslate">
<title>Rateio GD · gd·lab</title>
<link rel="icon" href="${base}icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/rateio-gd/styles.css?v=${v}">
</head>
<body data-aferi="1" spellcheck="false" writingsuggestions="false">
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
      <form class="busca" role="search" autocomplete="off">
        <input id="buscaQ" type="search" placeholder="Buscar usina, UC, concessão ou mês" aria-label="Buscar usina, UC, concessão ou mês" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="buscaRes" aria-autocomplete="list"><kbd aria-hidden="true">/</kbd>
        <div class="busca-res" id="buscaRes" role="listbox" hidden></div>
      </form>
      <button type="button" class="rotina" id="rotina" title="Ver o log">Dados simulados</button>
      <div class="top-spacer"></div>
      <button class="btn sm discreto" id="btnAtualizar" title="Atualizar: recalcula a sugestão">↻ Atualizar</button>
      <button class="btn sm" id="btnColetar" title="Gera o rateio com a carteira simulada">⟳ Gerar rateio</button>
      <button class="btn sm" id="btnLog" title="Log de atividades" aria-label="Log de atividades">☰ Log</button>
      <button class="btn primary sm" id="btnSalvar" title="Guarda este rateio, por competência">Salvar rateio</button>
      <span class="data-badge" id="dataBadge">Carregando…</span>
    </div>
    <div class="area" id="area"><div class="carr-pop" id="cargaPop" role="status" aria-live="polite" hidden><span class="spin" aria-hidden="true"></span><span class="txt"></span></div><main class="content" id="content" tabindex="-1"></main></div>
    <footer class="footer" id="rodape">Rateio GD (protótipo com dados fictícios) · v<span id="ver">1.0</span>. ${offline ? "" : '<a href="/admin/rateio">Voltar ao painel Aferi</a> · '}<button type="button" class="link-stack" id="btnStack">Stack e metodologia</button>${offline ? "" : ' · <button type="button" class="link-stack" id="btnClaude">Conectar o Claude</button>'}</footer>
  </div>
</div>

<div class="toast" id="toast" role="status" aria-live="polite"></div>
<div class="tooltip" id="tooltip" aria-hidden="true"></div>
<input type="file" id="fileInput" accept=".xlsx,.xls,.csv,.json" multiple hidden>

${offline ? `<script src="/rateio-gd/offline.js?v=${v}"></script>\n` : ""}<script type="module" src="/rateio-gd/app.js?v=${v}"></script>
</body>
</html>`;
}
