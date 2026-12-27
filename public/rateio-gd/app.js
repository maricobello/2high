// sistema de origem · módulo Rateio GD (Aferi)
// Motor de cálculo: Rust compilado para WebAssembly (pkg/, fonte em engine/rateio-core). Este arquivo só cuida da tela.
// Na Aferi (body[data-aferi]) os dados vêm da carteira simulada do servidor e o rateio é salvo por competência.
import init, { calcularRateio, gerarDemo, paramsPadrao, versao } from './pkg/rateio_core.js';
import { curvaAgressoras, TARIFA_MIN, TARIFA_MAX, TARIFA_FATOR } from './agressoras.js';
import { escala } from './eixo.js';
import { parecerExecutivo } from './parecer.js';
import { buscar, indiceBusca } from './busca.js';
import { ponteVigente } from './foto.js';
import { nomeSeguro } from './lgpd.js';
import { abrirExcel, lerJson, lerPlanilha, mesBR } from './planilha.js';
import { MOTIVO, nomeMetodo, plural, semAcento } from './texto.js';
import { FAVORITOS, GRUPOS, ICO, MODULO_NOVO, iconeCard, iconeGrupo, slug } from './modulos.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- formatação pt-BR
// signDisplay 'negative': zero arredondado sai "0,0", nunca "-0,0"
const nf0 = new Intl.NumberFormat('pt-BR', { signDisplay: 'negative', maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('pt-BR', { signDisplay: 'negative', minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('pt-BR', { signDisplay: 'negative', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brl = new Intl.NumberFormat('pt-BR', { signDisplay: 'negative', style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const kwh = (v) => nf0.format(v);
const nUcs = (n, nova = '') => `${nf0.format(n)} ${nova && (n === 1 ? 'nova ' : 'novas ')}${n === 1 ? 'UC' : 'UCs'}`;
const mwh = (v) => nf1.format(v / 1000);
const pct = (v) => nf1.format(v * 100) + '%';
const pp = (v) => nf2.format(v) + '%';

// ---------------------------------------------------------------- estado
const state = {
  entrada: null,
  res: null,
  /** 'demo' (semente), 'base' (carteira simulada do servidor) ou 'arquivo' (planilha importada: nome em `arquivo`) */
  fonte: 'demo',
  arquivo: '',
  seed: 7,
  analise: { usina: '', acao: '', motivo: '', q: '', page: 0, size: 25, sort: null, dir: 1 },
  escopo: 'TOTAL',
  aferi: document.body.dataset.aferi === '1',
  /** resposta de /api/admin/rateio-gd/entrada (competência dos dados, avisos, disponíveis) */
  banco: null,
  ciclos: null,
  /** empresa do rateio (cadastro da base: primeira palavra do nome da usina); padrão ALFA */
  empresa: (() => { try { return localStorage.getItem('rgd-empresa') || 'ALFA'; } catch { return 'ALFA'; } })(),
};
const nomeEmpresa = (e) => (e === '*' ? 'todas as empresas' : e);
/** Planilha da pessoa na tela: pode ter dado real, então fica só na memória (nunca é gravada nem enviada). */
const importada = () => state.fonte === 'arquivo';
const NAO_GRAVA = 'Planilha importada não é gravada. Para continuar depois: Exportar › JSON.';
/** Atualizar e Gerar rateio com planilha na tela: recalculam a própria planilha, sem trocar pela carteira simulada. */
const recalcularImportada = () => importada() && (recalcular('Planilha recalculada'), true);

const METODOS = ['personalizado', 'otimizado', 'classico'];
/** R$/mês pago à distribuidora no novo rateio (consumo sem crédito × tarifa da UC). */
const custoSemCredito = (res) => { try { return curvaAgressoras(res, null).total.semCreditoNovoRs ?? Infinity; } catch { return Infinity; } };

/** Roda o motor. O que a planilha importada trouxe com ressalva entra na lista de validações (tela, Excel e PDF). */
function calcular(entrada) {
  const r = JSON.parse(calcularRateio(JSON.stringify(entrada)));
  if (entrada.conferencia) r.validacoes.unshift(...entrada.conferencia);
  return r;
}
function recalcular(msg) {
  const t0 = performance.now();
  state.res = calcular(state.entrada);
  const ms = performance.now() - t0;
  // mesma entrada no outro método: comparação lado a lado (trava de segurança da metodologia)
  try {
    state.alts = {};
    for (const m of METODOS) {
      if (m === state.res.params.metodo) continue;
      const res = calcular({ ...state.entrada, params: { ...state.res.params, metodo: m, agendaRerateio: false } });
      state.alts[m] = { metodo: m, kpis: res.kpis, res, custoRs: custoSemCredito(res) };
    }
    state.alt = Object.values(state.alts).sort((x, y) => x.custoRs - y.custoRs)[0] || null;
  } catch { state.alt = null; state.alts = {}; }
  // cenário Estável: calculado depois que a tela aparece (só o card da visão geral usa; custa um rateio inteiro)
  state.est = undefined;
  if (msg) toast(`${msg} · ${nf0.format(state.res.linhas.length)} linhas calculadas em ${nf0.format(ms)} ms`);
  $('#competencia').value = compBR(state.entrada.competencia);
  $('#compLista').innerHTML = (state.fonte === 'base' ? state.banco?.disponiveis || [] : []).map((c) => `<option value="${compBR(c.slice(0, 7))}">`).join('');
  const b = $('#dataBadge');
  b.textContent = state.fonte === 'demo' ? 'Fictício' : state.fonte === 'base' ? `Foto ${compBR(state.banco.competenciaDados)}` : 'Importado';
  b.classList.toggle('real', state.fonte !== 'demo');
  pintarRotina();
  pintarCarteira();
  b.title = state.fonte === 'demo' ? 'Dados fictícios (demonstração)' : state.fonte === 'base' ? `Foto da base ${compBR(state.banco.competenciaDados)}${state.banco.atualizadoEm ? ` · lida em ${new Date(state.banco.atualizadoEm).toLocaleString('pt-BR')}` : ''}` : `Dados importados: ${state.arquivo}`;
  render();
}

const compBR = (c) => { const [a, m] = c.split('-'); return `${m}/${a}`; };
const compISO = (b) => { const [m, a] = b.split('/'); return `${a}-${m.padStart(2, '0')}`; };
let compAlvo = null;
let pedidoComp = 0;
function shiftComp(d) {
  let [a, m] = (compAlvo || state.entrada.competencia).split('-').map(Number);
  m += d; if (m < 1) { m = 12; a--; } if (m > 12) { m = 1; a++; }
  trocarCompetencia(`${a}-${String(m).padStart(2, '0')}`);
}
// ---------------------------------------------------------------- carregamento: blur no bloco + popup pequeno
const quadro = () => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 0)));
const cargas = new Map();
/**
 * Roda fn com o bloco desfocado e um popup de carregamento. O conteúdo principal (#content) é redesenhado
 * pelo render(), então o popup dele fica fora (em #area); nos outros blocos o popup vai dentro do bloco.
 * fn recebe passo(texto) para trocar a mensagem entre as etapas.
 */
async function comCarga(el, texto, fn) {
  if (!el) return fn(async () => {});
  const principal = el.id === 'content';
  const pop = principal ? $('#cargaPop') : Object.assign(document.createElement('div'), { className: 'carr-pop', innerHTML: '<span class="spin" aria-hidden="true"></span><span class="txt"></span>' });
  if (!principal) { pop.setAttribute('role', 'status'); el.appendChild(pop); }
  const passo = async (t) => { $('.txt', pop).textContent = t; await quadro(); };
  cargas.set(el, (cargas.get(el) || 0) + 1);
  el.classList.add('carregando');
  el.setAttribute('aria-busy', 'true');
  pop.hidden = false;
  try {
    await passo(texto);
    return await fn(passo);
  } finally {
    const n = (cargas.get(el) || 1) - 1;
    cargas.set(el, n);
    if (!n) { el.classList.remove('carregando'); el.removeAttribute('aria-busy'); if (principal) pop.hidden = true; }
    if (!principal) pop.remove();
  }
}
async function atualizarTudo() {
  if (coletando) return toast('O rateio está sendo gerado: a tela atualiza ao terminar.');
  if (recalcularImportada()) return;
  const bt = $('#btnAtualizar');
  bt.disabled = true;
  try {
    await comCarga($('#content'), 'Montando a carteira simulada…', async (passo) => {
      const ok = state.aferi ? await carregarAferi(state.entrada.competencia, state.entrada.params) : false;
      if (ok === null) return; // a pessoa trocou de mês ou empresa enquanto lia
      await passo('Calculando a sugestão de rateio…');
      if (ok) recalcular(`Atualizado · foto ${compBR(state.banco.competenciaDados)} da base`);
      if (state.aferi) {
        await passo('Atualizando duplicados, rotina e rateios salvos…');
        await Promise.all([carregarRotina(), carregarDuplicados(), carregarCiclos()]);
      }
      if (!ok) { render(); toast(state.aferi ? 'Sem UCs da base guardadas para esta competência.' : 'Atualizado.'); }
    });
  } finally { bt.disabled = false; }
}
async function trocarCompetencia(comp) {
  return comCarga($('#content'), `Montando a carteira de ${compBR(comp)}…`, () => trocarCompetencia0(comp));
}
async function trocarCompetencia0(comp) {
  compAlvo = comp;
  const meu = ++pedidoComp;
  $('#competencia').value = compBR(comp);
  if (state.aferi && (state.fonte === 'base' || state.fonte === 'demo')) {
    const ok = await carregarAferi(comp, state.entrada.params, () => meu === pedidoComp);
    if (meu !== pedidoComp || ok === null) return; // chegou uma resposta mais nova
    compAlvo = null;
    if (ok) return recalcular(`Competência ${compBR(comp)} · dados da base`);
    if (state.fonte === 'base') {
      state.entrada.competencia = comp;
      return recalcular(`Sem foto da base até ${compBR(comp)}: mantida a foto de ${compBR(state.banco.competenciaDados)}`);
    }
  }
  compAlvo = null;
  state.entrada.competencia = comp;
  recalcular(`Competência ${compBR(comp)}`);
}

// ---------------------------------------------------------------- menu (telas da base)
const TODOS = GRUPOS.flatMap(([g, ms]) => ms.map((m) => ({ g, m })));
const hrefModulo = (m) => (m === MODULO_NOVO ? '#/rateio' : `#/tela/${slug(m)}`);
const grupoDaRota = () => {
  const [r, x] = location.hash.replace(/^#\/?/, '').split('/');
  if (r === 'rateio') return 'G.D';
  if (r === 'tela') return TODOS.find((t) => slug(t.m) === x)?.g || '';
  if (r === 'home' && x) return GRUPOS.find(([g]) => slug(g) === x)?.[0] || '';
  return 'Favoritos';
};
function renderMenu() {
  const atual = grupoDaRota();
  const item = (g, href) => `<a href="${href}" class="item ${g === 'Favoritos' ? 'agrup' : ''} ${g === atual ? 'selected' : ''}" title="${esc(g)}">${iconeGrupo(g)}<span>${esc(g)}</span></a>`;
  $('#menu').innerHTML = item('Favoritos', '#/home') + GRUPOS.map(([g]) => item(g, `#/home/${slug(g)}`)).join('');
}
function renderTopo() {
  $('#ohTools').innerHTML = `
    <a class="oh-btn info" href="#/home" title="Gerenciar Módulos">${ICO.grade}</a>
    <button class="oh-btn sec" title="Gerenciar Funcionalidades">${ICO.usuarioEngrenagem}</button>
    <button class="oh-ico cal1" title="Abrir Calendário">${ICO.calendarioGrade}</button>
    <button class="oh-ico cal2" title="Abrir Calendário">${ICO.calendario}</button>
    <div class="oh-emp"><div></div><button aria-label="Trocar empresa">${ICO.lupa}</button></div>
    <button class="oh-ico sino" title="Notificações">${ICO.sino}</button>
    <button class="oh-ico avatar" title="Usuário">${ICO.avatar}<span class="caret">▾</span></button>`;
  pintarCarteira();
}
function cardModulo(m, fav) {
  const novo = m === MODULO_NOVO;
  return `<div class="cm-col"><a class="card-menu ${novo ? 'novo' : ''}" href="${hrefModulo(m)}">
    <div class="cm-top"><p>${esc(m)}</p><span class="fav ${fav ? 'sel' : ''}">${fav ? ICO.estrelaCheia : ICO.estrela}</span></div>
    <div class="cm-img">${iconeCard(m)}</div>${novo ? '<span class="cm-novo">NOVO</span>' : ''}</a></div>`;
}
function home(c, grupo) {
  const g = GRUPOS.find(([n]) => slug(n) === grupo)?.[0];
  $('#bc').innerHTML = g ? `<li>${esc(g)}</li>` : '';
  c.innerHTML = `<div class="oh-home">
    ${g ? '' : `<h5 class="oh-h">FAVORITOS</h5><hr class="oh-hr"><div class="cm-grid">${FAVORITOS.map((m) => cardModulo(m, true)).join('')}</div><hr class="oh-hr sep">`}
    ${g ? `<h5 class="oh-h">${esc(g.toUpperCase())}</h5><hr class="oh-hr">` : ''}
    <form class="oh-busca" autocomplete="off"><input id="buscaModulo" autocomplete="off" placeholder="Busque por módulo ou agrupador..." aria-label="Busque por módulo ou agrupador"><button type="button" aria-label="Buscar">${ICO.lupa}</button></form>
    <div class="cm-grid" id="cmTodos"></div></div>`;
  const lista = () => {
    const q = semAcento($('#buscaModulo').value || '');
    const itens = TODOS.filter((t) => (!g || t.g === g) && (!q || semAcento(t.m).includes(q) || semAcento(t.g).includes(q)));
    $('#cmTodos').innerHTML = itens.map((t) => cardModulo(t.m, FAVORITOS.includes(t.m))).join('') || '<p class="note">Nenhum módulo encontrado.</p>';
  };
  semRastro($('#buscaModulo'));
  $('#buscaModulo').oninput = lista;
  lista();
}

// ---------------------------------------------------------------- roteamento
/** [chave, rótulo curto da aba, nome completo (busca e title)] */
const TABS = [
  ['visao', 'Visão geral', 'Visão geral'], ['vigente', 'Foto vigente', 'Foto vigente'], ['usinas', 'Usinas', 'Usinas'], ['analise', 'Análise', 'Análise do Rateio'], ['projecao', 'Projeção', 'Projeção de saldo'],
  ['agressoras', 'Agressoras', 'Usinas agressoras'], ['previsao', 'Previsão', 'Previsão de injeção'], ['concessoes', 'Concessões', 'Concessões'], ['validacao', 'Validação', 'Validação do lote'], ['duplicados', 'Duplicados', 'Cadastros duplicados'], ['dados', 'Parâmetros', 'Parâmetros e dados'],
];
const ABAS_PRINCIPAIS = ['visao', 'vigente', 'usinas', 'analise', 'projecao'];
/** ⓘ com a explicação no title/aria-label (texto explicativo fica fora da tela). */
const ajuda = (txt) => (txt ? ` <span class="ajuda" tabindex="0" role="img" aria-label="${esc(txt)}" title="${esc(txt)}">ⓘ</span>` : '');
/** Menu suspenso: abre no clique, setas navegam, Esc fecha. */
function ligarDropdown(dd, aoEscolher) {
  if (!dd) return;
  const botao = dd.firstElementChild;
  const itens = () => $$('.dropdown-menu > a, .dropdown-menu > button', dd).filter((b) => !b.hidden && !b.disabled);
  botao.onclick = (e) => {
    e.stopPropagation();
    const aberto = !dd.classList.contains('open');
    fecharMenus();
    dd.classList.toggle('open', aberto);
    botao.setAttribute('aria-expanded', String(aberto));
    if (aberto) itens()[0]?.focus();
  };
  dd.onkeydown = (e) => {
    const lista = itens(), i = lista.indexOf(document.activeElement);
    if (e.key === 'Escape') { fecharMenus(); botao.focus(); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && dd.classList.contains('open') && lista.length) {
      e.preventDefault();
      lista[(i + (e.key === 'ArrowDown' ? 1 : -1) + lista.length) % lista.length].focus();
    }
  };
  if (aoEscolher) itens().forEach((b) => b.addEventListener('click', () => { fecharMenus(); aoEscolher(b); }));
}
/** Área com rolagem própria precisa receber foco para rolar pelo teclado (WCAG 2.1.1). */
const focarRolagens = () => $$('.alerts, .grid-wrap, .table-wrap[style*="max-height"]').forEach((e) => { if (!e.hasAttribute('tabindex')) e.tabIndex = 0; });
new MutationObserver(focarRolagens).observe(document.getElementById('content'), { childList: true, subtree: true });
function render() {
  renderMenu();
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const c = $('#content');
  const noModulo = parts[0] === 'rateio';
  $('#modbar').hidden = !noModulo;
  document.body.classList.toggle('em-home', !noModulo);
  if (parts[0] === 'home' || !parts[0]) return home(c, parts[1]);
  if (parts[0] === 'tela') { $('#bc').innerHTML = ''; return (c.innerHTML = telaExistente(parts[1])); }
  $('#bc').innerHTML = `<li><a href="#/home/g-d">G.D</a></li><li class="cur">${MODULO_NOVO}</li>`;
  if (!state.res) return;
  const tab = parts[1] || 'visao';
  const r = state.res;
  const nErr = r.validacoes.filter((v) => v.severidade === 'erro').length;
  const nAl = r.validacoes.filter((v) => v.severidade === 'alerta').length;
  const nDup = duplicadosNaFoto().length;
  const abaAtual = tab === 'usina' ? 'usinas' : tab;
  const conta = (k) => (k === 'validacao' ? nErr + nAl : k === 'analise' ? r.linhas.length : k === 'duplicados' ? nDup : 0);
  const badge = (n, cls = '') => (n ? `<span class="count ${cls}">${nf0.format(n)}</span>` : '');
  const extras = TABS.filter(([k]) => !ABAS_PRINCIPAIS.includes(k));
  const extraAtiva = extras.find(([k]) => k === abaAtual);
  const pendencias = nErr + nDup;
  const metodoTxt = r.params.metodo === 'classico' ? 'Fórmula clássica' : `Método ${nomeMetodo(r.params.metodo).toLowerCase()}`;
  c.innerHTML = `
    <div class="page-head">
      <h1>${MODULO_NOVO}</h1>
      <span class="sub">${esc(state.fonte === 'base' && state.banco?.empresa === '*' ? 'Todas as empresas' : state.entrada.usinas[0]?.cliente || '')} · ${compBR(r.competencia)} · ${plural(r.usinas.length, 'usina')}</span>
      ${tab === 'vigente' && fotoVigente() ? `<span class="method-tag vigente" tabindex="0" title="${esc(`${importada() ? `Rateio em vigor como está em ${state.arquivo}, sem ajuste.` : `Rateio em vigor na base: foto ${compBR(state.banco.competenciaDados)}${state.banco.atualizadoEm ? `, lida em ${new Date(state.banco.atualizadoEm).toLocaleString('pt-BR')}` : ''}. Mesmos números do relatório Unidade Rateio GD da base, sem ajuste.`} As outras abas mostram a sugestão, que só vale depois de protocolada e aprovada pela distribuidora.`)}">Em vigor na ${importada() ? 'planilha' : 'base'}</span>` : `<span class="method-tag sugestao" tabindex="0" title="${metodoTxt} · projeção de ${r.params.horizonteMeses} meses · vale após protocolo e aprovação da distribuidora">Sugestão</span>`}
      <div class="actions">
        <div class="dropdown" id="ddExport"><button class="btn primary" id="btnExportar" aria-haspopup="true" aria-expanded="false" aria-controls="ddExportMenu">⇩ Exportar ▾</button>
          <div class="dropdown-menu" id="ddExportMenu" role="menu">
            <button role="menuitem" data-exp="dossie" title="Prontuário: rateio atual × fórmula clássica × método otimizador, gráficos e conduta">Dossiê (PDF)</button>
            <button role="menuitem" data-exp="usinas" title="Uma planilha por usina, com as fórmulas: Resumo · Análise do Rateio · Notas. Em pastas por concessão">Planilhas por usina (zip)</button>
            <button role="menuitem" data-exp="planilha" title="Todas as usinas num arquivo só: Resumo · Análise do Rateio (com filtro) · Notas · Validação">Planilha única (Excel)</button>
            <button role="menuitem" data-exp="distribuidora" title="Uma aba por usina: instalação e percentual">Distribuidora (Excel)</button>
            <button role="menuitem" data-exp="json" title="Resultado completo, para integração e auditoria">JSON</button>
            <hr>
            <button role="menuitem" id="btnImportar" title="Excel, CSV ou JSON; processado no navegador">⇪ Importar</button>
          </div></div>
      </div>
    </div>
    <nav class="tabs" aria-label="Telas do rateio"><div class="tabs-lista">${TABS.filter(([k]) => ABAS_PRINCIPAIS.includes(k)).map(([k, n, l]) => `<a href="#/rateio/${k}" title="${esc(l)}" ${abaAtual === k ? 'class="active" aria-current="page"' : ''}>${n}${badge(conta(k))}</a>`).join('')}</div>
      <div class="dropdown tab-mais" id="ddMais"><button type="button" class="${extraAtiva ? 'active' : ''}" aria-haspopup="true" aria-expanded="false" aria-controls="ddMaisMenu" ${extraAtiva ? 'aria-current="page"' : ''}>${extraAtiva ? extraAtiva[1] : 'Mais'}${extraAtiva ? '' : badge(pendencias, 'alerta')} ▾</button>
        <div class="dropdown-menu" id="ddMaisMenu" role="menu">${extras.map(([k, n, l]) => `<a role="menuitem" href="#/rateio/${k}" title="${esc(l)}" ${abaAtual === k ? 'class="sel"' : ''}>${n}${badge(conta(k), k === 'validacao' && nErr ? 'alerta' : k === 'duplicados' ? 'alerta' : '')}</a>`).join('')}</div></div></nav>
    <div id="tab"></div>`;
  const el = $('#tab');
  atualizarSino();
  ({ vigente: telaVigente, visao, usinas: telaUsinas, agressoras: telaAgressoras, usina: () => telaUsina(decodeURIComponent(parts.slice(2).join('/'))), analise, projecao, previsao, concessoes, validacao, duplicados: telaDuplicados, dados }[tab] || visao)(el);
  ligarDropdown($('#ddExport'), (b) => (b.id === 'btnImportar' ? $('#fileInput').click() : exportar(b.dataset.exp)));
  ligarDropdown($('#ddMais'));
}
function fecharMenus() {
  $$('.dropdown.open').forEach((d) => { d.classList.remove('open'); d.firstElementChild?.setAttribute('aria-expanded', 'false'); });
}
document.addEventListener('click', fecharMenus);

const METODO_PREV = { perfil_estimado: 'Estimada × performance', mesmo_mes_ano_anterior: 'Mesmo mês ano anterior', indice_sazonal: 'Índice sazonal', climatologia_tipo_uf: 'Climatologia (tipo/UF)', perfil_proprio: 'Perfil próprio', misto: 'Misto', sem_dados: 'Sem histórico' };
/** Previsão de injeção por usina (vem do servidor: histórico da base + sazonalidade). */
function previsao(el) {
  const lista = state.fonte === 'base' ? state.banco?.previsao || [] : [];
  if (!lista.length) {
    el.innerHTML = `<div class="card vazio"><div class="card-b"><b>Sem histórico de injeção</b>${ajuda('A previsão usa o histórico de injeção da carteira (até 24 meses). Sem histórico, a projeção de saldo usa a média em todos os meses.')}</div></div>`;
    return;
  }
  const meses = lista[0].meses.map((m) => m.competencia);
  const tot = meses.map((_, k) => lista.reduce((a, u) => [a[0] + (u.meses[k]?.previstaKwh || 0), a[1] + (u.meses[k]?.p10Kwh || 0), a[2] + (u.meses[k]?.p90Kwh || 0), a[3] + (u.meses[k]?.estimadaKwh || 0)], [0, 0, 0, 0]));
  const mwh = (v) => nf0.format(Math.round(v / 1000));
  const max = Math.max(...tot.map((t) => t[2]), 1);
  const alertas = lista.flatMap((u) => u.alertas.map((a) => [u.nome, a]));
  el.innerHTML = `
    <div class="kpis">${tot.slice(0, 3).map((t, k) => `<div class="card kpi"><div class="lbl">${compBR(meses[k])}</div><div class="val">${mwh(t[0])} <small>MWh</small></div><div class="from" title="Faixa de 80% (p10–p90)${t[3] ? ` · estimada da base ${mwh(t[3])} MWh` : ''}">${mwh(t[1])}–${mwh(t[2])}</div></div>`).join('')}
      ${tot.length > 3 ? kpi(`${tot.length} meses`, `${mwh(tot.reduce((a, t) => a + t[0], 0))} <small>MWh</small>`, `${mwh(tot.reduce((a, t) => a + t[1], 0))}–${mwh(tot.reduce((a, t) => a + t[2], 0))}`, null, 'accent', `Injeção prevista somada de ${compBR(meses[0])} a ${compBR(meses.at(-1))}; faixa de 80% (p10–p90) somada.`) : ''}</div>
    <div class="card"><div class="card-h"><h2>Injeção prevista · MWh${ajuda('Todas as usinas. Barra = previsão; traço = faixa de 80% (p10–p90). Método: estimada da base × performance mediana dos últimos 12 meses (sem meses fora da curva); sem estimada, mesmo mês do ano anterior com tendência; sem histórico, índice sazonal. Mês zerado seguido de mês acumulado é dividido entre os dois. É estimativa, não garantia.')}</h2></div><div class="card-b">
      <div class="prev-barras" role="img" aria-label="Injeção prevista por mês">${tot.map((t, k) => `<div class="pb" title="${compBR(meses[k])}: ${mwh(t[0])} MWh (${mwh(t[1])}–${mwh(t[2])})">
        <div class="pb-area"><span class="pb-faixa" style="bottom:${(t[1] / max) * 100}%;height:${((t[2] - t[1]) / max) * 100}%"></span><span class="pb-bar" style="height:${(t[0] / max) * 100}%"></span></div>
        <b>${mwh(t[0])}</b><small>${compBR(meses[k])}</small></div>`).join('')}</div>
    </div></div>
    <div class="card"><div class="card-h"><h2>Por usina · MWh${ajuda('A projeção de saldo já usa estes valores mês a mês.')}</h2></div><div class="card-b"><div class="grid-wrap"><table class="grid">
      <thead><tr><th>Usina</th><th>Método</th><th class="num" title="Performance">Perf.</th><th class="num" title="Meses de histórico usados">Meses</th>${meses.map((m) => `<th class="num">${compBR(m)}</th>`).join('')}</tr></thead>
      <tbody>${lista.map((u) => `<tr><td>${esc(u.nome)}</td><td>${esc(METODO_PREV[u.metodo] || u.metodo)}</td><td class="num">${u.fatorPerformance == null ? '—' : pct(u.fatorPerformance)}</td><td class="num">${u.mesesUsados}</td>
        ${u.meses.map((m) => `<td class="num" title="faixa ${mwh(m.p10Kwh)}–${mwh(m.p90Kwh)} MWh">${mwh(m.previstaKwh)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div></div></div>
    ${alertas.length ? `<div class="card"><div class="card-b"><details><summary><b>Alertas</b> <span class="count alerta">${alertas.length}</span></summary><ul class="note">${alertas.map(([n, a]) => `<li><b>${esc(n)}</b>: ${esc(a)}</li>`).join('')}</ul></details></div></div>` : ''}
`;
}

function telaExistente(sl) {
  const t = TODOS.find((x) => slug(x.m) === sl);
  const nome = t?.m || sl;
  return `<div class="page-head"><h1>${esc(nome)}</h1><span class="sub">${esc(t?.g || '')}</span></div>
  <div class="card placeholder"><p><b>${esc(nome)}</b> é uma tela que já existe no sistema de origem.</p>
  <p>Aqui fica só o módulo novo: abra <a href="#/rateio">${MODULO_NOVO}</a> ou volte para a <a href="#/home">home</a>.</p>
  <div class="skel" style="width:60%"></div><div class="skel" style="width:75%"></div><div class="skel" style="width:50%"></div></div>`;
}

// ---------------------------------------------------------------- componentes
function kpi(lbl, val, from, delta, cls = '', ajudaKpi = '') {
  const ajudaTxt = () => ajuda(ajudaKpi);
  return `<div class="card kpi ${cls}"><div class="lbl">${lbl}${ajudaTxt(ajuda)}</div><div class="val">${val}</div>${from ? `<div class="from">${from}</div>` : ''}${delta ? `<div class="delta ${delta.c}">${delta.t}</div>` : ''}</div>`;
}
function cargaBar(atual, novo, min) {
  const sc = (v) => Math.max(0, Math.min(v / 1.2, 1)) * 100;
  return `<div class="carga-cell" title="Carga atual ${pct(atual)} → nova ${pct(novo)} (mínimo ${pct(min)})"><div class="carga"><div class="fill" style="width:${sc(novo)}%"></div><div class="fill atual" style="width:${sc(atual)}%"></div><div class="mark" style="left:${sc(min)}%"></div></div></div>`;
}
const pill = (acao) => `<span class="pill ${acao.toLowerCase()}">${acao}</span>`;
const sevPill = (s) => `<span class="pill ${s}">${{ ok: '✓ OK', alerta: '⚠ Alerta', erro: '✕ Erro', info: 'i Info' }[s]}</span>`;
let nomesCache = { res: null, mapa: new Map() };
const nomeUsina = (id) => {
  if (nomesCache.res !== state.res) nomesCache = { res: state.res, mapa: new Map((state.res?.usinas || []).map((u) => [u.id, u.nome])) };
  return nomesCache.mapa.get(id) || id;
};

// gráfico de barras agrupadas (atual × novo)
function barras(el, labels, a, b, opts = {}) {
  const W = 640, H = 262, m = { t: 26, r: 10, b: 28, l: 56 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const { max, passos, fmt } = escala(Math.max(...a, ...b), { div: opts.div });
  const x0 = (i) => m.l + (iw / labels.length) * i;
  const gw = iw / labels.length;
  const bw = Math.min(26, (gw - 18) / 2);
  const y = (v) => m.t + ih - (v / max) * ih;
  const bar = (x, v, cor, i, s) => {
    const h = Math.max(0, (v / max) * ih), r = Math.min(4, h);
    const yy = m.t + ih - h;
    return `<path data-i="${i}" data-s="${s}" fill="${cor}" d="M${x},${m.t + ih} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + bw - r} Q${x + bw},${yy} ${x + bw},${yy + r} V${m.t + ih} Z"/>`;
  };
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.titulo || 'Saldo por mês, rateio atual × novo')}"><g class="axis">`;
  for (let k = 0; k <= passos; k++) {
    const v = (max / passos) * k;
    svg += `<line class="${k ? 'grid-line' : 'baseline'}" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  }
  labels.forEach((l, i) => (svg += `<text x="${x0(i) + gw / 2}" y="${H - 8}" text-anchor="middle">${esc(l)}</text>`));
  svg += `<text x="${m.l - 8}" y="${m.t - 14}" text-anchor="end">${esc(opts.unidade || '')}</text></g>`;
  labels.forEach((_, i) => {
    const cx = x0(i) + gw / 2;
    svg += bar(cx - bw - 1, a[i], 'var(--series-atual)', i, 'a') + bar(cx + 1, b[i], 'var(--series-novo)', i, 'b');
    svg += `<rect class="hit" data-i="${i}" x="${x0(i)}" y="${m.t}" width="${gw}" height="${ih}" fill="transparent"/>`;
  });
  svg += '</svg>';
  el.innerHTML = `<div class="chart">${svg}</div><div class="legend"><span><i style="background:var(--series-atual)"></i>${opts.na || 'Rateio atual'}</span><span><i style="background:var(--series-novo)"></i>${opts.nb || 'Novo rateio'}</span></div>
  ${opts.semTabela ? '' : `<details class="tableview"><summary>Ver tabela</summary><table class="grid"><thead><tr><th>Mês</th><th class="num">${opts.na || 'Atual'}</th><th class="num">${opts.nb || 'Novo'}</th></tr></thead><tbody>${labels.map((l, i) => `<tr><td>${l}</td><td class="num">${nf1.format(a[i] / (opts.div || 1))}</td><td class="num">${nf1.format(b[i] / (opts.div || 1))}</td></tr>`).join('')}</tbody></table></details>`}`;
  const tip = $('#tooltip');
  $$('.hit', el).forEach((h) => {
    h.onmousemove = (e) => {
      const i = +h.dataset.i;
      tip.innerHTML = `<b>${esc(labels[i])}</b><div class="row"><span>${opts.na || 'Atual'}</span><span>${nf1.format(a[i] / (opts.div || 1))} ${opts.unidade || ''}</span></div><div class="row"><span>${opts.nb || 'Novo'}</span><span>${nf1.format(b[i] / (opts.div || 1))} ${opts.unidade || ''}</span></div>`;
      tip.style.left = e.clientX + 14 + 'px'; tip.style.top = e.clientY + 14 + 'px'; tip.classList.add('show');
      $$('path', el).forEach((p) => (p.style.opacity = +p.dataset.i === i ? 1 : 0.45));
    };
    h.onmouseleave = () => { tip.classList.remove('show'); $$('path', el).forEach((p) => (p.style.opacity = 1)); };
  });
}

// ---------------------------------------------------------------- telas
const NOME_METODO = { personalizado: 'Personalizado', otimizado: 'Otimizado', classico: 'Clássica' };
/** Os três métodos com os mesmos dados e regras do rateio: R$ pago sem crédito, eficiência, saldo e crédito convertido. */
function cardComparacao(r) {
  if (!state.alt) return '';
  const emUsoM = r.params.metodo;
  const todos = { ...(state.alts || {}), [emUsoM]: { metodo: emUsoM, kpis: r.kpis, res: r, custoRs: custoSemCredito(r) } };
  const ms = METODOS.filter((m) => todos[m]);
  const mwhC = (v) => nf0.format(Math.round(v / 1000));
  const linhas = [
    ['Pago sem crédito', 'R$/mês', (x) => nf0.format(x.custoRs), (x) => x.custoRs, -1, 'Consumo das UCs sem crédito no horizonte × tarifa da UC: o que a empresa paga à distribuidora. É o critério para escolher o método.'],
    ['Eficiência', '', (x) => pct(x.kpis.eficienciaNova), (x) => x.kpis.eficienciaNova, 1, 'Crédito gerado que compensa consumo no mês (o resto vira saldo).'],
    [`Saldo em ${r.params.horizonteMeses} meses`, 'MWh', (x) => mwhC(x.kpis.saldoFimUniversoNovoKwh), (x) => x.kpis.saldoFimUniversoNovoKwh, -1],
    ['Saldo → desconto', 'R$', (x) => nf0.format(x.kpis.saldoConvertidoRs), (x) => x.kpis.saldoConvertidoRs, 1, `Saldo parado que passa a ser usado em ${r.params.horizonteMeses} meses. Antecipa o uso do saldo; não é economia nova.`],
  ];
  const melhorDe = (f, dir) => { const vs = ms.map((m) => f(todos[m]) * dir); const max = Math.max(...vs); return vs.filter((v) => Math.abs(v - max) < 1e-6 * Math.max(1, Math.abs(max))).length === vs.length ? '' : ms[vs.indexOf(max)]; };
  const best = ms.slice().sort((a, b) => todos[a].custoRs - todos[b].custoRs)[0];
  const ganhoRs = todos[emUsoM].custoRs - todos[best].custoRs;
  const selo = best !== emUsoM && ganhoRs >= 1 ? `<span class="tag-ganho">${NOME_METODO[best]} −${brl.format(ganhoRs)}/mês</span>` : '';
  const botao = best !== emUsoM && ganhoRs >= 1 ? `<button class="btn sm right" id="btnTrocaMetodo" data-m="${best}">Usar ${nomeMetodo(best).toLowerCase()}</button>` : '';
  const emUso = (m) => (emUsoM === m ? ' <span class="em-uso">em uso</span>' : '');
  return `<div class="card comp"><div class="card-h"><h2>Métodos${ajuda('Mesmas UCs, ações e regras do rateio; muda só o cálculo do percentual. Personalizado = ótimo por UC (consumo sazonal, tarifa, saldo e injeção prevista). Otimizado = water-filling. Clássica = fórmula da planilha empresa (L/M/N).')}</h2>${selo}${botao}</div>
    <div class="grid-wrap"><table class="grid comp-tab metodos"><thead><tr><th></th>${ms.map((m) => `<th class="num">${NOME_METODO[m]}${emUso(m)}</th>`).join('')}</tr></thead>
    <tbody>${linhas.map(([n, un, fmt, f, dir, t]) => { const mm = melhorDe(f, dir); return `<tr><td>${n}${un && ' ·'} <span>${un}${ajuda(t)}</span></td>${ms.map((m) => `<td class="num ${mm === m ? 'melhor' : ''}">${fmt(todos[m])}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div></div>`;
}
/** Cenário Estável × regra padrão, comparados em R$ no consumo real dos últimos meses (backtest do motor). */
/** Cenário Estável × regra padrão (mesmo método): só com o histórico de consumo das UCs (comparação em R$). */
function calcularEstavel() {
  if (state.est !== undefined) return state.est;
  state.est = null;
  if (!state.res.backtest) return null;
  try {
    const emUso = !!state.res.params.prioridadeEstavel;
    const res = calcular({ ...state.entrada, params: { ...state.res.params, prioridadeEstavel: !emUso, agendaRerateio: false } });
    state.est = { emUso, padrao: emUso ? res : state.res, estavel: emUso ? state.res : res };
  } catch { state.est = null; }
  return state.est;
}
function ligarEstavel(raiz) {
  const be = $('#btnEstavel', raiz);
  if (be) be.onclick = () => { state.entrada.params = { ...state.entrada.params, prioridadeEstavel: be.dataset.v === '1' }; recalcular(be.dataset.v === '1' ? 'Cenário Estável' : 'Regra padrão'); };
}
function cardEstavel(r) {
  if (state.est === undefined) {
    if (!r.backtest) return '';
    // a tela aparece antes; o card entra quando a comparação termina (se a tela ainda for a mesma)
    setTimeout(() => {
      calcularEstavel();
      const box = $('#cardEst');
      if (!box || state.res !== r) return;
      box.outerHTML = cardEstavel(r);
      ligarEstavel($('#tab') || document);
    }, 30);
    return '<div id="cardEst"></div>';
  }
  const e = state.est;
  if (!e) return '';
  const bt = e.padrao.backtest, be = e.estavel.backtest;
  const fim = (state.fonte === 'base' && state.banco?.competenciaDados) || state.entrada.competencia;
  const [a, m] = fim.split('-').map(Number);
  const ini = new Date(Date.UTC(a, m - bt.meses, 1));
  const periodo = `${String(ini.getUTCMonth() + 1).padStart(2, '0')}/${ini.getUTCFullYear()} a ${compBR(fim)}`;
  const mwhC = (v) => nf1.format(v / 1000);
  const col = (c, k, n) => ({ c, k, n });
  const cols = [col(bt.atual, null, 'Atual'), col(bt.novo, e.padrao.kpis, `Regra padrão${e.emUso ? '' : ' <span class="em-uso">em uso</span>'}`), col(be.novo, e.estavel.kpis, `Estável${e.emUso ? ' <span class="em-uso">em uso</span>' : ''}`)];
  const linhas = [
    ['Desconto · R$/mês', (x) => brl.format(x.c.economiaRsMes), (x) => x.c.economiaRsMes, 1, 'Crédito convertido em desconto no mês'],
    ['Pior mês · R$', (x) => brl.format(x.c.economiaRsPiorMes), (x) => x.c.economiaRsPiorMes, 1, 'Pior mês do período'],
    ['Sobra · MWh/mês', (x) => mwhC(x.c.sobraKwhMes), (x) => x.c.sobraKwhMes, -1, 'Crédito que sobrou e virou saldo'],
    ['Em UCs estáveis', (x) => pct(x.c.creditoEmEstaveis), (x) => x.c.creditoEmEstaveis, 1, 'Crédito em UCs de consumo estável'],
    ['Carga', (x) => pct(x.k ? x.k.cargaNova : r.kpis.cargaAtual), null, 0, 'Carga dos contratos'],
    ['UCs incluídas', (x) => (x.k ? nf0.format(x.k.incluidas) : '—'), null, 0, ''],
  ];
  const melhorIdx = (f, dir) => {
    if (!f || !dir) return -1;
    const v = cols.map(f);
    const best = dir > 0 ? Math.max(...v) : Math.min(...v);
    return v.filter((x) => Math.abs(x - best) < 1e-6).length === v.length ? -1 : v.findIndex((x) => Math.abs(x - best) < 1e-6);
  };
  const dif = be.novo.economiaRsMes - bt.novo.economiaRsMes;
  const leitura = Math.abs(dif) < 1
    ? 'Nos dados do período, o cenário Estável e a regra padrão dão o mesmo resultado: as UCs que completam a carga são as mesmas.'
    : dif > 0
      ? `No consumo real de ${periodo}, o Estável converteria ${brl.format(dif)}/mês a mais em desconto (${brl.format(dif * bt.meses)} no período) que a regra padrão, com as mesmas regras e a mesma carga mínima: muda só a ordem de escolha das UCs que completam a carga (as de consumo estável primeiro).`
      : `No consumo real de ${periodo}, a regra padrão converte ${brl.format(-dif)}/mês a mais que o Estável: mantenha a regra padrão.`;
  if (Math.abs(dif) < 1 && !e.emUso) return `<div class="card comp"><div class="card-h"><h2>Cenário Estável${ajuda(`Rateio aplicado ao consumo real de ${periodo}; ${nf0.format(bt.ucsEstaveis)} de ${nf0.format(bt.ucsComHistorico)} UCs com consumo estável. ${leitura}`)}</h2><span class="note">mesmo resultado da regra padrão</span></div></div>`;
  const selo = Math.abs(dif) < 1 ? '' : `<span class="tag-ganho">${dif > 0 ? 'Estável' : 'Regra padrão'} +${brl.format(Math.abs(dif))}/mês</span>`;
  return `<div class="card comp"><div class="card-h"><h2>Cenário Estável${ajuda(`Rateio aplicado ao consumo real de ${periodo}; ${nf0.format(bt.ucsEstaveis)} de ${nf0.format(bt.ucsComHistorico)} UCs com consumo estável (variação ≤ ${pct(r.params.cvEstavel)}). ${leitura} Valores estimados: crédito do mês (rateio × injetada média da usina) compensado no consumo do próprio mês, pela tarifa de cada UC.`)}</h2>${selo}
    <button class="btn sm right" id="btnEstavel" data-v="${e.emUso ? '0' : '1'}">${e.emUso ? 'Voltar à regra padrão' : 'Usar Estável'}</button></div>
    <div class="table-wrap"><table class="grid comp-tab"><thead><tr><th></th>${cols.map((c) => `<th class="num">${c.n}</th>`).join('')}</tr></thead>
    <tbody>${linhas.map(([n, fmt, f, dir, t]) => { const b = melhorIdx(f, dir); return `<tr><td${t ? ` title="${esc(t)}"` : ''}>${n}</td>${cols.map((c, i) => `<td class="num ${i === b ? 'melhor' : ''}">${fmt(c)}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div></div>`;
}
/** Parecer executivo: manchete, 4 números que decidem e recomendações em ordem de impacto. */
function cardParecer(r) {
  const pe = parecerExecutivo(r, curvaAgressoras(r, state.alt?.res || null), { importada: importada() });
  const PRIO = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
  return `<section class="card parecer" aria-labelledby="parecerTit">
    <div class="parecer-topo"><h2 id="parecerTit">${esc(pe.manchete)}</h2></div>
    <div class="parecer-kpis">${pe.kpis.map((x) => `<div class="pk ${x.tom}"><span class="pk-rot">${esc(x.rotulo)}${ajuda(x.ajuda)}</span><b class="pk-val">${esc(x.valor)}${x.unidade ? `<small>${esc(x.unidade)}</small>` : ''}</b>${x.aba ? `<a class="pk-apoio" href="#/rateio/${x.aba}">${esc(x.apoio)}</a>` : `<span class="pk-apoio">${esc(x.apoio)}</span>`}</div>`).join('')}</div>
    ${pe.recomendacoes.length ? `<div class="parecer-recs"><h3>Ações</h3>
      <ol>${pe.recomendacoes.map((x) => `<li class="rec ${x.prioridade}"><span class="rec-prio">${PRIO[x.prioridade]}</span><a class="rec-txt" href="#/rateio/${x.aba}" title="${esc(x.detalhe)}"><b>${esc(x.titulo)}</b></a><span class="rec-imp">${esc(x.impacto)}</span></li>`).join('')}</ol></div>` : ''}
  </section>`;
}
const STATUS_ACOMP = { refazer: ['erro', 'Refazer'], atencao: ['alerta', 'Atenção'], no_plano: ['ok', 'No plano'], aguardando: ['', 'Aguardando'] };
/** Ganho mínimo (R$/mês) para pedir re-rateio de uma usina: o mesmo limite do motor (joelho da curva R$ × pedidos na simulação de 24 meses). */
const limiarRerateio = () => state.res?.params?.ganhoMinimoRerateioRsMes ?? 300;
/**
 * Acompanhamento por usina: ganho de refazer o rateio AGORA (perda evitável do rateio em vigor − do ótimo,
 * calculada UC a UC com o saldo de cada uma na foto) e, se há rateio salvo, o saldo real × planejado.
 */
async function carregarAcompanhamento(box) {
  if (!box || state.fonte !== 'base' || !state.res) return;
  const itens = curvaAgressoras(state.res, null).itens;
  const usinaPor = new Map(state.res.usinas.map((u) => [u.id, u]));
  let srv = null;
  try { const j = await (await fetch('/api/admin/rateio-gd/acompanhamento', { cache: 'no-store' })).json(); if (j.ok && j.plano) srv = j; } catch { /* opcional */ }
  if (!box.isConnected) return;
  const doSrv = new Map((srv?.linhas || []).map((l) => [l.id, l]));
  const linhas = itens.map((it) => {
    const g = it.recuperavelRs, lim = limiarRerateio(it), l = doSrv.get(it.id), u = usinaPor.get(it.id);
    const status = g >= lim ? 'refazer' : l && l.status !== 'aguardando' ? l.status : 'no_plano';
    const motivo = g >= lim ? `Refazer agora rende ${brl.format(g)}/mês (limite ${brl.format(lim)})` : l?.motivo || 'Rateio em vigor perto do ótimo';
    return { id: it.id, nome: it.nome, status, motivo, ganho: g, proximo: u?.proximoRateio || l?.proximoRateio || null, desvio: l?.desvio ?? null };
  }).sort((a, b) => ({ refazer: 0, atencao: 1, no_plano: 2, aguardando: 3 })[a.status] - ({ refazer: 0, atencao: 1, no_plano: 2, aguardando: 3 })[b.status] || b.ganho - a.ganho);
  const n = (st) => linhas.filter((l) => l.status === st).length;
  const ganhoTot = linhas.filter((l) => l.status === 'refazer').reduce((a, l) => a + l.ganho, 0);
  box.innerHTML = `<div class="card"><div class="card-h"><h2>Acompanhamento${ajuda(`Ganho de refazer = perda evitável do rateio em vigor na base − a do rateio ótimo, UC a UC, com o saldo de cada UC na foto ${compBR(state.banco?.competenciaDados || state.res.competencia)}. Refazer quando passa de ${brl.format(limiarRerateio())}/mês.${srv ? ` Desvio = saldo real × planejado do rateio salvo de ${compBR(srv.plano.competencia)}.` : ''} Próximo rateio = mês previsto em que manter o rateio passa a custar mais que o limite.`)}</h2>
    ${['refazer', 'atencao', 'no_plano'].map((st) => n(st) ? `<span class="pill ${STATUS_ACOMP[st][0]}">${n(st)} ${STATUS_ACOMP[st][1].toLowerCase()}</span>` : '').join(' ')}${ganhoTot > 0 ? ` <span class="tag-ganho">+${brl.format(ganhoTot)}/mês</span>` : ''}</div>
    <div class="table-wrap"><table class="grid acomp"><thead><tr><th>Usina</th><th>Status</th><th class="num" title="R$/mês líquidos de refazer o rateio agora">Ganho</th>${srv ? '<th class="num" title="Saldo real − planejado, sobre o saldo inicial">Desvio</th>' : ''}<th title="Re-rateio previsto">Próx. rateio</th></tr></thead><tbody>
    ${linhas.slice(0, 10).map((l) => `<tr class="clickable" data-usina="${esc(l.id)}"><td><b>${esc(l.nome)}</b></td><td><span class="pill ${STATUS_ACOMP[l.status][0]}" title="${esc(l.motivo)}">${STATUS_ACOMP[l.status][1]}</span></td><td class="num">${l.ganho >= 1 ? brl.format(l.ganho) : '—'}</td>${srv ? `<td class="num">${l.desvio == null ? '—' : `${l.desvio > 0 ? '+' : ''}${nf0.format(l.desvio * 100)}%`}</td>` : ''}<td>${l.proximo ? compBR(l.proximo) : '—'}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  bindUsinaRows(box);
}

/**
 * Alertas das usinas agrupados por tipo: o 1º número do texto é o valor da usina ("Saldo de 8 UCs…",
 * "Performance 78,1% < 80%…"), então "Saldo de # UCs…" em 17 usinas vira uma linha, com cada usina e o seu valor.
 */
function alertasPorTipo(usinas) {
  const VALOR = /(\d+(?:[.,]\d+)*%?)(\s+UCs?\b)?/;
  const grupos = new Map();
  for (const u of usinas) {
    for (const a of u.alertas.filter((x) => !x.startsWith('Rateio atual'))) {
      const m = a.match(VALOR);
      const chave = m ? a.replace(VALOR, (_, _n, uc) => `#${uc ? ' UCs' : ''}`) : a;
      const g = grupos.get(chave) || { exemplo: a, itens: [] };
      g.itens.push({ nome: u.nome, valor: m ? m[0].trim() : '' });
      grupos.set(chave, g);
    }
  }
  return [...grupos]
    .sort((x, y) => y[1].itens.length - x[1].itens.length)
    .map(([chave, g]) => {
      if (g.itens.length === 1) return { c: '', t: g.itens[0].nome, d: g.exemplo };
      const rotulo = chave.replace(/#\s?/, '');
      const nomes = g.itens.map((i) => (i.valor ? `${i.nome} (${i.valor})` : i.nome));
      const vis = nomes.length > 4 ? `${nomes.slice(0, 4).join(' · ')} e mais ${nomes.length - 4}` : nomes.join(' · ');
      return { c: '', t: `${rotulo} · ${g.itens.length} usinas`, d: vis, tudo: nomes.join(' · ') };
    });
}

function visao(el) {
  const r = state.res, k = r.kpis, p = r.params;
  const tot = r.projecoes.find((x) => x.escopo === 'TOTAL');
  const dEf = k.eficienciaNova - k.eficienciaAtual;
  const alertas = [
    ...r.validacoes.filter((v) => v.severidade === 'erro').map((v) => ({ c: 'err', t: `✗ ${v.descricao}`, d: v.detalhe })),
    ...alertasPorTipo(r.usinas),
    ...r.validacoes.filter((v) => v.severidade === 'alerta' && !['V11', 'V12'].includes(v.codigo)).map((v) => ({ c: '', t: `✗ ${v.descricao}`, d: v.detalhe })),
  ];
  el.innerHTML = `
  ${cardParecer(r)}
  <div class="grid-2">
    <div class="card"><div class="card-h"><h2>Saldo projetado · MWh${ajuda(`Saldo de créditos em ${p.horizonteMeses} meses, rateio atual × novo, com as UCs do rateio em cada cenário. ${mwh(k.saldoSaidaKwh)} MWh saem com as UCs retiradas.`)}</h2></div><div class="card-b" id="chTotal"></div></div>
    <div class="stack">
      ${cardComparacao(r)}
      <div class="card"><div class="card-h"><h2>Atenção</h2>${alertas.length ? `<span class="count alerta">${alertas.length}</span>` : ''}</div><div class="card-b alerts" style="max-height:260px;overflow:auto">${alertas.map((a) => `<div class="alert ${a.c}" title="${esc(a.tudo || a.d)}"><div><div class="t">${esc(a.t)}</div><div class="alert-d">${esc(a.d)}</div></div></div>`).join('') || '<div class="muted">Nada pendente</div>'}</div></div>
    </div>
  </div>
  ${cardEstavel(r)}
  <div id="acomp"></div>`;
  carregarAcompanhamento($('#acomp', el));
  barras($('#chTotal'), tot.pontos.map((x) => x.mes), tot.pontos.map((x) => x.saldoAtualKwh), tot.pontos.map((x) => x.saldoNovoKwh), { div: 1000, unidade: 'MWh', titulo: 'Saldo projetado' });
  bindUsinaRows(el);
  const bt = $('#btnTrocaMetodo', el);
  if (bt) bt.onclick = () => { state.entrada.params.metodo = bt.dataset.m; recalcular(nomeMetodo(bt.dataset.m)); };
  ligarEstavel(el);
}
// ---------------------------------------------------------------- foto vigente (o rateio em vigor, como está na base ou na planilha)
const fotoVigente = () => (state.fonte === 'base' ? state.banco?.foto : state.entrada.foto);
const ok = (b) => (b ? '<span class="pill ok">✓</span>' : '<span class="pill erro">✕ não confere</span>');
const alerta = (texto, porque) => `<span class="pill alerta" title="${esc(porque)}">⚠ ${texto}</span>`;
function telaVigente(el) {
  const f = fotoVigente();
  if (!f) { el.innerHTML = `<div class="card vazio"><div class="card-b"><b>Sem foto da base</b>${ajuda('Use ⟳ Gerar rateio para montar a carteira simulada.')}</div></div>`; return; }
  const onde = importada() ? 'planilha' : 'base', semDados = 'A usina não está na planilha das usinas: as linhas dela ficam fora do cálculo';
  const pt = ponteVigente(f, state.entrada.ucs, state.res.linhas), fora = pt.semDados + pt.repetidas + pt.fora, fisicas = importada() && state.entrada.auditoria?.fisicas;
  const somaOk = f.porUsina.filter((u) => Math.abs(u.somaPct - 100) <= 0.05).length;
  const conf = [
    ['Lidas = usadas', `Linhas lidas da ${onde} = linhas usadas no cálculo`, `${nf0.format(pt.lidas)} = ${nf0.format(pt.usadas)}${pt.semDados ? ` + ${nf0.format(pt.semDados)}` : ''}`,
      pt.semDados && pt.lidas === pt.usadas + pt.semDados ? alerta(`${nf0.format(pt.semDados)} sem dados da usina`, semDados) : ok(pt.lidas === pt.usadas)],
    ...(fisicas ? [['Pessoa física', 'Linhas de pessoa física não entram na foto nem no cálculo (LGPD)', nf0.format(fisicas), '<span class="pill info">fora</span>']] : []),
    ...(f.negativos?.linhas ? [['Saldo sem sinal', 'Saldo sem o sinal (export) = com o sinal + 2 × negativos', `${nf0.format(Math.round(f.saldoAbsKwh))} = ${nf0.format(Math.round(f.saldoKwh))} + ${nf0.format(Math.round(-2 * f.negativos.kwh))}`, ok(Math.abs(f.saldoAbsKwh - (f.saldoKwh - 2 * f.negativos.kwh)) < 1)]] : []),
    ['Soma 100%', `Usinas com rateio somando 100% na ${onde}`, `${somaOk} de ${f.usinas}`, somaOk === f.usinas ? ok(true) : alerta(`${f.usinas - somaOk} fora`, `Soma diferente de 100% está assim na própria ${onde}`)],
    ['Com rateio fora', `Toda linha com rateio na ${onde} está na sugestão`, nf0.format(pt.foraComRateio), ok(pt.foraComRateio === 0)],
    ['Ponte fecha', `Linhas da ${onde} − fora (usina sem dados, repetida ou 0%) + novas, reincluídas e transferidas = sugestão`, `${nf0.format(pt.lidas)} − ${nf0.format(fora)} + ${nf0.format(pt.novas)} = ${nf0.format(pt.sugestao)}`, ok(pt.lidas - fora + pt.novas === pt.sugestao)],
  ];
  const linha = (u) => `<tr ${u.id ? `class="clickable" data-usina="${esc(u.id)}"` : ''}><td><b>${esc(u.nome)}</b>${u.id ? '' : ` ${alerta('sem dados', semDados)}`}</td><td>${esc(u.distribuidora)}</td><td class="num">${comDe(u.comRateio, u.linhas)}</td><td class="num">${Math.abs(u.somaPct - 100) <= 0.05 ? pp(u.somaPct) : `<span class="pill alerta" title="Soma diferente de 100% na ${onde}">${pp(u.somaPct)}</span>`}</td><td class="num">${mwh(u.saldoAbsKwh)}</td><td class="num">${mwh(u.compensavelKwhMes)}</td></tr>`;
  el.innerHTML = `
  <div class="kpis">
    ${kpi('Usinas', nf0.format(f.usinas), '')}
    ${kpi('Linhas', nf0.format(f.linhas), `${nf0.format(f.comRateio)} com rateio`, null, 'accent', `Linhas do cadastro de rateio, como estão na ${onde}.`)}
    ${kpi('UCs distintas', nf0.format(f.ucsDistintas), f.emMaisDeUmaUsina ? `${nf0.format(f.emMaisDeUmaUsina)} em 2+ usinas` : '')}
    ${kpi('Saldo', `${mwh(f.saldoAbsKwh)} <small>MWh</small>`, f.negativos?.linhas ? `${nf0.format(f.negativos.linhas)} negativa${f.negativos.linhas === 1 ? '' : 's'}` : '', null, '', `Saldo de créditos: ${nf0.format(Math.round(f.saldoAbsKwh))} kWh sem o sinal, igual ao saldo absoluto do export. Saldo negativo é crédito gravado com sinal e conta sem o sinal.`)}
    ${kpi('Compensável', `${mwh(f.compensavelKwhMes)} <small>MWh/mês</small>`, '')}
  </div>
    <div class="card"><div class="card-h"><h2>Conferência</h2>${conf.every((x) => !x[3].includes('erro') && !x[3].includes('alerta')) ? '<span class="pill ok">✓ tudo confere</span>' : ''}</div>
      <table class="grid conf"><tbody>${conf.map(([n, t, v, st]) => `<tr title="${esc(t)}"><td>${n}</td><td class="num">${v}</td><td>${st}</td></tr>`).join('')}</tbody></table>
    </div>
  <div class="card" style="margin-top:14px"><div class="card-h"><h2>Usinas · em vigor${ajuda('Clique na usina para ver a sugestão dela.')}</h2></div>
  <div class="table-wrap"><table class="grid"><thead><tr><th>Usina</th><th>Distribuidora</th><th class="num" title="UCs com rateio > 0 de todas as linhas da usina na ${onde}">Com rateio</th><th class="num" title="Soma do rateio">Soma</th><th class="num" title="Saldo, MWh">Saldo</th><th class="num" title="Compensável, MWh/mês">Compensável</th></tr></thead><tbody>${f.porUsina.map(linha).join('')}</tbody><tfoot><tr><td><b>Total</b></td><td></td><td class="num"><b>${comDe(f.comRateio, f.linhas)}</b></td><td></td><td class="num"><b>${mwh(f.saldoAbsKwh)}</b></td><td class="num"><b>${mwh(f.compensavelKwhMes)}</b></td></tr></tfoot></table></div></div>`;
  bindUsinaRows(el);
}
/** "34 de 36": UCs com rateio de todas as linhas (só "34" quando todas têm rateio). */
const comDe = (com, linhas) => (linhas > com ? `${nf0.format(com)} <span class="note">de ${nf0.format(linhas)}</span>` : nf0.format(com));
// ---------------------------------------------------------------- usinas agressoras
const CLASSE_TXT = { A: 'prioridade', B: 'acompanhar', C: 'baixa' };
/** Ação da regra numa etiqueta curta; a frase completa fica no título. */
const ROTULO_ACAO = { performance: 'Cobrar geração', carga: 'Receber UCs', saldo: 'Zerar saldo alto', sobra: 'Incluir UCs', descoberto: 'Cobrir consumo', cadastro: 'Corrigir cadastro', dados: 'Conferir dados' };
function chipsAcoes(acoes) {
  if (!acoes.length) return '<span class="pill ok" title="Dentro das regras">✓</span>';
  const por = new Map();
  for (const a of acoes) por.set(a.regra, [...(por.get(a.regra) || []), a.texto]);
  return [...por].map(([regra, textos]) => `<span class="pill alerta" title="${esc(textos.join(' · '))}">${ROTULO_ACAO[regra] || regra}</span>`).join(' ');
}
function curvaAbcSvg(itens) {
  const W = 640, H = 240, m = { t: 18, r: 14, b: 30, l: 46 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = itens.length;
  const x = (i) => m.l + (iw * (i + 1)) / n;
  const y = (v) => m.t + ih - v * ih;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Curva ABC: perda acumulada por usina"><g class="axis">`;
  for (const v of [0, 0.25, 0.5, 0.75, 1]) svg += `<line class="${v ? 'grid-line' : 'baseline'}" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v * 100}%</text>`;
  for (const [v, t] of [[0.8, 'A · 80%'], [0.95, 'B · 95%']]) svg += `<line class="ref" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="ref-t" x="${m.l + 6}" y="${y(v) - 4}">${t}</text>`;
  svg += `<text x="${m.l + iw / 2}" y="${H - 6}" text-anchor="middle">usinas por perda (${n})</text></g>`;
  const pts = [`${m.l},${y(0)}`, ...itens.map((it, i) => `${x(i).toFixed(1)},${y(it.acumulado).toFixed(1)}`)];
  svg += `<path class="abc-area" d="M${pts.join(' L')} L${x(n - 1)},${y(0)} Z"/><path class="abc-linha" d="M${pts.join(' L')}"/>`;
  itens.forEach((it, i) => (svg += `<circle class="abc-pt c${it.classe}" cx="${x(i)}" cy="${y(it.acumulado)}" r="${n > 40 ? 3 : 4}"/><rect class="hit" data-i="${i}" x="${x(i) - iw / n}" y="${m.t}" width="${iw / n}" height="${ih}" fill="transparent"/>`));
  return svg + '</svg>';
}
function telaAgressoras(el) {
  const r = state.res;
  const c = curvaAgressoras(r, state.alt?.res || null);
  const { itens, total, concentracao: k } = c;
  if (!itens.length) { el.innerHTML = '<div class="card"><div class="card-b">Sem usinas nesta competência.</div></div>'; return; }
  const mwhm = (v) => nf1.format(v / 1000);
  const top = itens.filter((x) => x.perdaAtualRs > 0).slice(0, 15);
  const maxTop = Math.max(1, ...top.map((x) => Math.max(x.perdaAtualRs, x.perdaNovoRs)));
  const nA = k.usinasA;
  const metodoTxt = (m) => nomeMetodo(m).toLowerCase();
  const nota = `Perda evitável = consumo compensável pago à distribuidora no mês em que sobrou crédito na mesma usina (o menor dos dois) × tarifa média das UCs, média mensal da projeção de ${r.projecoes?.[0]?.pontos?.length || 6} meses do motor: é o que o rateio resolve. Economia = consumo sem crédito a menos com o novo rateio × tarifa, medido em cada concessão com todas as UCs (a UC zerada ou liberada continua consumindo, então não vira economia). Redução = perda evitável a menos na usina. O consumo sem crédito acima da sobra é falta de geração (${nf0.format(total.faltaGeracaoAtualKwh / 1000)} MWh/mês hoje; ação: cobrar a geradora ou buscar mais GD) e o crédito que sobra vira saldo da própria empresa; nenhum dos dois entra na perda. É estimativa, não garantia. * tarifa estimada. † UC com tarifa fora da faixa plausível na base (R$ ${nf2.format(TARIFA_MIN)}–${nf2.format(TARIFA_MAX)}/kWh ou mais de ${TARIFA_FATOR}× a mediana da distribuidora): no cálculo vale a mediana da distribuidora${total.ucsTarifaCorrigida ? ` (${nf0.format(total.ucsTarifaCorrigida)} UCs nesta competência)` : ''}; nada muda na base.`;
  el.innerHTML = `
    <div class="kpis">
      ${kpi('Perda hoje', `${brl.format(total.perdaAtualRs)} <small>/mês</small>`, '', null, '', 'Perda evitável hoje: consumo pago à distribuidora enquanto sobra crédito na mesma usina.')}
      ${kpi('Perda nova', `${brl.format(total.perdaNovoRs)} <small>/mês</small>`, '', total.perdaNovoRs < total.perdaAtualRs ? { c: 'up', t: `− ${brl.format(total.perdaAtualRs - total.perdaNovoRs)}/mês` } : null, '', `Perda evitável com o novo rateio (método ${metodoTxt(r.params.metodo)}).`)}
      ${kpi('Economia', `${brl.format(total.recuperavelRs)} <small>/mês</small>`, `média ${r.params.horizonteMeses} meses`, total.recuperavelRs > 0 ? null : { c: 'down', t: 'sem economia neste método' }, 'accent', `Economia do novo rateio: consumo sem crédito a menos na concessão, contando as UCs que saem · média dos ${r.params.horizonteMeses} meses projetados (parte é saldo acumulado sendo usado). Caixa a menos pago à distribuidora.`)}
      ${kpi('Concentração', `${nA} <small>usina${nA === 1 ? '' : 's'}</small>`, `${pct(k.fracaoPerda)} da perda`, null, '', `${pct(k.fracaoUsinas)} das usinas = ${pct(k.fracaoPerda)} da perda (classe A).`)}
      ${kpi('Saldo ocioso', brl.format(total.saldoOciosoRs), `${mwhm(total.saldoOciosoKwh)} MWh`, null, '', `Estoque: saldo acima de ${r.params.saldoMesesMax ?? 12} meses de consumo.`)}
    </div>
    ${c.metodoMelhor ? `<div class="card comp faixa-acao"><div class="card-b"><span class="tag-ganho">+${brl.format(total.recuperavelAltRs - total.recuperavelRs)}/mês</span> <b>Método ${nomeMetodo(c.metodoMelhor).toLowerCase()}</b>${ajuda(`Mais economia com o método ${metodoTxt(c.metodoMelhor)}: ${brl.format(total.recuperavelAltRs)}/mês, contra ${brl.format(total.recuperavelRs)}/mês do método em uso (mesma entrada, menos consumo pago sem crédito).`)}
      <button class="btn sm right" id="btnMetodoAgr" data-m="${c.metodoMelhor}">Usar ${nomeMetodo(c.metodoMelhor).toLowerCase()}</button></div></div>` : ''}
    <div class="agr-grid">
      <div class="card"><div class="card-h"><h2>Curva ABC${ajuda('Curva ABC das agressoras: % acumulado da perda. A = até 80% da perda; B = até 95%.')}</h2></div><div class="card-b"><div class="chart" id="chAbc">${curvaAbcSvg(itens)}</div>
        <details class="tableview"><summary>Ver tabela</summary><table class="grid"><thead><tr><th>#</th><th>Usina</th><th class="num">Perda (R$/mês)</th><th class="num">Acumulado</th><th>Classe</th></tr></thead><tbody>${itens.map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.nome)}</td><td class="num">${brl.format(it.perdaAtualRs)}</td><td class="num">${pct(it.acumulado)}</td><td>${it.classe}</td></tr>`).join('')}</tbody></table></details></div></div>
      <div class="card"><div class="card-h"><h2>Maiores perdas · R$/mês${ajuda(`Hoje × novo rateio, ${top.length} usinas com maior perda.`)}</h2></div><div class="card-b">
        <div class="agr-barras" role="img" aria-label="Perda por usina, rateio atual e novo">${top.map((it) => `<div class="agr-l" title="${esc(it.nome)}: hoje ${brl.format(it.perdaAtualRs)} · novo ${brl.format(it.perdaNovoRs)}"><span class="agr-n">${esc(it.nome)}</span>
          <span class="agr-b"><i class="a" style="width:${(it.perdaAtualRs / maxTop) * 100}%"></i><i class="n" style="width:${(it.perdaNovoRs / maxTop) * 100}%"></i></span><b>${brl.format(it.perdaAtualRs)}</b></div>`).join('') || '<p class="note">Nenhuma usina com perda.</p>'}</div>
        <div class="legend"><span><i style="background:var(--series-atual)"></i>Rateio atual</span><span><i style="background:var(--series-novo)"></i>Novo rateio</span></div></div></div>
    </div>
    <div class="card" style="margin-top:14px"><div class="card-h"><h2>Usinas e ações${ajuda(`Regras do rateio: carga mínima ${pct(r.params.cargaMinima)} · performance mínima ${pct(r.params.performanceMinima)} · saldo até ${r.params.saldoMesesMax ?? 12} meses. ${nota}`)}</h2></div>
    <div class="table-wrap"><table class="grid agr-tab"><thead><tr><th>#</th><th>Usina</th><th>Classe</th><th class="num" title="Performance">Perf.</th><th title="Carga atual → nova">Carga</th><th class="num" title="Crédito parado, MWh/mês: atual → novo">Parado</th><th class="num" title="Sem crédito, MWh/mês: atual → novo">Sem crédito</th><th class="num" title="Tarifa, R$/kWh">Tarifa</th><th class="num" title="Perda evitável hoje, R$/mês">Perda hoje</th><th class="num" title="Perda evitável nova, R$/mês">Perda nova</th><th class="num" title="Redução da perda evitável, R$/mês">Redução</th><th title="Ações pelas regras do rateio (passe o mouse para o detalhe)">Ações</th></tr></thead>
    <tbody>${itens.map((it, i) => `<tr class="clickable" data-usina="${esc(it.id)}"><td>${i + 1}</td><td><b>${esc(it.nome)}</b><div class="note">${esc(it.distribuidora || '—')}</div></td>
      <td><span class="pill cls${it.classe}" title="Classe ${it.classe}: ${CLASSE_TXT[it.classe]}">${it.classe}</span></td>
      <td class="num ${it.performance < r.params.performanceMinima ? 'down' : ''}">${pct(it.performance)}</td>
      <td>${cargaBar(it.cargaAtual, it.cargaNova, r.params.cargaMinima)}<span class="note">${pct(it.cargaAtual)} → <b>${pct(it.cargaNova)}</b></span></td>
      <td class="num">${mwhm(it.sobraAtualKwh)} → ${mwhm(it.sobraNovoKwh)}</td><td class="num">${mwhm(it.descobertoAtualKwh)} → ${mwhm(it.descobertoNovoKwh)}</td>
      <td class="num">${nf2.format(it.tarifa)}${it.tarifaEstimada ? ' <span title="Sem tarifa nas UCs da usina: valor estimado">*</span>' : it.ucsTarifaCorrigida ? ` <span title="${it.ucsTarifaCorrigida} UC(s) com tarifa implausível na base (média da base ${nf2.format(it.tarifabase)}): usamos a mediana da distribuidora">†</span>` : ''}</td>
      <td class="num">${brl.format(it.perdaAtualRs)}</td><td class="num">${brl.format(it.perdaNovoRs)}</td><td class="num ${it.recuperavelRs > 0 ? 'up' : it.recuperavelRs < 0 ? 'down' : ''}">${brl.format(it.recuperavelRs)}</td><td class="agr-chips">${chipsAcoes(it.acoes)}</td></tr>`).join('')}</tbody></table></div></div>`;
  const tip = $('#tooltip');
  $$('#chAbc .hit', el).forEach((h) => {
    h.onmousemove = (e) => {
      const it = itens[+h.dataset.i];
      tip.innerHTML = `<b>${+h.dataset.i + 1}. ${esc(it.nome)}</b><div class="row"><span>Perda hoje</span><span>${brl.format(it.perdaAtualRs)}/mês</span></div><div class="row"><span>Acumulado</span><span>${pct(it.acumulado)}</span></div><div class="row"><span>Classe</span><span>${it.classe}</span></div>`;
      tip.style.left = e.clientX + 14 + 'px'; tip.style.top = e.clientY + 14 + 'px'; tip.classList.add('show');
    };
    h.onmouseleave = () => tip.classList.remove('show');
  });
  bindUsinaRows(el);
  const bt = $('#btnMetodoAgr', el);
  if (bt) bt.onclick = () => { state.entrada.params.metodo = bt.dataset.m; recalcular(nomeMetodo(bt.dataset.m)); };
}
/** Aviso ao lado da injetada só quando falta fatura da usina no período (completa = nada). */
function seloInjecao(id) {
  const f = state.entrada?.usinas?.find((x) => String(x.id) === String(id))?.faturaUsina;
  if (!f || f.meses >= f.periodo) return '';
  if (!f.meses) return ' <span class="pill erro" title="Sem fatura da usina lida na base: injeção estimada">✕</span>';
  return ` <span class="pill alerta" title="Fatura da usina lida em ${f.meses} de ${f.periodo} meses; a média usa só os meses com fatura">${f.meses}/${f.periodo}</span>`;
}
function tabelaUsinas(us) {
  const p = state.res.params;
  return `<table class="grid"><thead><tr><th>Usina</th><th>Distribuidora</th><th class="num" title="Contratada, MWh/mês">Contratada</th><th class="num" title="Injetada média, MWh/mês">Injetada</th><th class="num" title="Performance: gerada ÷ contratada">Perf.</th><th title="Carga do contrato: atual → nova">Carga</th><th class="num" title="UCs: atual → nova (passe o mouse para ver incluídas e zeradas)">UCs</th><th class="num" title="Saldo novo, MWh">Saldo</th><th class="num" title="Meses para zerar o saldo da usina com o novo rateio">Zera em</th><th title="Re-rateio agendado da usina">Próx. rateio</th><th>Status</th></tr></thead><tbody>${us
    .map((u) => `<tr class="clickable" data-usina="${esc(u.id)}"><td><b>${esc(u.nome)}</b></td><td>${esc(u.distribuidora)}</td><td class="num">${mwh(u.contratadaKwhMes)}</td><td class="num">${mwh(u.injetadaMediaKwh)}${u.injetadaProxy ? ' <span title="Sem fatura da usina: 100% da gerada">*</span>' : ''}${seloInjecao(u.id)}</td><td class="num ${u.abaixoPerformance ? 'down' : ''}">${pct(u.performance)}</td><td>${cargaBar(u.cargaAtual, u.cargaNova, p.cargaMinima)}<span class="note">${pct(u.cargaAtual)} → <b>${pct(u.cargaNova)}</b></span></td><td class="num" title="+${u.incluidas || 0} incluída(s) · −${u.zeradas || 0} zerada(s)">${u.ucsAtual} → ${u.ucsNovo}</td><td class="num">${mwh(u.saldoNovoKwh)}</td><td class="num">${u.mesesParaZerar == null ? (u.horizonteMeses ? `<span title="Não zera em ${u.horizonteMeses} meses">&gt; ${u.horizonteMeses} m</span>` : '—') : `${u.mesesParaZerar} m`}</td><td>${u.proximoRateio ? compBR(u.proximoRateio) : '—'}</td><td>${(() => { const al = u.alertas.filter((a) => !a.startsWith('Rateio atual')); return al.length ? `<span class="pill alerta" title="${esc(al.join(' · '))}" aria-label="Atenção: ${esc(al.join(' · '))}">⚠</span>` : '<span class="pill ok" title="Sem pendências" aria-label="OK">✓</span>'; })()}</td></tr>`)
    .join('')}</tbody></table>`;
}
/** Linha de usina abre a tela da usina: clique, Enter ou espaço (tabindex para o teclado). */
const bindUsinaRows = (el) => $$('tr[data-usina]', el).forEach((tr) => {
  const abrir = () => (location.hash = `#/rateio/usina/${encodeURIComponent(tr.dataset.usina)}`);
  tr.tabIndex = 0;
  tr.onclick = abrir;
  tr.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } };
});

function telaUsinas(el) {
  const us = state.res.usinas, p = state.res.params;
  el.innerHTML = `<div class="card"><div class="card-h"><h2>Usinas${ajuda(`Clique numa usina para abrir o resumo do rateio. Barra laranja = carga nova · traço azul = carga atual · marca = mínimo ${pct(p.cargaMinima)}`)}</h2></div><div class="table-wrap">${tabelaUsinas(us)}</div></div>`;
  bindUsinaRows(el);
}

function telaUsina(id) {
  const el = $('#tab');
  const r = state.res, p = r.params;
  const u = r.usinas.find((x) => x.id === id);
  if (!u) return telaUsinas(el);
  const { ls, ret, novas, transf } = gruposUsina(r, id);
  const conc = r.concessoes.find((c) => c.distribuidora === u.distribuidora);
  const proj = r.projecoes.find((x) => x.escopo === id);
  const soma = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const row = (k, a, b) => `<span class="k">${k}</span><span class="v">${a}</span><span class="v">${b}</span>`;
  el.innerHTML = `
  <div class="usina-head"><a class="btn sm" href="#/rateio/usinas" aria-label="Voltar para Usinas">‹ Usinas</a><h2>${esc(u.nome)}</h2><span class="sub">${esc(u.distribuidora)} · média ${esc(u.periodoMedia)}</span>
  <div class="actions"><button class="btn sm" id="verAnalise" title="Ver as linhas desta usina na Análise do Rateio">Ver linhas</button><button class="btn sm" id="planilhaUsina" title="Planilha desta usina, com as fórmulas: Resumo · Análise do Rateio · Notas">⇩ Planilha</button></div></div>
  ${u.alertas.length ? `<div class="alerts" style="margin-bottom:12px">${u.alertas.map((a) => `<div class="alert"><div>${esc(a)}</div></div>`).join('')}</div>` : ''}
  <div class="bloco">
    <div class="mini"><h3>Geração × contrato</h3><div class="kv"><span></span><span class="h">kWh/mês</span><span class="h"></span>
      ${row('Contratada', kwh(u.contratadaKwhMes), '')}${row('Gerada (média)', kwh(u.geradaMediaKwh), pct(u.performance))}${row(u.injetadaProxy ? 'Injetada (proxy)' : 'Injetada (faturas)', kwh(u.injetadaMediaKwh), seloInjecao(u.id))}</div></div>
    <div class="mini"><h3>Consumo e carga</h3><div class="kv"><span></span><span class="h">Atual</span><span class="h">Novo</span>
      ${row('Compensável (kWh/mês)', kwh(u.compensavelAtualKwh), kwh(u.compensavelNovoKwh))}${row('Carga do contrato', pct(u.cargaAtual), pct(u.cargaNova))}${row('Total concessão', pct(conc.cargaAtual), pct(conc.cargaNova))}</div></div>
    <div class="mini"><h3>Saldo (kWh)</h3><div class="kv"><span></span><span class="h">Atual</span><span class="h">Novo</span>
      ${row('Saldo das UCs', kwh(u.saldoAtualKwh), kwh(u.saldoNovoKwh))}${row(`Em ${p.horizonteMeses} meses`, kwh(proj.pontos.at(-1).saldoAtualKwh), kwh(proj.pontos.at(-1).saldoNovoKwh))}${row('Total concessão', kwh(conc.saldoAtualKwh), kwh(conc.saldoAberturaNovoKwh))}</div></div>
    <div class="mini"><h3>UCs</h3><div class="kv"><span></span><span class="h">UCs</span><span class="h">MWh/mês</span>
      ${row('No rateio', `${u.ucsAtual} → ${u.ucsNovo}`, '')}${row('Incluídas', u.incluidas, mwh(soma(ls.filter((l) => l.acao === 'Incluir'), (l) => l.compensavelKwhMes)))}${row('Retiradas', ret.length, mwh(soma(ret, (l) => l.compensavelKwhMes)))}${row('Transferidas', transf.length, mwh(soma(transf, (l) => l.compensavelKwhMes)))}</div></div>
  </div>
  <div class="grid-2" style="margin-top:14px">
    <div class="card"><div class="card-h"><h2>Saldo projetado · MWh${ajuda(`Saldo das UCs da usina em ${p.horizonteMeses} meses, rateio atual × novo.`)}</h2></div><div class="card-b" id="chUsina"></div></div>
    <div class="card"><div class="card-h"><h2>Observações para o e-mail${ajuda('Formato aprovado para o e-mail à distribuidora.')}</h2><button class="btn sm right" id="copiarObs" title="Copiar com a formatação, para colar no e-mail">Copiar</button></div><div class="card-b" id="obsEmail" style="font-size:12.5px;line-height:1.6">${observacoes(u, ls, ret, novas, transf)}</div></div>
  </div>`;
  barras($('#chUsina'), proj.pontos.map((x) => x.mes), proj.pontos.map((x) => x.saldoAtualKwh), proj.pontos.map((x) => x.saldoNovoKwh), { div: 1000, unidade: 'MWh' });
  $('#verAnalise').onclick = () => { Object.assign(state.analise, { usina: id, acao: '', motivo: '', q: '', page: 0 }); location.hash = '#/rateio/analise'; };
  $('#planilhaUsina').onclick = () => exportar('usina', id);
  $('#copiarObs').onclick = () => copiarHtml(`<b>${esc(u.nome)}</b><br><br>${$('#obsEmail').innerHTML}`);
}
/** Copia HTML (cola formatado no e-mail) com o texto simples junto (cola em qualquer lugar). */
async function copiarHtml(html) {
  html = html.replace(/>\s+</g, '><');
  const corpo = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${html}</div>`;
  const simples = html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/t[dh]>/gi, '\t').replace(/<\/tr>/gi, '\n').replace(/<\/(p|table)>/gi, '\n\n');
  const texto = new DOMParser().parseFromString(simples, 'text/html').body.textContent.replace(/\u00a0/g, ' ').replace(/\t\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  try {
    if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([corpo], { type: 'text/html' }), 'text/plain': new Blob([texto], { type: 'text/plain' }) })]);
    else await navigator.clipboard.writeText(texto);
    toast('Copiado: cole no e-mail com Ctrl+V.');
  } catch {
    toast('Não foi possível copiar: selecione o texto e use Ctrl+C.', 6000);
  }
}
/** Linhas da usina separadas como as observações do e-mail usam. */
function gruposUsina(r, id) {
  const ls = r.linhas.filter((l) => l.usinaId === id);
  return {
    ls,
    ret: ls.filter((l) => l.acao === 'Zerar'),
    novas: ls.filter((l) => l.motivo === 'novaSemSaldo'),
    transf: ls.filter((l) => l.motivo === 'duplicidade' || l.motivo === 'liberadaPerformance' || l.motivo === 'transferidaExcedente' || l.motivo === 'realocada'),
  };
}
/** E-mail da concessão no formato aprovado: tabela por usina com TOTAL, evolução do saldo e observações. */
function emailConcessao(c) {
  const r = state.res;
  const us = r.usinas.filter((u) => u.distribuidora === c.distribuidora);
  const g = new Map(us.map((u) => [u.id, gruposUsina(r, u.id)]));
  const soma = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const ret = (u) => g.get(u.id).ret;
  const distintas = (f) => new Set(r.linhas.filter((l) => g.has(l.usinaId) && f(l)).map((l) => chaveDup(l.instalacao))).size;
  // no TOTAL, excluída é só quem sai da concessão: UC que fica ou foi transferida para outra usina dela não conta,
  // e UC repetida conta uma vez; assim saldo atual − excluídas + entradas = saldo da situação futura
  const fica = new Set(r.linhas.filter((l) => g.has(l.usinaId) && l.pctNovo > 0).map((l) => chaveDup(l.instalacao)));
  const saem = [...new Map(us.flatMap(ret).filter((l) => !fica.has(chaveDup(l.instalacao))).map((l) => [chaveDup(l.instalacao), l])).values()];
  const clientes = [...new Set(state.entrada.usinas.filter((x) => g.has(x.id)).map((x) => x.cliente).filter(Boolean))].join(' / ');
  const B = 'border:1px solid #c8cdd2;padding:4px 8px;';
  const cab = (t, cor = '#0F4C5C') => `<th style="${B}background:${cor};color:#fff;text-align:center">${t}</th>`;
  const LINHAS = [
    ['Energia contratada (kWh/mês)', (u) => kwh(u.contratadaKwhMes), kwh(c.contratadaKwhMes)],
    ['Período da média', (u) => esc(u.periodoMedia), ''],
    ['Energia gerada, média (kWh/mês)', (u) => kwh(u.geradaMediaKwh), kwh(soma(us, (u) => u.geradaMediaKwh))],
    ['Energia injetada, média (kWh/mês)', (u) => kwh(u.injetadaMediaKwh) + (u.injetadaProxy ? ' (proxy)' : ''), kwh(c.injetadaKwhMes)],
    ['UCs no rateio', (u) => u.ucsAtual, distintas((l) => l.pctAtual > 0)],
    ['UCs no rateio, situação futura', (u) => u.ucsNovo, distintas((l) => l.pctNovo > 0), 1],
    ['Consumo compensável (kWh/mês)', (u) => kwh(u.compensavelAtualKwh), kwh(c.compensavelAtualKwh)],
    ['Consumo compensável, situação futura (kWh/mês)', (u) => kwh(u.compensavelNovoKwh), kwh(c.compensavelNovoKwh), 1],
    ['Atendimento do contrato', (u) => pct(u.cargaAtual), pct(c.cargaAtual)],
    ['Atendimento do contrato, situação futura', (u) => pct(u.cargaNova), pct(c.cargaNova), 1],
    ['Saldo de créditos (kWh)', (u) => kwh(u.saldoAtualKwh), kwh(c.saldoAtualKwh)],
    ['Saldo de créditos, situação futura (kWh)', (u) => kwh(u.saldoNovoKwh), kwh(c.saldoAberturaNovoKwh), 1],
    ['UCs excluídas', (u) => ret(u).length, saem.length],
    ['UCs excluídas: consumo compensável (kWh/mês)', (u) => kwh(soma(ret(u), (l) => l.compensavelKwhMes)), kwh(soma(saem, (l) => l.compensavelKwhMes))],
    ['UCs excluídas: saldo de créditos (kWh)', (u) => kwh(soma(ret(u), (l) => l.saldoKwh)), kwh(soma(saem, (l) => l.saldoKwh))],
  ];
  const tabela = `<table style="border-collapse:collapse;font-size:10pt"><tr>${cab('')}${us.map((u) => cab(esc(u.nome))).join('')}${cab('TOTAL', '#E87722')}</tr>
    ${LINHAS.map(([rot, f, tot, fut]) => `<tr><td style="${B}${fut ? 'font-weight:bold' : ''}">${rot}</td>${us.map((u) => `<td style="${B}text-align:right">${f(u)}</td>`).join('')}<td style="${B}text-align:right;font-weight:bold;background:${fut ? '#E2EFDA' : '#FCE4D6'}">${tot}</td></tr>`).join('')}</table>`;
  const proj = r.projecoes.find((x) => x.escopo === c.distribuidora) || r.projecoes.find((x) => semAcento(x.escopo) === semAcento(c.distribuidora));
  const pts = proj?.pontos || [];
  const evolucao = pts.length ? `<p><b>Evolução do saldo de créditos em ${pts.length} meses (${pts[0].mes} a ${pts.at(-1).mes}): rateio atual × novo rateio (MWh)</b></p>
    <table style="border-collapse:collapse;font-size:10pt"><tr>${cab('')}${pts.map((x) => cab(esc(x.mes))).join('')}</tr>
    ${[['Rateio atual', 'saldoAtualKwh'], ['Novo rateio', 'saldoNovoKwh']].map(([rot, k]) => `<tr><td style="${B}">${rot}</td>${pts.map((x) => `<td style="${B}text-align:right">${mwh(x[k])}</td>`).join('')}</tr>`).join('')}</table>` : '';
  const obs = us.map((u) => { const x = g.get(u.id); return `<p><b>${esc(u.nome)}</b><br>${observacoes(u, x.ls, x.ret, x.novas, x.transf)}</p>`; }).join('');
  return `<p><b>Assunto:</b> Novo rateio GD${clientes ? ` · ${esc(clientes)}` : ''} · ${esc(c.distribuidora)} · competência ${compBR(r.competencia)}</p>
    ${tabela}
    <p style="font-size:9pt;color:#555">Saldo da situação futura = saldo atual − saldo das UCs excluídas + saldo das UCs que entram. No TOTAL, UC alocada em duas usinas conta uma vez, e UC transferida para outra usina da concessão não conta como excluída.</p>
    ${evolucao}
    <p><b>Observações</b></p>${obs}`;
}
function observacoes(u, ls, ret, novas, transf) {
  const soma = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const out = [];
  if (ret.length) {
    const motivos = [...new Set(ret.map((l) => (MOTIVO[l.motivo] ?? l.motivo).toLowerCase()))].join(', ');
    const s = soma(ret, (l) => l.saldoKwh);
    out.push(`<b>UCs Retiradas:</b> ${esc(motivos)}.<br>&nbsp;&nbsp;– ${nUcs(ret.length)}, com ${mwh(soma(ret, (l) => l.compensavelKwhMes))} MWh/mês de consumo compensável e ${s > 0 ? mwh(s) + ' MWh de créditos' : 'sem saldo de créditos'}.`);
  }
  if (novas.length) out.push(`<b>UCs adicionadas:</b><br>&nbsp;&nbsp;– ${nUcs(novas.length, 'nova')}, com ${mwh(soma(novas, (l) => l.compensavelKwhMes))} MWh/mês de consumo compensável.`);
  const entr = ls.filter((l) => l.motivo === 'realocada');
  if (entr.length) out.push(`<b>UCs Transferidas, de outras usinas da concessão:</b><br>&nbsp;&nbsp;– ${nUcs(entr.length)}, com ${mwh(soma(entr, (l) => l.compensavelKwhMes))} MWh/mês de energia compensável, sem saldo de créditos.`);
  const dup = ls.filter((l) => l.motivo === 'duplicidade');
  if (dup.length) {
    // formato aprovado: "N UCs, com X MWh/mês de energia compensável, sem saldo de créditos (ou com Y MWh), de A para B"
    const destinos = [...new Set(dup.map((l) => l.motivoTexto.replace('Atendida pela usina ', '')))].join(', ');
    const s = soma(dup, (l) => l.saldoKwh);
    out.push(`<b>UCs Transferidas, em duplicidade de alocação em usinas:</b><br>&nbsp;&nbsp;– ${nUcs(dup.length)}, com ${mwh(soma(dup, (l) => l.compensavelKwhMes))} MWh/mês de energia compensável, ${s > 0 ? `com ${mwh(s)} MWh de créditos` : 'sem saldo de créditos'}, de ${esc(u.nome)} para ${esc(destinos)}.`);
  }
  out.push(`<b>Atendimento do contrato:</b><br>&nbsp;&nbsp;– Percentual de energia consumida pela contratada: ${pct(u.cargaAtual)} → ${pct(u.cargaNova)}.`);
  return out.join('<br><br>');
}

function analise(el) {
  const r = state.res, f = state.analise;
  const motivos = [...new Set(r.linhas.map((l) => l.motivo))];
  el.innerHTML = `<div class="card">
    <div class="filters">
      <label>Usina<select id="fUsina" autocomplete="off"><option value="">Todas</option>${r.usinas.map((u) => `<option value="${esc(u.id)}" ${f.usina === u.id ? 'selected' : ''}>${esc(u.nome)}</option>`).join('')}</select></label>
      <label>Ação<select id="fAcao"><option value="">Todas</option>${['Incluir', 'Manter', 'Zerar'].map((a) => `<option ${f.acao === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      <label>Motivo<select id="fMotivo"><option value="">Todos</option>${motivos.map((m) => `<option value="${m}" ${f.motivo === m ? 'selected' : ''}>${esc(MOTIVO[m] ?? m)}</option>`).join('')}</select></label>
      <form autocomplete="off"><label>UC<input id="fQ" type="search" autocomplete="off" value="${esc(f.q)}" placeholder="Instalação ou apelido" aria-label="Instalação ou apelido"></label></form>
      <button class="btn sm" id="fLimpar">Limpar</button>
      <span class="legenda-cols">Colunas${ajuda('G = saldo · H = consumo compensável · L = uso mensal do próprio saldo · M = demanda de crédito novo · N = novo rateio')}</span>
    </div>
    <div class="table-wrap" id="gridWrap"></div>
    <div class="pager" id="pager"></div>
  </div>`;
  const set = (k) => (e) => { f[k] = e.target.value; f.page = 0; desenharGrid(); };
  $('#fUsina').onchange = set('usina'); $('#fAcao').onchange = set('acao'); $('#fMotivo').onchange = set('motivo'); let tBusca;
  semRastro($('#fQ'));
  $('#fQ').oninput = (e) => { const q = e.target.value; clearTimeout(tBusca); tBusca = setTimeout(() => set('q')({ target: { value: q } }), 180); };
  $('#fLimpar').onclick = () => { Object.assign(f, { usina: '', acao: '', motivo: '', q: '', page: 0 }); analise(el); };
  desenharGrid();
}
const COLS = [
  ['usinaId', 'Usina', (l) => esc(nomeUsina(l.usinaId))],
  ['instalacao', 'Instalação', (l) => `<span class="mono">${esc(l.instalacao)}</span>`],
  ['apelido', 'Apelido', (l) => esc(l.apelido)],
  ['saldoKwh', 'Saldo G', (l) => kwh(l.saldoKwh), 'num', 'Saldo (G), kWh'],
  ['compensavelKwhMes', 'Comp. H', (l) => kwh(l.compensavelKwhMes), 'num', 'Consumo compensável (H), kWh/mês'],
  ['mesesSaldo', 'Meses', (l) => (l.mesesSaldo ? nf1.format(l.mesesSaldo) : '–'), 'num', 'Meses de saldo'],
  ['usoSaldoKwh', 'L', (l) => kwh(l.usoSaldoKwh), 'num', 'L: uso mensal do próprio saldo, kWh'],
  ['demandaKwh', 'M', (l) => kwh(l.demandaKwh), 'num', 'M: demanda de crédito novo, kWh'],
  ['pctAtual', 'Atual', (l) => pp(l.pctAtual), 'num', 'Rateio atual'],
  ['pctNovo', 'Novo N', (l) => `<b>${pp(l.pctNovo)}</b>`, 'num', 'Novo rateio (N)'],
  ['delta', 'Δ p.p.', (l) => { const d = l.pctNovo - l.pctAtual; return `<span class="delta-pp ${d > 0.004 ? 'pos' : d < -0.004 ? 'neg' : ''}">${d > 0 ? '+' : ''}${nf2.format(d)}</span>`; }, 'num'],
  ['creditoNovoKwh', 'Crédito', (l) => kwh(l.creditoNovoKwh), 'num', 'Crédito novo, kWh/mês'],
  ['acao', 'Ação', (l) => pill(l.acao)],
  ['motivoTexto', 'Motivo', (l) => (l.motivo === 'permanece' ? '' : esc(l.motivoTexto)), 'wrap'],
];
function linhasFiltradas() {
  const f = state.analise, q = f.q.trim().toLowerCase();
  let ls = state.res.linhas.filter((l) => (!f.usina || l.usinaId === f.usina) && (!f.acao || l.acao === f.acao) && (!f.motivo || l.motivo === f.motivo) && (!q || l.instalacao.toLowerCase().includes(q) || l.apelido.toLowerCase().includes(q)));
  if (f.sort) {
    const val = (l) => (f.sort === 'delta' ? l.pctNovo - l.pctAtual : f.sort === 'usinaId' ? nomeUsina(l.usinaId) : l[f.sort]);
    ls = [...ls].sort((a, b) => { const x = val(a), y = val(b); return (x > y ? 1 : x < y ? -1 : 0) * f.dir; });
  }
  return ls;
}
function desenharGrid() {
  const f = state.analise, ls = linhasFiltradas();
  const pages = Math.max(1, Math.ceil(ls.length / f.size));
  f.page = Math.min(f.page, pages - 1);
  const pg = ls.slice(f.page * f.size, (f.page + 1) * f.size);
  const sum = (k) => ls.reduce((s, l) => s + l[k], 0);
  $('#gridWrap').innerHTML = `<table class="grid"><thead><tr>${COLS.map(([k, n, , c, t]) => `<th class="sortable ${c === 'num' ? 'num' : ''}" data-k="${k}" tabindex="0" aria-sort="${f.sort === k ? (f.dir > 0 ? 'ascending' : 'descending') : 'none'}" title="${esc(t || n)} · ordenar">${n}${f.sort === k ? (f.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
  <tbody>${pg.map((l) => `<tr>${COLS.map(([, , fn, c]) => `<td class="${c || ''}">${fn(l)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${COLS.length}" class="muted">Nenhuma linha com esses filtros.</td></tr>`}</tbody>
  <tfoot><tr><td colspan="3">Total · ${nf0.format(ls.length)} linhas</td><td class="num">${kwh(sum('saldoKwh'))}</td><td class="num">${kwh(sum('compensavelKwhMes'))}</td><td></td><td class="num">${kwh(sum('usoSaldoKwh'))}</td><td class="num">${kwh(sum('demandaKwh'))}</td><td class="num">${f.usina ? pp(sum('pctAtual')) : ''}</td><td class="num">${f.usina ? pp(sum('pctNovo')) : ''}</td><td></td><td class="num">${kwh(sum('creditoNovoKwh'))}</td><td colspan="2"></td></tr></tfoot></table>`;
  $('#pager').innerHTML = `${ls.length ? f.page * f.size + 1 : 0}–${Math.min((f.page + 1) * f.size, ls.length)} de ${nf0.format(ls.length)}
    <div class="right"><select id="pgSize" aria-label="Linhas por página">${[25, 50, 100, 500].map((n) => `<option ${n === f.size ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <button class="btn sm" id="pgPrev" aria-label="Página anterior" ${f.page ? '' : 'disabled'}>‹</button><span>${f.page + 1} / ${pages}</span><button class="btn sm" id="pgNext" aria-label="Próxima página" ${f.page < pages - 1 ? '' : 'disabled'}>›</button>
    <button class="btn sm" id="pgExport" title="Exportar as linhas filtradas para Excel">⇩ Excel</button></div>`;
  const ordenar = (th) => { const k = th.dataset.k; f.dir = f.sort === k ? -f.dir : 1; f.sort = k; desenharGrid(); $(`th.sortable[data-k="${k}"]`)?.focus(); };
  $$('th.sortable').forEach((th) => {
    th.onclick = () => ordenar(th);
    th.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ordenar(th); } };
  });
  $('#pgSize').onchange = (e) => { f.size = +e.target.value; f.page = 0; desenharGrid(); };
  $('#pgPrev').onclick = () => { f.page--; desenharGrid(); };
  $('#pgNext').onclick = () => { f.page++; desenharGrid(); };
  $('#pgExport').onclick = async () => { try { await precisaXLSX(); } catch (e) { toast(`Não foi possível exportar: ${e.message}`, 8000); return; } const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, folhaAnalise(ls), 'Análise do Rateio'); baixarXlsx(wb, nomeArquivo('analise_rateio', 'xlsx')); };
}

function projecao(el) {
  const r = state.res;
  const opts = [['TOTAL', 'Todas as usinas'], ...r.concessoes.map((c) => [c.distribuidora, `Concessão ${c.distribuidora}`]), ...r.usinas.map((u) => [u.id, u.nome])];
  if (!r.projecoes.find((x) => x.escopo === state.escopo)) state.escopo = 'TOTAL';
  const pj = r.projecoes.find((x) => x.escopo === state.escopo);
  const s = (k) => pj.pontos.reduce((a, x) => a + x[k], 0);
  const fimA = pj.pontos.at(-1).saldoAtualKwh, fimN = pj.pontos.at(-1).saldoNovoKwh;
  el.innerHTML = `<div class="kpis">
    ${kpi('Saldo hoje', `${mwh(pj.aberturaNovoKwh)} <small>MWh</small>`, `atual ${mwh(pj.aberturaAtualKwh)}`, null, '', 'Saldo de abertura: novo rateio (atual = rateio da base).')}
    ${kpi(`Saldo em ${pj.pontos.at(-1).mes}`, `${mwh(fimN)} <small>MWh</small>`, `atual ${mwh(fimA)}`, { c: fimN <= fimA ? 'up' : 'down', t: `${fimN <= fimA ? '−' : '+'}${mwh(Math.abs(fimA - fimN))} MWh` }, 'accent')}
    ${kpi('Sobra', `${mwh(s('sobraNovoKwh'))} <small>MWh</small>`, `atual ${mwh(s('sobraAtualKwh'))}`, null, '', 'Crédito que sobra no período e vira saldo.')}
    ${kpi('Sem crédito', `${mwh(s('descobertoNovoKwh'))} <small>MWh</small>`, `atual ${mwh(s('descobertoAtualKwh'))}`, null, '', 'Consumo compensável sem crédito no período.')}
  </div>
  <div class="card"><div class="card-h"><h2>Saldo · ${pj.pontos[0].mes} a ${pj.pontos.at(-1).mes} · MWh${ajuda(`Evolução do saldo de créditos em ${r.params.horizonteMeses} meses, rateio atual × novo. Memorial por UC e mês: crédito novo = rateio × injetada; se o consumo compensável passa do crédito, usa o saldo; senão a sobra vira saldo. Créditos novos iguais nos dois cenários.`)}</h2>
    <div class="right"><select id="escopo" class="btn" autocomplete="off" aria-label="Escopo da projeção">${opts.map(([v, n]) => `<option value="${esc(v)}" ${v === state.escopo ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div></div>
    <div class="card-b"><div id="chProj" class="ch-largo"></div></div>
    <div class="table-wrap"><table class="grid"><thead><tr><th>Mês</th><th class="num" title="Saldo atual, MWh">Saldo atual</th><th class="num" title="Saldo novo, MWh">Saldo novo</th><th class="num" title="Sobra atual, MWh">Sobra atual</th><th class="num" title="Sobra novo, MWh">Sobra novo</th><th class="num" title="Sem crédito atual, MWh">Sem créd. atual</th><th class="num" title="Sem crédito novo, MWh">Sem créd. novo</th></tr></thead><tbody>${pj.pontos.map((x) => `<tr><td>${x.mes}</td><td class="num">${mwh(x.saldoAtualKwh)}</td><td class="num"><b>${mwh(x.saldoNovoKwh)}</b></td><td class="num">${mwh(x.sobraAtualKwh)}</td><td class="num">${mwh(x.sobraNovoKwh)}</td><td class="num">${mwh(x.descobertoAtualKwh)}</td><td class="num">${mwh(x.descobertoNovoKwh)}</td></tr>`).join('')}</tbody></table></div></div>`;
  barras($('#chProj'), pj.pontos.map((x) => x.mes), pj.pontos.map((x) => x.saldoAtualKwh), pj.pontos.map((x) => x.saldoNovoKwh), { div: 1000, unidade: 'MWh', semTabela: true });
  $('#escopo').onchange = (e) => { state.escopo = e.target.value; projecao(el); };
}

function concessoes(el) {
  const r = state.res;
  el.innerHTML = `<div class="card"><div class="card-h"><h2>Concessões${ajuda('Totais por concessão. UC em duas usinas conta uma vez. Saldo em MWh: atual − saídas + entradas = abertura do novo rateio.')}</h2></div><div class="table-wrap"><table class="grid"><thead><tr><th>Concessão</th><th class="num">Usinas</th><th class="num" title="Contratada, MWh/mês">Contratada</th><th class="num" title="Injetada, MWh/mês">Injetada</th><th title="Carga atual → nova">Carga</th><th class="num" title="Saldo atual, MWh">Saldo</th><th class="num" title="Saídas de saldo, MWh">− Saídas</th><th class="num" title="Entradas de saldo, MWh">+ Entradas</th><th class="num" title="Abertura do novo rateio, MWh">= Abertura</th><th class="num" title="UCs novas alocadas">Novas</th><th class="num" title="UCs novas disponíveis (não alocadas)">Disponíveis</th><th class="num" title="Liberadas sem destino">Sem destino</th><th><span class="sr-only">E-mail</span></th></tr></thead><tbody>${r.concessoes
    .map((c) => `<tr><td><b>${esc(c.distribuidora)}</b></td><td class="num">${c.usinas}</td><td class="num">${mwh(c.contratadaKwhMes)}</td><td class="num">${mwh(c.injetadaKwhMes)}</td><td>${cargaBar(c.cargaAtual, c.cargaNova, r.params.cargaMinima)}<span class="note">${pct(c.cargaAtual)} → <b>${pct(c.cargaNova)}</b></span></td><td class="num">${mwh(c.saldoAtualKwh)}</td><td class="num">${mwh(c.saidasSaldoKwh)}</td><td class="num">${mwh(c.entradasSaldoKwh)}</td><td class="num"><b>${mwh(c.saldoAberturaNovoKwh)}</b></td><td class="num">${c.novasAlocadas}</td><td class="num">${c.novasDisponiveis - c.novasAlocadas}</td><td class="num">${c.liberadasSemDestino}</td><td><button type="button" class="btn sm" data-email="${esc(c.distribuidora)}" title="Copiar o e-mail desta concessão (tabela por usina, saldo e observações) para colar no Outlook">Copiar e-mail</button></td></tr>`)
    .join('')}</tbody></table></div></div>
  <div class="card" style="margin-top:14px"><div class="card-h"><h2>Fora do rateio${ajuda('UCs da base de faturas fora do rateio: disponíveis para outros projetos ou recusadas pela regra.')}</h2><span class="count">${nf0.format(r.novasNaoAlocadas.length)}</span></div>${foraDoRateio(r)}</div>`;
  el.querySelectorAll('[data-email]').forEach((b) => (b.onclick = () => copiarHtml(emailConcessao(r.concessoes.find((c) => c.distribuidora === b.dataset.email)))));
}

/** A base de faturas pode ter milhares de UCs fora do rateio: a tela mostra as maiores. */
const MAX_FORA = 200;
/** UCs fora do rateio; com todas as empresas as novas não entram (mesmo titular), então explica em vez da lista vazia. */
function foraDoRateio(r) {
  if (state.fonte === 'base' && state.empresa === '*' && !r.novasNaoAlocadas.length) return '<p class="note" style="padding:12px 16px">Com todas as empresas, as UCs novas ficam de fora: cada uma só vai para usina do mesmo titular. Escolha uma empresa para vê-las.</p>';
  const todas = r.novasNaoAlocadas, longa = todas.length > MAX_FORA, ls = longa ? [...todas].sort((a, b) => b.compensavelKwhMes - a.compensavelKwhMes).slice(0, MAX_FORA) : todas;
  return `<div class="table-wrap" style="max-height:420px"><table class="grid"><thead><tr><th>Instalação</th><th>Apelido</th><th>Distribuidora</th><th class="num" title="Compensável, kWh/mês">Compensável</th><th class="num" title="Saldo, kWh">Saldo</th><th>Situação</th></tr></thead><tbody>${ls
    .map((l) => `<tr><td class="mono">${esc(l.instalacao)}</td><td>${esc(l.apelido)}</td><td>${esc(l.distribuidora)}</td><td class="num">${kwh(l.compensavelKwhMes)}</td><td class="num">${kwh(l.saldoKwh)}</td><td title="${esc(l.motivoTexto)}">${situacaoCurta(l.motivoTexto)}</td></tr>`)
    .join('')}</tbody></table></div>${longa ? `<p class="note" style="padding:8px 16px">As ${MAX_FORA} maiores de ${nf0.format(todas.length)}.</p>` : ''}`;
}
/** Situação da UC fora do rateio numa palavra (a frase do motor fica no título). */
function situacaoCurta(t = '') {
  if (t.startsWith('Disponível')) return '<span class="pill ok">Disponível</span>';
  const curto = [['com saldo', 'Com saldo'], ['desativada', 'Desativada'], ['Sem fatura', 'Sem fatura'], ['Sem consumo', 'Sem consumo']].find(([k]) => t.includes(k));
  return esc(curto ? curto[1] : t);
}
const linhaVal = (v) => `<tr><td class="mono">${v.codigo}${v.fonte ? ajuda(`Fundamento: ${v.fonte}`) : ''}</td><td><b>${esc(v.descricao)}</b></td><td>${sevPill(v.severidade)}</td><td class="wrap">${esc(v.detalhe)}</td></tr>`;
/** Auditoria LGPD do arquivo importado: o que foi achado e tirado na leitura (planilha.js), e onde os dados estão.
 *  Sem CNPJ não dá para dizer que a UC é de empresa: o selo só fica verde com todos os titulares conferidos. */
function cardLgpd() {
  const a = state.entrada.auditoria;
  if (!importada() || !a) return '';
  const semTitular = a.ucs - a.titularConferido;
  const campos = [['Colunas descartadas', nf0.format(a.colunas)], ['Textos apagados', nf0.format(a.ocultos)], ['Pessoa física fora', nf0.format(a.fisicas)], ['UCs com CNPJ', `${nf0.format(a.titularConferido)} de ${nf0.format(a.ucs)}`], ['Gravação', 'Nenhuma, só na memória']];
  return `<div class="card"><div class="card-h"><h2>Auditoria LGPD${ajuda('A LGPD protege dado de pessoa natural (Lei 13.709/2018, art. 5º, I); dado só de empresa fica fora dela. O auditor procura CPF, RG, e-mail, telefone e nome de pessoa em tudo o que o arquivo traz e tira antes do cálculo. UC sem CNPJ na planilha fica com o titular por conferir. Nome é por lista e um menos comum pode escapar: a palavra final é do encarregado de dados da empresa.')}</h2><span class="pill ${semTitular ? 'info' : 'ok'}">${semTitular ? `i Titular por conferir em ${nf0.format(semTitular)} ${semTitular === 1 ? 'UC' : 'UCs'}` : '✓ Nenhum dado pessoal identificado em uso'}</span><div class="right"><button class="btn sm" id="btnApagar" title="Tira a planilha da memória e volta à carteira simulada">Apagar agora</button></div></div><div class="card-b"><div class="kv-linha">${campos.map(([k, v]) => `<span><small>${k}</small><b>${v}</b></span>`).join('')}</div></div></div>`;
}
function validacao(el) {
  const r = state.res;
  const n = (sev) => r.validacoes.filter((v) => v.severidade === sev).length;
  el.innerHTML = `${cardLgpd()}<div class="kpis">
    ${kpi('Erros', nf0.format(n('erro')), n('erro') ? 'bloqueia o envio' : '', null, n('erro') ? 'critico' : '')}
    ${kpi('Alertas', nf0.format(n('alerta')), '', null, n('alerta') ? 'alerta' : '')}
    ${kpi('OK', nf0.format(n('ok')), `de ${nf0.format(r.validacoes.length)}`)}
  </div>
  <div class="card"><div class="card-h"><h2>Validação${ajuda('Critério de pronto: 0 erro; cada alerta explicado. Fundamentos extraídos das normas (Lei 14.300/2022 e REN ANEEL 1.000/2021 com a REN 1.059/2023); conferir no texto integral antes de usar em contestação. Passe o mouse no ⓘ de cada linha para ver o fundamento.')}</h2></div><div class="table-wrap"><table class="grid"><thead><tr><th>Código</th><th>Verificação</th><th>Resultado</th><th>Detalhe</th></tr></thead><tbody>${r.validacoes.filter((v) => v.severidade !== 'ok').map(linhaVal).join('')}</tbody></table></div>
  ${n('ok') ? `<details class="card-b"><summary>${nf0.format(n('ok'))} OK</summary><table class="grid"><tbody>${r.validacoes.filter((v) => v.severidade === 'ok').map(linhaVal).join('')}</tbody></table></details>` : ''}</div>`;
  if ($('#btnApagar', el)) $('#btnApagar', el).onclick = apagarImportada;
}

// ---------------------------------------------------------------- cadastros duplicados na base
// UC com rateio > 0 em mais de uma usina na foto. A ferramenta só aponta: a correção é feita na base.
const chaveDup = (inst) => String(inst).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
function duplicadosNaFoto() {
  const nomes = new Map(state.entrada.usinas.map((u) => [u.id, u.nome]));
  const por = new Map();
  for (const u of state.entrada.ucs) {
    if (!u.usinaId || !(u.pctAtual > 0)) continue;
    const k = chaveDup(u.instalacao);
    if (!k) continue;
    const g = por.get(k) || { chave: k, instalacao: u.instalacao, usinas: new Map() };
    g.usinas.set(u.usinaId, (g.usinas.get(u.usinaId) || 0) + u.pctAtual);
    por.set(k, g);
  }
  return [...por.values()].filter((g) => g.usinas.size > 1)
    .map((g) => ({ ...g, usinas: [...g.usinas].map(([id, pct]) => ({ id, nome: nomes.get(id) || id, pct })).sort((a, b) => b.pct - a.pct) }))
    .sort((a, b) => a.instalacao.localeCompare(b.instalacao));
}
/** Sino do topo: os cadastros duplicados da base ficam como notificação (não bloqueiam o rateio). */
function atualizarSino() {
  const b = document.querySelector('.oh-ico.sino');
  if (!b) return;
  const n = state.entrada ? duplicadosNaFoto().length : (state.duplicados?.abertas?.length || 0);
  b.innerHTML = ICO.sino + (n ? `<span class="sino-n">${n > 999 ? '999+' : nf0.format(n)}</span>` : '');
  b.title = n ? `Notificações: ${nf0.format(n)} UC(s) em mais de uma usina na base` : 'Notificações';
  b.setAttribute('aria-expanded', document.querySelector('.sino-pop') ? 'true' : 'false');
  b.onclick = (ev) => {
    ev.stopPropagation();
    const aberto = document.querySelector('.sino-pop');
    if (aberto) { aberto.remove(); b.setAttribute('aria-expanded', 'false'); return; }
    const d = document.createElement('div');
    d.className = 'sino-pop'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Notificações');
    d.innerHTML = n
      ? `<strong>Cadastros duplicados na base</strong><p>${nf0.format(n)} UC(s) com rateio em mais de uma usina. No novo rateio cada uma fica numa usina só; a correção do cadastro é na base.</p><a href="#/rateio/duplicados">Ver lista</a>`
      : '<p>Nenhuma notificação.</p>';
    const r = b.getBoundingClientRect();
    d.style.top = `${Math.round(r.bottom + 6)}px`;
    d.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right - 8))}px`;
    document.body.appendChild(d);
    b.setAttribute('aria-expanded', 'true');
    const fechar = (e) => {
      if (e.type === 'keydown' && e.key !== 'Escape') return;
      if (e.type === 'click' && d.contains(e.target) && e.target.tagName !== 'A') return;
      d.remove(); b.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', fechar); document.removeEventListener('keydown', fechar);
    };
    setTimeout(() => { document.addEventListener('click', fechar); document.addEventListener('keydown', fechar); });
  };
}
async function carregarDuplicados() {
  try { state.duplicados = await api(`/api/admin/rateio-gd/duplicados?empresa=${encodeURIComponent(state.empresa)}`); } catch (e) { state.duplicados = { erro: e.message }; }
  atualizarSino();
  if (location.hash.includes('/duplicados')) render();
}
function telaDuplicados(el) {
  const r = state.res;
  const lista = duplicadosNaFoto();
  // o histórico (desde quando, corrigidas) é da carteira simulada: planilha importada não tem
  const hist = importada() ? null : new Map((state.duplicados?.abertas || []).map((d) => [d.chave, d]));
  const corrigidas = state.duplicados?.corrigidas || [];
  const data = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
  const fica = (d) => {
    const l = r.linhas.find((x) => chaveDup(x.instalacao) === d.chave && x.pctNovo > 0);
    return l ? esc(r.usinas.find((u) => u.id === l.usinaId)?.nome || l.usinaId) : '<span class="note" title="Zerada por critério">nenhuma</span>';
  };
  const usinasTxt = (us) => us.map((u) => `${esc(u.nome)} <span class="note">(${nf2.format(u.pct)}%)</span>`).join('<br>');
  el.innerHTML = `
    <div class="card"><div class="card-h"><h2>Abertas${ajuda(`UCs com rateio em mais de uma usina na foto de ${compBR(r.competencia)}. A ferramenta só lê a base: aponta a duplicidade e acompanha a correção, que é feita na base. No novo rateio a UC fica numa usina só (motivo "Atendida pela usina X").`)}</h2><span class="count ${lista.length ? 'alerta' : ''}">${nf0.format(lista.length)}</span></div>
    ${lista.length ? `<div class="table-wrap" style="max-height:520px"><table class="grid"><thead><tr><th>Instalação</th><th title="Usinas na base (% atual)">Na base</th><th title="Usina onde a UC fica no novo rateio">Fica em</th>${hist ? '<th>Desde</th>' : ''}<th>Situação</th></tr></thead><tbody>${lista
      .map((d) => `<tr><td class="mono">${esc(d.instalacao)}</td><td class="wrap">${usinasTxt(d.usinas)}</td><td>${fica(d)}</td>${hist ? `<td>${data(hist.get(d.chave)?.primeiraVez)}</td>` : ''}<td><span class="pill alerta" title="Corrigir o cadastro na base">⚠ Corrigir</span></td></tr>`)
      .join('')}</tbody></table></div>` : '<div class="card-b muted">Nenhuma</div>'}</div>${!hist ? '' : `
    <div class="card" style="margin-top:14px"><div class="card-h"><h2>Corrigidas${ajuda('Sumiram da foto da base nos últimos 90 dias.')}</h2><span class="count">${nf0.format(corrigidas.length)}</span></div>
    ${corrigidas.length ? `<div class="table-wrap" style="max-height:420px"><table class="grid"><thead><tr><th>Instalação</th><th>Estava em</th><th>Aberta</th><th>Corrigida</th></tr></thead><tbody>${corrigidas
      .map((d) => `<tr><td class="mono">${esc(d.instalacao)}</td><td class="wrap">${usinasTxt(d.usinas)}</td><td>${data(d.primeiraVez)}</td><td><span class="pill ok">✓ ${data(d.corrigidaEm)}</span></td></tr>`)
      .join('')}</tbody></table></div>` : `<div class="card-b muted">${state.duplicados?.erro ? `Histórico indisponível: ${esc(state.duplicados.erro)}` : `Nenhuma${ajuda(state.aferi ? 'Cada rateio gerado confere a foto e marca aqui o que foi corrigido.' : 'O histórico de correções aparece com os dados da base (admin da Aferi).')}`}</div>`}</div>`}`;
}

function dados(el) {
  const p = state.entrada.params;
  const campo = (k, lbl, step, dica, fator = 1) => `<label><span>${lbl}${ajuda(dica)}</span><input type="number" step="${step}" data-p="${k}" data-f="${fator}" value="${+((p[k] ?? 0) * fator).toFixed(4)}"></label>`;
  const MODELO = 'Abas do modelo. Usinas: id, nome, distribuidora, contratada (kWh/mês), gerada média, injetada média (vazio = sem fatura → proxy), período da média, potência kW, modalidade, CNPJ raiz. UCs: instalação, apelido, usina (id; vazio = UC nova da base de faturas), rateio atual (%), saldo, consumo compensável (kWh/mês), distribuidora, ativa, tem fatura, tarifa, fixa zero, CNPJ raiz. Uma linha por UC e usina: UC em duas usinas aparece duas vezes. Opcionais (o motor usa quando vêm): injetada prevista MM/AAAA nos 12 meses seguintes à competência (sazonalidade), fatura meses / fatura período e consumo MM/AAAA nos 6 meses até a competência (sazonalidade e cenário Estável).';
  el.innerHTML = `<div class="stack">
  ${state.aferi ? cardAferi() : ''}
  <div class="card"><div class="card-h"><h2>Método</h2></div><div class="card-b metodo-box">
    <button class="metodo ${p.metodo === 'personalizado' ? 'sel' : ''}" data-m="personalizado" aria-pressed="${p.metodo === 'personalizado'}" title="Otimização por UC: escolhe o % de cada UC (em passos de 0,01%) que minimiza o consumo pago à distribuidora em R$ no horizonte, mês a mês, com o consumo sazonal da UC, a tarifa, o saldo dela e a injeção prevista da usina. Ótimo exato na grade de 0,01%."><b>Personalizado</b><span>ótimo por UC</span></button>
    <button class="metodo ${p.metodo === 'otimizado' ? 'sel' : ''}" data-m="otimizado" aria-pressed="${p.metodo === 'otimizado'}" title="Cobre a demanda M de cada UC. Se a usina injeta mais que a demanda, o excedente vai só para quem ainda tem consumo sem crédito (até H), em vez de virar saldo parado em UC já coberta."><b>Otimizado</b><span>water-filling</span></button>
    <button class="metodo ${p.metodo === 'classico' ? 'sel' : ''}" data-m="classico" aria-pressed="${p.metodo === 'classico'}" title="N = M ÷ ΣM, com L = 30% do saldo quando a carga passa da oferta e M = H − L (ou 10% de H se L > H). Igual à aba Análise do Rateio."><b>Fórmula clássica</b><span>a da planilha</span></button>
  </div></div>
  <div class="card"><div class="card-h"><h2>Parâmetros</h2><button class="btn primary sm right" id="btnRecalc">Recalcular</button></div><div class="card-b form">
    ${campo('cargaMinima', 'Carga mínima %', 1, 'Carga mínima (% do contrato). Contrato bilateral: 90%', 100)}
    ${campo('cargaAlvoMax', 'Teto da carga %', 1, 'Teto ao completar carga: UCs do pool entram até este teto', 100)}
    ${campo('performanceMinima', 'Performance mín. %', 1, 'Performance mínima: abaixo disso a carga fica no mínimo', 100)}
    ${campo('saldoMesesMax', 'Zerar saldo > meses', 1, 'Zerar UC com saldo acima de N meses: a UC consome o próprio saldo')}
    ${campo('usoSaldoMensal', 'Uso do saldo L %', 1, 'Uso mensal do saldo, L: 30% do saldo por mês', 100)}
    ${campo('pisoDemanda', 'Piso M % de H', 1, 'Piso da demanda, M: 10% de H quando L > H', 100)}
    ${campo('pctMinimo', 'Rateio mín. p.p.', 0.01, 'Rateio mínimo: quem fica nunca tem 0,00%')}
    ${campo('horizonteMeses', 'Horizonte meses', 1, 'Horizonte da projeção: cenário atual × novo')}
    ${campo('validadeCreditoMeses', 'Validade crédito meses', 1, 'Validade do crédito. Lei 14.300/2022: 60 meses')}
    ${campo('mesesAteVigencia', 'Meses até valer', 1, 'Meses até o novo rateio valer. REN 1.000: ciclo seguinte ao pedido')}
    ${campo('reincluirSaldoMeses', 'Reincluir 0% até meses', 1, 'Reincluir UC 0% com saldo até N meses de energia consumida; 0 = desligado')}
  </div></div>
  <div class="card"><div class="card-h"><h2>Importar${ajuda('Export Unidade Rateio GD da base, como sai de lá, a planilha das usinas, que o app monta para você preencher, e, para as UCs novas, a base de faturas do mês. Também lê o modelo Excel e o JSON exportado. O auditor LGPD tira dado pessoal antes do cálculo. Fica só na memória: nada é gravado nem enviado, e some ao fechar.')}</h2></div><div class="card-b stack">
    <div class="drop" id="drop"><b>Arraste os arquivos</b> ou <a href="#" id="pick">escolha</a> <span class="note">· Excel, CSV ou JSON</span></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn" id="btnModelo" title="${esc(MODELO)}">⇩ Modelo Excel</button><button class="btn" id="btnDemo" title="Recarregar dados fictícios">↻ Fictícios</button><label class="note" style="display:flex;align-items:center;gap:6px">semente <input type="number" id="seed" value="${state.seed}" style="width:70px" class="btn sm"></label></div>
  </div></div></div>`;
  $$('.metodo', el).forEach((b) => (b.onclick = () => { state.entrada.params.metodo = b.dataset.m; recalcular(nomeMetodo(b.dataset.m)); }));
  $('#btnRecalc').onclick = () => {
    $$('[data-p]', el).forEach((i) => (state.entrada.params[i.dataset.p] = +i.value / +i.dataset.f));
    const pr = state.entrada.params;
    pr.horizonteMeses = Math.max(1, Math.min(24, Math.round(pr.horizonteMeses)));
    pr.mesesAteVigencia = Math.max(0, Math.min(pr.horizonteMeses, Math.round(pr.mesesAteVigencia || 0)));
    pr.reincluirSaldoMeses = Math.max(0, Math.min(pr.saldoMesesMax ?? 12, pr.reincluirSaldoMeses || 0));
    recalcular('Parâmetros aplicados');
  };
  $('#btnDemo').onclick = () => { state.seed = +$('#seed').value || 7; carregarDemo(); recalcular('Dados fictícios recarregados'); };
  $('#btnModelo').onclick = baixarModelo;
  if (state.aferi) ligarCardAferi(el);
  $('#pick').onclick = (e) => { e.preventDefault(); $('#fileInput').click(); };
}

// ---------------------------------------------------------------- importação
/** O que já foi escolhido, à espera do resto: { files, falta: 'Usinas' | 'UCs' | 'Faturas' | 'UCs e usinas', colunas }. Só enquanto o aviso está aberto: fechou, esquece. */
let espera = null;
/** Colunas que a pessoa escolheu, { Usinas | UCs | Faturas: { campo: título } }. `lembradas` = as últimas, só na memória: se faltarem de
 *  novo, já vêm marcadas. */
let lembradas = {};
const juntarColunas = (a, b) => Object.fromEntries(['Usinas', 'UCs', 'Faturas'].map((tipo) => [tipo, { ...a?.[tipo], ...b?.[tipo] }]));
/** Bytes ou texto do arquivo escolhido. */
const conteudo = (f, tipo) => f[tipo]().catch(() => { throw new Error('não consegui ler o arquivo: ele mudou ou saiu do lugar, escolha de novo'); });
async function lerArquivos(files, competencia, colunas) {
  if (files.some((f) => /\.json$/i.test(f.name))) {
    if (files.length > 1) throw new Error('o JSON já traz as usinas e as UCs: importe só ele');
    return lerJson(await conteudo(files[0], 'text'));
  }
  await precisaXLSX();
  const abertos = [];
  for (const f of files) {
    try { abertos.push({ nome: f.name, abas: abrirExcel(XLSX, await conteudo(f, 'arrayBuffer')) }); } catch (e) {
      throw files.length > 1 ? new Error(`${e.message} (${nomeSeguro(f.name)})`) : e;
    }
  }
  return lerPlanilha(abertos, competencia, colunas);
}
const nomesDe = (files) => (files.length > 2 ? `${nomeSeguro(files[0].name)} e mais ${files.length - 1}` : files.map((f) => nomeSeguro(f.name)).join(' + '));
async function importar(novos, colunas = {}) {
  if (!novos.length) return;
  const antes = { entrada: state.entrada, fonte: state.fonte, arquivo: state.arquivo, analise: state.analise };
  let files = novos;
  const juntar = () => { files = [...espera.files, ...novos]; colunas = juntarColunas(espera.colunas, colunas); };
  try {
    const { competencia, params } = state.entrada;
    if (espera?.falta === 'UCs e usinas') juntar(); // a base de faturas não pode ficar para trás: sem ela também dá para calcular
    const lida = await lerArquivos(files, competencia, colunas).catch((err) => {
      if (!err.falta || !espera || err.falta === espera.falta || files !== novos) throw err;
      juntar(); // veio a metade que faltava
      return lerArquivos(files, competencia, colunas);
    });
    const arquivo = nomesDe(files), entrada = { competencia, ...lida, params: { ...params, ...(lida.params || {}) } };
    const avisos = (entrada.conferencia || []).filter((c) => c.severidade === 'erro' || c.severidade === 'alerta').length;
    state.entrada = entrada;
    Object.assign(state, { fonte: 'arquivo', arquivo });
    state.analise = { ...state.analise, usina: '', page: 0 };
    recalcular(`${arquivo}: ${plural(entrada.usinas.length, 'usina')}, ${plural(entrada.ucs.length, 'linha')} de UC${avisos ? ` · ${plural(avisos, 'aviso')} da planilha em Atenção` : ''}`);
    fecharRecusa();
    location.hash = '#/rateio/visao';
  } catch (err) {
    if (state.entrada !== antes.entrada) { Object.assign(state, antes); recalcular(); }
    if (err.falta) espera = { files: err.completos ? files.filter((_, i) => err.completos.includes(i)) : files, falta: err.falta, colunas };
    abrirRecusa(nomesDe(files), err, (escolha) => {
      lembradas = juntarColunas(lembradas, escolha);
      importar(files, juntarColunas(colunas, escolha));
    });
  } finally {
    /^/.test(''); // o navegador guarda o último texto em que uma busca achou algo (RegExp.$_): não pode ser o de uma célula
  }
}
const escolherArquivo = () => $('#fileInput').click();
function fecharRecusa() {
  espera = null;
  $('#recusaModal')?.remove(); // sai da página com tudo o que o arquivo trouxe
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharRecusa(); });
const tabelaModal = (rotulo, titulos, linhas) => `<div class="table-wrap" tabindex="0" role="region" aria-label="${rotulo}"><table class="grid"><thead><tr>${titulos}</tr></thead><tbody>${linhas.join('')}</tbody></table></div>`;
/** Só vieram as UCs: quais usinas faltam e a planilha para preencher os dados delas. */
const semUsinas = ({ usinas, semNome }) => ({
  titulo: 'Faltam os dados das usinas',
  corpo: `<p>As UCs foram lidas. Baixe a planilha das usinas, preencha a energia contratada, a gerada média e, se tiver, a tarifa, e inclua aqui.</p>
    ${tabelaModal('Usinas do arquivo', '<th>Usina</th><th>Distribuidora</th><th class="num">UCs</th>', usinas.map((u) => `<tr><td><b>${esc(u.nome)}</b></td><td>${esc(u.distribuidora) || '—'}</td><td class="num">${nf0.format(u.ucs)}</td></tr>`))}
    <p class="note">${semNome ? `${semNome === 1 ? '1 usina fica' : `${semNome} usinas ficam`} de fora: o nome parece de pessoa (LGPD). ` : ''}Guarde a planilha: na próxima vez, importe os dois arquivos juntos.</p>`,
  acoes: [['⇩ Planilha das usinas', () => baixarPlanilhaUsinas(usinas)], ['Incluir a preenchida', escolherArquivo]],
});
const semUcs = ({ falta }) => (falta === 'UCs' ? {
  titulo: 'Faltam as UCs',
  corpo: '<p>As usinas foram lidas. Inclua agora o arquivo das UCs, com instalação, usina, rateio, saldo e consumo compensável.</p>',
  acoes: [['Incluir as UCs', escolherArquivo], ['⇩ Modelo Excel', baixarModelo]],
} : {
  titulo: 'Faltam as UCs e as usinas',
  corpo: '<p>A base de faturas foi lida. Inclua agora o export das UCs e os dados das usinas.</p>',
  acoes: [['Incluir os arquivos', escolherArquivo], ['⇩ Modelo Excel', baixarModelo]],
});
/** Falta coluna, mas o arquivo tem outras que podem ser ela: a pessoa diz qual é cada uma. */
const semColunas = ({ faltas }, escolher) => {
  const opcao = (f, o) => `<option value="${esc(o.titulo)}"${lembradas[f.tipo]?.[f.campo] === o.titulo ? ' selected' : ''}>${esc(o.rotulo)}${o.exemplo ? ` (ex.: ${esc(o.exemplo)})` : ''}</option>`;
  const campo = (f) => `<label><span><b>${esc(f.coluna)}</b> · ${esc(f.aba)}${ajuda(`Títulos lidos sem perguntar: ${f.aceitos.join(', ')}`)}</span>
    <select data-tipo="${f.tipo}" data-campo="${f.campo}"><option value="">Escolha…</option>${f.opcoes.map((o) => opcao(f, o)).join('')}</select></label>`;
  const importarAssim = () => {
    const escolha = juntarColunas();
    for (const s of $$('#recusaModal select')) escolha[s.dataset.tipo][s.dataset.campo] = s.value;
    escolher(escolha);
  };
  return {
    titulo: 'Arquivo não importado',
    corpo: `<p>${faltas.length === 1 ? 'Falta 1 coluna que o cálculo precisa. Diga qual é no arquivo.' : `Faltam ${faltas.length} colunas que o cálculo precisa. Diga quais são no arquivo.`} Os dados da tela continuam os mesmos.</p>
    <div class="form colunas">${faltas.map(campo).join('')}</div>`,
    acoes: [['Importar com estas colunas', importarAssim], ['Escolher outro arquivo', escolherArquivo]],
  };
};
/** Só importa com todas escolhidas; na mesma tabela, uma coluna não serve para duas. */
function conferirColunas(d) {
  const campos = $$('.colunas select', d);
  const conferir = () => {
    for (const s of campos) for (const o of s.options) o.disabled = o.value !== '' && campos.some((x) => x !== s && x.dataset.tipo === s.dataset.tipo && x.value === o.value);
    $('.recusa-acoes button', d).disabled = campos.some((s) => !s.value || s.selectedOptions[0].disabled);
  };
  for (const s of campos) s.onchange = conferir;
  if (campos.length) conferir();
}
/** Arquivo que não serve: o que faltou e como resolver. */
const recusado = ({ message, faltas = [], semUso = [] }) => ({
  titulo: 'Arquivo não importado',
  corpo: `<p>${faltas.length ? `${faltas.length === 1 ? 'Falta 1 coluna' : `Faltam ${faltas.length} colunas`} que o cálculo precisa.` : `${esc(message[0].toUpperCase() + message.slice(1))}.`} Os dados da tela continuam os mesmos.</p>
    ${faltas.length ? tabelaModal('Colunas que faltam', '<th>Aba</th><th>Coluna que falta</th><th>Títulos aceitos</th>', faltas.map((f) => `<tr><td>${esc(f.aba)}</td><td><b>${esc(f.coluna)}</b></td><td class="wrap">${esc(f.aceitos.join(' · '))}</td></tr>`)) : ''}
    ${semUso.length ? `<p class="note">Colunas do arquivo não reconhecidas: ${esc(semUso.map((x) => `${x.coluna} (${x.aba})`).join(' · '))}</p>` : ''}`,
  acoes: [['Escolher outro arquivo', escolherArquivo], ['⇩ Modelo Excel', baixarModelo]],
});
/** Aviso da importação que não foi até o fim. Fica na tela até fechar; os dados de antes continuam. */
function abrirRecusa(nome, err, escolher) {
  const daFalta = err.usinas?.length ? semUsinas : err.falta?.startsWith('UCs') ? semUcs : recusado;
  const { titulo, corpo, acoes } = (!err.faltas ? daFalta : err.faltas.every((f) => f.opcoes.length) ? semColunas : recusado)(err, escolher);
  $('#recusaModal')?.remove();
  const d = document.createElement('div');
  d.id = 'recusaModal'; d.className = 'modal-fundo open';
  d.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="recusaTitulo">
    <div class="modal-h"><h2 id="recusaTitulo">${titulo}</h2><span class="hint">${esc(nome)}</span><button class="btn sm" id="recusaFechar" aria-label="Fechar">✕</button></div>
    <div class="modal-b uma">${corpo}<div class="recusa-acoes">${acoes.map(([txt], i) => `<button class="btn${i ? '' : ' primary'}">${txt}</button>`).join('')}</div></div></div>`;
  $$('.recusa-acoes button', d).forEach((b, i) => { b.onclick = acoes[i][1]; });
  conferirColunas(d);
  $('#recusaFechar', d).onclick = fecharRecusa;
  d.onclick = (e) => { if (e.target === d) fecharRecusa(); };
  document.body.append(d);
  $('#recusaFechar', d).focus();
}
$('#fileInput').onchange = (e) => { importar([...e.target.files]); e.target.value = ''; };
// soltar arquivo em qualquer lugar da janela importa; sem isto, o navegador abriria o arquivo ou baixaria uma cópia dele
const trazArquivo = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragover', (e) => { if (trazArquivo(e)) { e.preventDefault(); document.body.classList.add('soltando'); } });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('soltando'); });
addEventListener('drop', (e) => {
  document.body.classList.remove('soltando');
  if (trazArquivo(e)) { e.preventDefault(); importar([...e.dataTransfer.files]); }
});

// ---------------------------------------------------------------- exportação
/** Formato do número pelo título da coluna e largura pelo conteúdo: a planilha já abre legível. */
function formatoColuna(t) {
  if (/R\$\/kWh/.test(t)) return '0.0000';
  if (/R\$|kWh/.test(t)) return '#,##0';
  if (/^(Performance|Carga|Acumulado)/.test(t)) return '0.0%';
  if (/(%|p\.p\.)\)?$/.test(t)) return '0.00';
  if (/^Meses/.test(t)) return '0.0';
  return null;
}
function formatarFolha(ws) {
  if (!ws['!ref']) return ws;
  const R = XLSX.utils.decode_range(ws['!ref']);
  const larg = [];
  for (let c = R.s.c; c <= R.e.c; c++) {
    const titulo = String(ws[XLSX.utils.encode_cell({ r: R.s.r, c })]?.v ?? '');
    const z = formatoColuna(titulo);
    let w = titulo.length;
    for (let r = R.s.r + 1; r <= R.e.r; r++) {
      const cel = ws[XLSX.utils.encode_cell({ r, c })];
      if (!cel) continue;
      if (cel.t === 'n' && z) cel.z = z;
      w = Math.max(w, cel.t === 'n' ? 10 : String(cel.v).length);
    }
    larg.push({ wch: Math.min(60, w + 2) });
  }
  ws['!cols'] ??= larg;
  return ws;
}
const folha = (rows) => formatarFolha(XLSX.utils.json_to_sheet(rows));
/** Baixa o Excel com a linha de títulos congelada em todas as abas (a biblioteca não grava o painel:
 *  entra no XML de cada aba depois de gerado; o conteúdo não muda). */
/** Nome do arquivo exportado com empresa e competência, para ALFA e BETA não saírem com o mesmo nome. */
function nomeArquivo(prefixo, ext) {
  const e = state.fonte === 'base' ? state.banco?.empresa || state.empresa : state.entrada.usinas[0]?.cliente || '';
  const emp = e === '*' ? 'todas' : String(e || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'gd';
  return `${prefixo}_${emp}_${state.res.competencia}.${ext}`;
}
function baixarXlsx(wb, nome) {
  let bytes = XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true });
  try {
    const zip = XLSX.CFB.read(new Uint8Array(bytes), { type: 'array' });
    const de = new TextDecoder(), para = new TextEncoder();
    zip.FileIndex.forEach((f, i) => {
      if (!f.content || !/xl\/worksheets\/sheet\d+\.xml$/.test(zip.FullPaths[i])) return;
      const xml = de.decode(f.content);
      const novo = xml.replace('<sheetView workbookViewId="0"/>', '<sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView>');
      if (novo !== xml) { f.content = para.encode(novo); f.size = f.content.length; }
    });
    bytes = XLSX.CFB.write(zip, { fileType: 'zip', type: 'array', compression: true });
  } catch { /* sem o painel congelado, o arquivo segue válido */ }
  baixarArquivo(bytes, nome, TIPO_XLSX);
}
const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function baixarArquivo(bytes, nome, tipo) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: tipo }));
  a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function folhaAnalise(ls) {
  const rows = ls.map((l) => ({
    Usina: nomeUsina(l.usinaId), Instalação: l.instalacao, Apelido: l.apelido, 'Saldo (G) kWh': Math.round(l.saldoKwh), 'Compensável (H) kWh/mês': Math.round(l.compensavelKwhMes),
    'Meses de saldo': +l.mesesSaldo.toFixed(1), 'L kWh': Math.round(l.usoSaldoKwh), 'M kWh': Math.round(l.demandaKwh), 'Rateio atual %': l.pctAtual, 'Novo rateio (N) %': l.pctNovo,
    'Δ p.p.': +(l.pctNovo - l.pctAtual).toFixed(2), 'Crédito novo kWh/mês': Math.round(l.creditoNovoKwh), Ação: l.acao, Motivo: l.motivoTexto,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: 13 } }) };
  ws['!cols'] = [28, 18, 16, 12, 14, 10, 10, 10, 11, 12, 9, 12, 9, 60].map((w) => ({ wch: w }));
  return formatarFolha(ws);
}
function nomeAba(nome, usados) {
  const base = String(nome || 'Usina').replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Usina';
  let n = base, k = 2;
  while (usados.has(n.toLowerCase())) { const suf = ` (${k++})`; n = base.slice(0, 31 - suf.length) + suf; }
  usados.add(n.toLowerCase());
  return n;
}
/** Biblioteca de Excel (~860 KB) carregada só quando alguém importa ou exporta. */
let xlsxCarregando = null;
function precisaXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  xlsxCarregando ??= new Promise((ok, falha) => {
    const s = document.createElement('script');
    s.src = '/rateio-gd/vendor/xlsx.full.min.js';
    s.onload = () => ok(window.XLSX);
    s.onerror = () => { xlsxCarregando = null; falha(new Error('não carregou a biblioteca de Excel; confira a conexão')); };
    document.head.append(s);
  });
  return xlsxCarregando;
}
// ---------------------------------------------------------------- dossiê em PDF (prontuário do rateio)
let pdfCarregando = null;
const carregarScript = (src) => new Promise((ok, falha) => {
  const s = document.createElement('script');
  s.src = src;
  s.onload = ok;
  s.onerror = () => falha(new Error('não carregou a biblioteca de PDF; confira a conexão'));
  document.head.append(s);
});
const base64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
function precisaPDF() {
  pdfCarregando ??= (async () => {
    if (!window.jspdf) await carregarScript('/rateio-gd/vendor/jspdf.umd.min.js');
    if (!window.autoTable) await carregarScript('/rateio-gd/vendor/jspdf.plugin.autotable.min.js');
    const [r, b, mod] = await Promise.all([
      fetch('/rateio-gd/vendor/fontes/Geist-Regular.ttf').then((x) => x.arrayBuffer()),
      fetch('/rateio-gd/vendor/fontes/Geist-SemiBold.ttf').then((x) => x.arrayBuffer()),
      import('./dossie.js'),
    ]);
    return { jsPDF: window.jspdf.jsPDF, autoTable: window.autoTable, fontes: { regular: base64(r), negrito: base64(b) }, mod };
  })().catch((e) => { pdfCarregando = null; throw e; });
  return pdfCarregando;
}
async function exportarDossie() {
  const bt = $('#btnExportar');
  const antes = bt?.textContent;
  if (bt) { bt.disabled = true; bt.textContent = 'Gerando PDF…'; }
  try {
    const { jsPDF, autoTable, fontes, mod } = await precisaPDF();
    await new Promise((ok) => setTimeout(ok, 30)); // deixa a tela mostrar o "Gerando"
    const empresa = state.fonte === 'base' ? state.banco?.empresa || state.empresa : state.entrada.usinas[0]?.cliente || '';
    const origem = state.fonte === 'demo' ? 'Dados fictícios (demonstração)' : state.fonte === 'base' ? `base · foto ${compBR(state.banco.competenciaDados)}` : `Importado: ${state.arquivo}`;
    const doc = mod.montarDossie({ jsPDF, autoTable, fontes }, { res: state.res, alt: (state.res.params.metodo === 'classico' ? state.alt?.res : state.alts?.classico?.res) || null, empresa, origem, importada: importada(), previsao: state.fonte === 'base' ? state.banco?.previsao || [] : [], emissao: new Date(), avisos: state.fonte === 'base' ? state.banco?.avisos || [] : [] });
    doc.save(mod.nomeArquivoDossie(empresa, state.res.competencia));
    toast(`Dossiê em PDF pronto · ${doc.getNumberOfPages()} folhas`);
  } catch (e) {
    toast(`Não foi possível gerar o PDF: ${e.message}`, 8000);
  } finally {
    if (bt) { bt.disabled = false; bt.textContent = antes; }
  }
}
/** Planilhas no modelo da equipe, com fórmulas: a de uma usina, ou todas num .zip. */
async function exportarPorUsina(id) {
  const { pacoteDePlanilhas, planilhaDaUsina } = await import('./planilha-usina.js');
  const pedido = { res: state.res, entrada: state.entrada, comprimir: XLSX.CFB.utils._deflateRaw, aviso: importada() ? '' : 'dados fictícios' };
  if (id !== undefined) { const { nome, bytes } = planilhaDaUsina({ ...pedido, id }); return baixarArquivo(bytes, nome, TIPO_XLSX); }
  baixarArquivo(pacoteDePlanilhas(pedido), nomeArquivo('planilhas_por_usina', 'zip'), 'application/zip');
  toast(`${plural(state.res.usinas.length, 'planilha pronta', 'planilhas prontas')}, em pastas por concessão`);
}
async function exportar(tipo, id) {
  if (tipo === 'dossie') return exportarDossie();
  try { if (tipo !== 'json') await precisaXLSX(); await (tipo === 'usinas' || tipo === 'usina' ? exportarPorUsina(id) : exportarSemErro(tipo)); } catch (e) { toast(`Não foi possível exportar: ${e.message}`, 8000); }
}
function exportarSemErro(tipo) {
  const r = state.res;
  if (tipo === 'json') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...r, entrada: state.entrada }, null, 2)], { type: 'application/json' }));
    a.download = nomeArquivo('rateio', 'json'); a.click();
    return;
  }
  const wb = XLSX.utils.book_new();
  if (tipo === 'distribuidora') {
    const usados = new Set();
    for (const u of r.usinas) {
      const rows = r.linhas.filter((l) => l.usinaId === u.id && l.pctNovo > 0).sort((a, b) => b.pctNovo - a.pctNovo).map((l) => ({ Instalação: l.instalacao, 'Percentual (%)': l.pctNovo }));
      rows.push({ Instalação: 'TOTAL', 'Percentual (%)': +rows.reduce((s, x) => s + x['Percentual (%)'], 0).toFixed(2) });
      XLSX.utils.book_append_sheet(wb, folha(rows), nomeAba(u.nome, usados));
    }
    baixarXlsx(wb, nomeArquivo('lista_rateio_distribuidora', 'xlsx'));
    return;
  }
  const resumo = r.usinas.map((u) => {
    const c = r.concessoes.find((x) => x.distribuidora === u.distribuidora);
    return {
      Usina: u.nome, Distribuidora: u.distribuidora, 'Contratada kWh/mês': u.contratadaKwhMes, 'Gerada média kWh/mês': u.geradaMediaKwh, 'Injetada kWh/mês': u.injetadaMediaKwh,
      'Período da média': u.periodoMedia, Performance: +u.performance.toFixed(4), 'Compensável atual kWh/mês': Math.round(u.compensavelAtualKwh), 'Compensável novo kWh/mês': Math.round(u.compensavelNovoKwh),
      'Carga atual': +u.cargaAtual.toFixed(4), 'Carga nova': +u.cargaNova.toFixed(4), 'Carga concessão atual': +c.cargaAtual.toFixed(4), 'Carga concessão nova': +c.cargaNova.toFixed(4),
      'Saldo atual kWh': Math.round(u.saldoAtualKwh), 'Saldo novo kWh': Math.round(u.saldoNovoKwh), 'UCs atual': u.ucsAtual, 'UCs novo': u.ucsNovo, Incluir: u.incluidas, Zerar: u.zeradas,
      'Transferidas (entrada)': u.realocadasEntrada, Liberadas: u.liberadas, Leitura: u.alertas.join(' | '),
    };
  });
  XLSX.utils.book_append_sheet(wb, folha(resumo), 'Resumo do rateio');
  XLSX.utils.book_append_sheet(wb, folhaAnalise(r.linhas), 'Análise do Rateio');
  const notas = r.linhas.filter((l) => l.acao === 'Zerar' || (l.compensavelKwhMes === 0 && l.saldoKwh > 0)).map((l) => ({ Usina: nomeUsina(l.usinaId), Instalação: l.instalacao, Apelido: l.apelido, 'Saldo kWh': Math.round(l.saldoKwh), 'Compensável kWh/mês': Math.round(l.compensavelKwhMes), 'Rateio atual %': l.pctAtual, Motivo: l.motivoTexto }));
  XLSX.utils.book_append_sheet(wb, folha(notas), 'Notas');
  const proj = r.projecoes.flatMap((p) => p.pontos.map((x) => ({ Escopo: r.usinas.find((u) => u.id === p.escopo)?.nome || p.escopo, Mês: x.mes, 'Saldo atual kWh': Math.round(x.saldoAtualKwh), 'Saldo novo kWh': Math.round(x.saldoNovoKwh), 'Sobra atual kWh': Math.round(x.sobraAtualKwh), 'Sobra novo kWh': Math.round(x.sobraNovoKwh), 'Sem crédito atual kWh': Math.round(x.descobertoAtualKwh), 'Sem crédito novo kWh': Math.round(x.descobertoNovoKwh) })));
  XLSX.utils.book_append_sheet(wb, folha(proj), 'Saldo projetado');
  const agr = curvaAgressoras(r, state.alt?.res || null).itens.map((it, i) => ({ '#': i + 1, Usina: it.nome, Distribuidora: it.distribuidora, Classe: it.classe, Performance: +it.performance.toFixed(4), 'Carga atual': +it.cargaAtual.toFixed(4), 'Carga nova': +it.cargaNova.toFixed(4), 'Crédito parado atual kWh/mês': Math.round(it.sobraAtualKwh), 'Crédito parado novo kWh/mês': Math.round(it.sobraNovoKwh), 'Sem crédito atual kWh/mês': Math.round(it.descobertoAtualKwh), 'Sem crédito novo kWh/mês': Math.round(it.descobertoNovoKwh), 'Tarifa R$/kWh': +it.tarifa.toFixed(4), 'Perda evitável atual R$/mês': Math.round(it.perdaAtualRs), 'Perda evitável nova R$/mês': Math.round(it.perdaNovoRs), 'Redução da perda evitável R$/mês': Math.round(it.recuperavelRs), 'Falta de geração kWh/mês': Math.round(it.faltaGeracaoAtualKwh), 'Saldo ocioso kWh': Math.round(it.saldoOciosoKwh), Acumulado: +it.acumulado.toFixed(4), Ações: it.acoes.map((x) => x.texto).join(' | ') }));
  XLSX.utils.book_append_sheet(wb, folha(agr), 'Usinas agressoras');
  XLSX.utils.book_append_sheet(wb, folha(r.validacoes.map((v) => ({ Código: v.codigo, Verificação: v.descricao, Resultado: v.severidade, Detalhe: v.detalhe, Fundamento: v.fonte }))), 'Validação');
  baixarXlsx(wb, nomeArquivo('rateio', 'xlsx'));
}
/** Planilha das usinas que o export da base cita: nome e distribuidora prontos, o resto para preencher. */
function baixarPlanilhaUsinas(usinas) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, folha(usinas.map((u) => ({ Usina: u.nome, Distribuidora: u.distribuidora, 'Contratada kWh/mês': '', 'Gerada média kWh/mês': '', 'Injetada média kWh/mês': '', 'Período da média': '', 'Tarifa R$/kWh': '' }))), 'Usinas');
  baixarXlsx(wb, 'usinas_rateio_gd.xlsx');
}
async function baixarModelo() {
  try { await precisaXLSX(); } catch (err) { toast(`Não foi possível gerar o modelo: ${err.message}`, 8000); return; }
  const e = state.entrada;
  const comp = e.competencia;
  const nHist = Math.max(0, ...e.ucs.map((u) => u.historicoCompensavelKwh?.length || 0));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(e.usinas.map((u) => ({
    id: u.id, nome: u.nome, distribuidora: u.distribuidora, cliente: u.cliente, contratada: u.contratadaKwhMes, 'gerada media': u.geradaMediaKwh, 'injetada media': u.injetadaMediaKwh || '',
    'periodo da media': u.periodoMedia, 'potencia kw': u.potenciaKw, modalidade: u.modalidade, 'cnpj raiz': u.titularCnpjRaiz,
    'fatura meses': u.faturaUsina?.meses ?? '', 'fatura periodo': u.faturaUsina?.periodo ?? '',
    ...Object.fromEntries(Array.from({ length: 12 }, (_, k) => [`injetada prevista ${mesBR(comp, 1 + k)}`, u.injetadaPrevistaKwh?.[k] ?? ''])),
  }))), 'Usinas');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(e.ucs.map((u) => {
    const h = u.historicoCompensavelKwh || [];
    return {
      instalacao: u.instalacao, apelido: u.apelido, usina: u.usinaId ?? '', 'rateio atual': u.pctAtual, saldo: u.saldoKwh, 'consumo compensavel': u.compensavelKwhMes, distribuidora: u.distribuidora,
      ativa: u.ativa ? 'sim' : 'nao', 'tem fatura': u.temFatura ? 'sim' : 'nao', subgrupo: u.subgrupo, tarifa: u.tarifaRsKwh, 'fixa zero': u.fixaZero ? 'sim' : '', 'cnpj raiz': u.titularCnpjRaiz,
      // histórico alinhado pelo fim: o último valor é a competência
      ...Object.fromEntries(Array.from({ length: nHist }, (_, i) => [`consumo ${mesBR(comp, i - nHist + 1)}`, h[i - (nHist - h.length)] ?? ''])),
    };
  })), 'UCs');
  baixarXlsx(wb, 'modelo_importacao_rateio_gd.xlsx');
}

// ---------------------------------------------------------------- utilidades
/** Campo de busca sem rastro, para quando a janela é comum (a InPrivate do executável já não grava nada). O Edge guarda no
 *  perfil, mesmo com autocomplete="off", o texto do campo que sai da tela, do que está solto na página quando outro é
 *  redesenhado e do que é enviado com Enter. Por isso cada busca tem o próprio formulário, que nunca é enviado, e sem o cursor
 *  o campo fica vazio: o texto aparece no lugar da dica. Medido: sem isto fica sempre; com isto, quase nunca (não é garantia). */
function semRastro(campo) {
  const dica = campo.placeholder;
  let texto = '';
  const guardar = () => { texto = campo.value; campo.value = ''; campo.placeholder = texto || dica; campo.classList.toggle('com-texto', texto !== ''); };
  // na captura: antes de quem lê o campo ao receber o cursor
  campo.addEventListener('focus', () => { campo.value = texto; campo.placeholder = dica; campo.classList.remove('com-texto'); }, true);
  campo.addEventListener('blur', guardar, true);
  campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  campo.form.addEventListener('submit', (e) => e.preventDefault());
  guardar();
}
let toastT;
function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
function carregarDemo() {
  state.entrada = JSON.parse(gerarDemo(state.seed));
  state.fonte = 'demo';
}

// ---------------------------------------------------------------- Aferi: dados da base no Supabase
async function api(url, init) {
  const r = await fetch(url, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...init });
  if (r.status === 401) { location.href = '/admin/login?next=/admin/rateio-gd'; throw new Error('sessão expirada'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(j.erro || j.error || `HTTP ${r.status}`);
  return j;
}
function competenciaAnterior() {
  const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
/** Carrega a entrada montada no servidor; false = sem dados guardados (fica no que estava). */
/** Só a leitura mais recente mexe na tela: uma resposta antiga (troca rápida de empresa ou mês) volta null. */
let pedidoDados = 0;
async function carregarAferi(comp, params, valido = () => true) {
  const meu = ++pedidoDados, empresa = state.empresa;
  const vale = () => meu === pedidoDados && empresa === state.empresa && valido();
  try {
    const j = await api(`/api/admin/rateio-gd/entrada?competencia=${comp}&empresa=${encodeURIComponent(empresa)}`);
    if (!vale()) return null;
    if (Array.isArray(j.empresas)) state.empresas = j.empresas;
    pintarCarteira();
    // sem foto até esta competência: mantém a foto que já estava na tela (só atualiza a lista)
    if (!j.entrada || !j.entrada.ucs.length) { state.banco = state.fonte === 'base' && state.banco ? { ...state.banco, disponiveis: j.disponiveis } : j; return false; }
    state.banco = j;
    state.entrada = { ...j.entrada, competencia: comp, params: params || state.entrada?.params || JSON.parse(paramsPadrao()) };
    Object.assign(state, { fonte: 'base', arquivo: '' });
    return true;
  } catch (e) {
    if (!vale()) return null;
    if (state.fonte === 'base' && state.banco) toast(`Não foi possível ler o banco: ${e.message}`, 6000);
    else state.banco = { erro: e.message, disponiveis: [], avisos: [] };
    return false;
  }
}
/** De quem é a carteira na tela, no seletor e na caixa do topo: a empresa (as com UCs guardadas na foto; a escolhida fica
 *  mesmo sem dados) ou a planilha importada, que é a opção de valor vazio. */
function pintarCarteira() {
  const imp = importada(), sel = $('#empresa'), caixa = $('.oh-emp > div'), lista = state.empresas;
  if (caixa) caixa.innerHTML = imp ? `<small>planilha importada</small><strong title="${esc(state.arquivo)}">${esc(state.arquivo)}</strong>` : '<small>empresa padrão</small><strong>ALFA (fictícia)</strong>';
  if (!sel || !lista) return;
  const opts = lista.map((e) => [e.nome, `${e.nome} (${nf0.format(e.usinas)})`]);
  if (!opts.some(([v]) => v === state.empresa) && state.empresa !== '*') opts.unshift([state.empresa, `${state.empresa} (0)`]);
  if (lista.length > 1) opts.push(['*', `Todas (${nf0.format(lista.reduce((a, e) => a + e.usinas, 0))})`]);
  if (imp) opts.unshift(['', `Planilha (${nf0.format(state.entrada.usinas.length)})`]);
  sel.innerHTML = opts.map(([v, n]) => `<option value="${esc(v)}" ${v === (imp ? '' : state.empresa) ? 'selected' : ''}>${esc(n)}</option>`).join('');
}
async function trocarEmpresa(e) {
  if (coletando) { toast('Aguarde o rateio terminar para trocar de empresa.'); return pintarCarteira(); }
  if (importada() && !confirm('Sair da planilha importada? Ela não fica guardada: para voltar, importe de novo.')) return pintarCarteira();
  state.empresa = e;
  try { localStorage.setItem('rgd-empresa', e); } catch { /* sem armazenamento */ }
  if (importada()) return apagarImportada();
  const ok = await comCarga($('#content'), `Montando a carteira da ${nomeEmpresa(e)}…`, async (passo) => {
    const lido = await carregarAferi(state.entrada.competencia, state.entrada.params);
    if (lido === null || state.empresa !== e) return null; // outra empresa foi escolhida no meio
    await passo('Atualizando a rotina e os duplicados…');
    await carregarRotina();
    carregarDuplicados();
    if (lido) { await passo('Calculando a sugestão de rateio…'); recalcular(`Empresa ${nomeEmpresa(e)} · ${plural(state.entrada.usinas.length, 'usina')}`); }
    return lido;
  });
  if (ok || ok === null) return;
  toast(`Sem UCs guardadas de ${nomeEmpresa(e)} nesta competência. Escolha outra competência.`, 7000);
  render();
}
async function carregarCiclos() {
  try { state.ciclos = (await api('/api/admin/rateio-gd/ciclos')).ciclos; } catch (e) { state.ciclos = { erro: e.message }; }
}
/** Sai da planilha importada. Recarregar a página é o que não deixa nada dela na memória (busca, índices, desenho, motor). */
const apagarImportada = () => location.reload();
/** Planilha importada na tela: qual é, onde fica e como sair dela. */
const cardImportada = () => `<div class="card"><div class="card-h"><h2>Dados${ajuda('A planilha fica só na memória desta janela: nada é gravado nem enviado, e some ao fechar.')}</h2></div><div class="card-b stack">
    <div class="kv-linha"><span><small>Planilha</small><b>${esc(state.arquivo)}</b></span><span><small>Usinas</small><b>${nf0.format(state.entrada.usinas.length)}</b></span><span><small>UCs</small><b>${nf0.format(state.entrada.ucs.length)}</b></span><span><small>Gravação</small><b>Nenhuma, só na memória</b></span></div>
    <div><button class="btn" id="btnRecarregarBase" title="Tira a planilha da memória e volta à carteira simulada">↻ Voltar à carteira simulada</button></div>
  </div></div>`;
function cardAferi() {
  if (importada()) return cardImportada();
  const b = state.banco || {};
  const av = (b.avisos || []).slice(0, 30);
  const ciclos = Array.isArray(state.ciclos) ? state.ciclos : [];
  const linhaCiclo = (c) => `<tr><td>${compBR(c.competencia)}</td><td>${new Date(c.criadoEm).toLocaleString('pt-BR')}</td><td>${nomeMetodo(c.metodo)}</td><td class="num">${nf0.format(c.usinas)}</td><td class="num">${nf0.format(c.ucs)}</td><td class="num">${pct(c.kpis?.cargaNova ?? 0)}</td><td class="num">${pct(c.kpis?.eficienciaNova ?? 0)}</td><td>${esc(c.fonte)}</td></tr>`;
  return `<div class="card"><div class="card-h"><h2>Dados${ajuda('Carteira simulada: usinas, UCs, faturas e geração fictícias, geradas com semente fixa. Nenhum dado vem de sistema real.')}</h2></div><div class="card-b stack">
    ${b.erro ? `<p class="note"><b>Banco indisponível:</b> ${esc(b.erro)}</p>` : ''}
    ${state.fonte === 'base'
      ? `<div class="kv-linha"><span><small>Foto</small><b>${compBR(b.competenciaDados)}</b></span><span><small>Empresa</small><b>${esc(nomeEmpresa(b.empresa || state.empresa))}</b></span><span><small>Usinas</small><b>${nf0.format(state.entrada.usinas.length)}</b></span><span><small>UCs</small><b>${nf0.format(state.entrada.ucs.length)}</b></span>${b.atualizadoEm ? `<span><small>Lida em</small><b>${new Date(b.atualizadoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</b></span>` : ''}</div>`
      : `<p><b>Dados fictícios</b>${ajuda('Sem UCs simuladas para esta competência.')}</p>`}
    ${(b.disponiveis || []).length ? `<p class="comps"><small>Competências</small> ${b.disponiveis.map((c) => `<a href="#" data-comp="${esc(c)}">${esc(compBR(c))}</a>`).join(' ')}</p>` : ''}
    ${av.length ? `<details><summary>${nf0.format((b.avisos || []).length)} aviso(s)</summary><ul class="note">${av.map((a) => `<li>${a.usina ? `<b>${esc(a.usina)}</b>: ` : ''}${esc(a.texto)}</li>`).join('')}</ul></details>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="btnRecarregarBase" title="Recarregar a carteira simulada">↻ Recarregar</button><button class="btn" id="btnColetar2" title="Calcular e salvar o rateio automático">⟳ Gerar rateio</button><button class="btn primary" id="btnSalvar2" title="Salvar este rateio, por competência">Salvar rateio</button></div>
    <h3 class="sub-tit">Rateios salvos${window.RGD_OFFLINE ? ajuda('Ficam até você fechar o aplicativo. Para guardar, use Exportar.') : ''}</h3>
    ${state.ciclos?.erro ? `<p class="note">${esc(state.ciclos.erro)}</p>` : ciclos.length
      ? `<div class="grid-wrap"><table class="grid"><thead><tr><th>Comp.</th><th>Salvo em</th><th>Método</th><th class="num">Usinas</th><th class="num">UCs</th><th class="num" title="Carga nova">Carga</th><th class="num">Eficiência</th><th>Fonte</th></tr></thead><tbody>${ciclos.map(linhaCiclo).join('')}</tbody></table></div>`
      : '<p class="muted">Nenhum</p>'}
  </div></div>`;
}
function ligarCardAferi(el) {
  $$('[data-comp]', el).forEach((a) => (a.onclick = async (e) => { e.preventDefault(); if (await carregarAferi(a.dataset.comp)) recalcular(`Foto ${compBR(a.dataset.comp)} da base`); }));
  if (importada()) { $('#btnRecarregarBase', el).onclick = apagarImportada; return; }
  $('#btnRecarregarBase', el).onclick = async () => { if (await carregarAferi(state.entrada.competencia)) recalcular('Dados da base recarregados'); else { toast('Sem UCs da base guardadas para esta competência.'); render(); } };
  $('#btnColetar2', el).onclick = coletarAgora;
  $('#btnSalvar2', el).onclick = salvarRateio;
}
let coletando = false;
const LOG_KEY = 'rgd-log-coleta';
/** Log de atividades (fica salvo no navegador para reabrir depois). */
const logColeta = { linhas: [], pct: 0, fase: '', rodada: 0, inicio: 0, fimEm: 0, ativo: false };
try { Object.assign(logColeta, JSON.parse(localStorage.getItem(LOG_KEY) || '{}'), { ativo: false }); } catch { /* sem log salvo */ }
const FASES = { rateio: 'Calculando o rateio', pronto: 'Concluído', erro: 'Interrompido' };
function registrar(tipo, texto) {
  logColeta.linhas.push({ t: Date.now(), tipo, texto });
  if (logColeta.linhas.length > 300) logColeta.linhas.splice(0, logColeta.linhas.length - 300);
  salvarLog(); pintarLog();
}
function salvarLog() { try { localStorage.setItem(LOG_KEY, JSON.stringify({ ...logColeta, ativo: false })); } catch { /* cota cheia */ } }
function abrirLog() {
  let d = $('#logColeta');
  if (!d) {
    d = document.createElement('div');
    d.id = 'logColeta'; d.className = 'log-drawer'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-labelledby', 'logTitulo');
    d.innerHTML = `<div class="log-h"><h2 id="logTitulo">Log do rateio</h2><span class="hint">dados simulados</span><button class="btn sm" id="logFechar" aria-label="Fechar o log">✕</button></div>
      <div class="log-prog"><div class="log-pct" id="logPct">0%</div><div class="log-fase"><b id="logFase"></b><span id="logTempo"></span></div>
      <div class="log-bar" role="progressbar" aria-label="Andamento do rateio" aria-valuemin="0" aria-valuemax="100" id="logBar"><span id="logBarFill"></span></div></div>
      <ol class="log-lista" id="logLista" aria-live="polite"></ol>
      <div class="log-f"><button class="btn sm" id="logLimpar">Limpar log</button><button class="btn sm primary" id="logColetar">⟳ Gerar rateio</button></div>`;
    document.body.appendChild(d);
    const fundo = document.createElement('div');
    fundo.className = 'log-fundo';
    fundo.onclick = () => d.classList.remove('open');
    document.body.appendChild(fundo);
    $('#logFechar', d).onclick = () => d.classList.remove('open');
    $('#logLimpar', d).onclick = () => { if (logColeta.ativo) return; Object.assign(logColeta, { linhas: [], pct: 0, fase: '', rodada: 0, inicio: 0, fimEm: 0 }); salvarLog(); pintarLog(); };
    $('#logColetar', d).onclick = coletarAgora;
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') d.classList.remove('open'); });
  }
  d.classList.add('open');
  pintarLog();
  $('#logFechar', d).focus();
}
let relogio = null;
function pintarLog() {
  const d = $('#logColeta'); if (!d) return;
  const pctTxt = `${logColeta.pct}%`;
  $('#logPct', d).textContent = pctTxt;
  $('#logBar', d).setAttribute('aria-valuenow', String(logColeta.pct));
  $('#logBarFill', d).style.width = pctTxt;
  d.classList.toggle('ativo', logColeta.ativo);
  $('#logFase', d).textContent = logColeta.fase ? `${FASES[logColeta.fase] || logColeta.fase}${logColeta.ativo && logColeta.rodada ? ` · rodada ${logColeta.rodada}` : ''}` : 'Nenhum rateio registrado';
  const seg = logColeta.inicio ? Math.max(0, Math.round(((logColeta.ativo ? Date.now() : logColeta.fimEm || Date.now()) - logColeta.inicio) / 1000)) : 0;
  $('#logTempo', d).textContent = logColeta.inicio ? ` · ${Math.floor(seg / 60)}min ${String(seg % 60).padStart(2, '0')}s` : '';
  $('#logColetar', d).hidden = logColeta.ativo;
  $('#logLimpar', d).disabled = logColeta.ativo;
  const hora = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const ol = $('#logLista', d);
  ol.innerHTML = logColeta.linhas.length
    ? logColeta.linhas.map((l) => `<li class="lg ${l.tipo}"><time>${hora(l.t)}</time><span>${esc(l.texto)}</span></li>`).join('')
    : '<li class="lg info"><span>Nenhum rateio registrado</span></li>';
  ol.scrollTop = ol.scrollHeight;
  pintarBotaoDados();
}
/** Gera o rateio automático com a carteira simulada e recarrega a tela (o protótipo não lê sistemas externos). */
async function coletarAgora() {
  if (coletando) { abrirLog(); return; }
  if (recalcularImportada()) return;
  coletando = true;
  const comp = state.entrada.competencia;
  const botoes = () => $$('#btnColetar, #btnColetar2');
  Object.assign(logColeta, { linhas: [], pct: 0, fase: 'rateio', rodada: 0, inicio: Date.now(), fimEm: 0, ativo: true });
  botoes().forEach((b) => (b.disabled = true));
  relogio = setInterval(pintarLog, 1000);
  const empresa = state.empresa;
  try {
    registrar('info', `Rateio de ${compBR(comp)} (${nomeEmpresa(empresa)}) com a carteira simulada: regras, previsão e projeção de saldo…`);
    const auto = await api('/api/admin/rateio-gd/automatico', { method: 'POST', body: JSON.stringify({ competencia: comp, empresa }) }).catch((e) => ({ erro: e.message }));
    if (auto.id) registrar('ok', `Rateio automático nº ${auto.id} salvo: ${auto.usinas} usina(s), ${auto.ucs} UC(s), ${auto.erros} erro(s) de validação.`);
    else registrar('aviso', `Rateio não calculado: ${auto.erro || 'sem UCs para a competência'}.`);
    const ok = comp === state.entrada.competencia && !compAlvo && (await carregarAferi(comp, state.entrada.params));
    await Promise.all([carregarCiclos(), carregarRotina()]);
    Object.assign(logColeta, { fase: 'pronto', pct: 100 });
    if (ok) recalcular(`Dados simulados${auto.id ? ` · rateio nº ${auto.id} salvo` : ''}`);
    else render();
  } catch (e) {
    logColeta.fase = 'erro';
    registrar('erro', `Rateio não concluído: ${e.message}`);
    toast(`Rateio não concluído: ${e.message}`, 9000);
  } finally {
    clearInterval(relogio);
    coletando = false;
    Object.assign(logColeta, { ativo: false, fimEm: Date.now() });
    salvarLog(); pintarLog();
    botoes().forEach((b) => { b.disabled = false; b.textContent = '⟳ Gerar rateio'; });
    pintarBotaoDados();
  }
}
async function carregarRotina() {
  try { state.rotina = await api(`/api/admin/rateio-gd/automatico?empresa=${encodeURIComponent(state.empresa)}`); } catch (e) { state.rotina = { erro: e.message }; }
  pintarRotina();
}
function pintarRotina() {
  const el = $('#rotina'); if (!el) return;
  const r = state.rotina?.rateio, imp = importada();
  el.textContent = imp ? 'Só na memória' : r ? `Rateio nº ${r.id}` : 'Dados simulados';
  el.className = 'rotina ok';
  el.title = imp ? 'Planilha importada: nada é gravado nem enviado; some ao fechar.' : 'Protótipo com carteira simulada (usinas, UCs e faturas fictícias). Clique para ver o log.';
  const salvar = $('#btnSalvar');
  salvar.setAttribute('aria-disabled', imp);
  salvar.title = imp ? NAO_GRAVA : 'Guarda este rateio, por competência';
}
let salvando = false;
async function salvarRateio() {
  if (salvando) return;
  if (importada()) { toast(NAO_GRAVA, 6000); return; }
  const r = state.res;
  const erros = r.validacoes.filter((v) => v.severidade === 'erro').length;
  if (state.fonte === 'demo' && !confirm('A tela está com dados fictícios. Salvar mesmo assim?')) return;
  if (erros && !confirm(`A validação tem ${erros} erro(s). Salvar mesmo assim?`)) return;
  salvando = true;
  $$('#btnSalvar, #btnSalvar2').forEach((b) => (b.disabled = true));
  try {
    const fonte = state.fonte === 'base' ? `base · ${state.banco.empresa === '*' ? 'todas as empresas' : state.banco.empresa || state.empresa} · foto ${compBR(state.banco.competenciaDados)}` : 'Dados fictícios';
    const j = await api('/api/admin/rateio-gd/ciclos', { method: 'POST', body: JSON.stringify({ competencia: r.competencia, fonte, resultado: r }) });
    toast(`Rateio ${compBR(r.competencia)} salvo (nº ${j.id})${window.RGD_OFFLINE ? ', até você fechar o aplicativo' : ''}.`);
    await carregarCiclos();
    if (location.hash.includes('/dados')) render();
  } catch (e) {
    toast(`Não salvou: ${e.message}`, 8000);
  } finally {
    salvando = false;
    $$('#btnSalvar, #btnSalvar2').forEach((b) => (b.disabled = false));
  }
}

// ---------------------------------------------------------------- topo enxuto: Dados ▾ (atualizar, coletar, log) + Salvar
function montarModbar() {
  const salvar = $('#btnSalvar');
  if (!salvar || $('#ddDados')) return;
  $('#buscaQ').placeholder = 'Buscar usina, UC…';
  const dd = document.createElement('div');
  dd.className = 'dropdown'; dd.id = 'ddDados';
  dd.innerHTML = '<button type="button" class="btn sm" id="btnDados" aria-haspopup="true" aria-expanded="false" aria-controls="ddDadosMenu" aria-label="Dados" title="Atualizar, gerar rateio, importar planilha e log"><span class="dd-txt">Dados</span><span class="dd-ico" aria-hidden="true">⋯</span></button><div class="dropdown-menu" id="ddDadosMenu" role="menu"></div>';
  const menu = dd.lastElementChild;
  for (const [id, txt] of [['btnAtualizar', '↻ Atualizar'], ['btnColetar', '⟳ Gerar rateio'], ['btnLog', '☰ Log']]) {
    const b = $('#' + id);
    if (!b) continue;
    b.className = ''; b.setAttribute('role', 'menuitem'); b.textContent = txt;
    menu.append(b);
  }
  // carteira própria: importar a planilha e baixar o modelo também daqui (seguem em Exportar e Parâmetros)
  menu.append(document.createElement('hr'));
  for (const [txt, titulo, acao] of [
    ['⇪ Importar planilha', 'Export da base, modelo Excel, CSV ou JSON; fica só na memória, nada é gravado nem enviado', () => $('#fileInput').click()],
    ['⇩ Modelo Excel', 'Planilha modelo com a carteira da tela, para preencher e importar', () => baixarModelo()],
  ]) {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'menuitem'); b.textContent = txt; b.title = titulo; b.onclick = acao;
    menu.append(b);
  }
  salvar.before(dd);
  salvar.textContent = 'Salvar';
  ligarDropdown(dd);
  const rod = $('#rodape');
  if (rod) {
    const ver = $('#ver')?.textContent || '';
    rod.innerHTML = `Rateio GD · v<span id="ver">${esc(ver)}</span> · ${window.RGD_OFFLINE ? '' : '<a href="/admin/rateio">Painel Aferi</a> · '}<button type="button" class="link-stack" id="btnStack">Metodologia</button>${$('#btnClaude', rod) ? ' · <button type="button" class="link-stack" id="btnClaude">Conectar o Claude</button>' : ''}`;
    rod.title = 'Protótipo com dados simulados';
  }
}
/** Rótulo do botão Dados: mostra o andamento do rateio. */
function pintarBotaoDados() {
  const b = $('#btnDados');
  if (!b) return;
  b.classList.toggle('coletando', logColeta.ativo);
  $('.dd-txt', b).textContent = logColeta.ativo ? `⟳ ${logColeta.pct}%` : 'Dados';
}

// ---------------------------------------------------------------- início
montarModbar();
await init({ module_or_path: new URL(`./pkg/rateio_core_bg.wasm${new URL(import.meta.url).search}`, import.meta.url) });
$('#ver').textContent = versao();
carregarDemo();
if (!state.aferi) $('#empresaBox')?.remove();
if (state.aferi) {
  const ok = await comCarga($('#content'), 'Montando a carteira simulada…', () => carregarAferi(competenciaAnterior(), state.entrada.params));
  if (!ok) state.entrada.competencia = competenciaAnterior();
  carregarCiclos().then(() => { if (location.hash.includes('/dados')) render(); });
  carregarRotina();
  carregarDuplicados();
  $('#btnColetar').onclick = coletarAgora;
  $('#empresa').onchange = (e) => trocarEmpresa(e.target.value);
  $('#btnSalvar').onclick = salvarRateio;
  $('#btnLog').onclick = abrirLog;
  $('#rotina').onclick = () => { if (importada()) location.hash = '#/rateio/validacao'; else abrirLog(); };
}
$('#btnStack').onclick = abrirStack;
if ($('#btnClaude')) $('#btnClaude').onclick = abrirClaude;
$('#toggleSidebar').onclick = () => $('#app').classList.toggle('collapsed');
// celular: menu fechado ao abrir e ao escolher uma tela
const celular = matchMedia('(max-width: 760px)');
if (celular.matches) $('#app').classList.add('collapsed');
$('#menu').addEventListener('click', (e) => { if (celular.matches && e.target.closest('a[href^="#"]')) $('#app').classList.add('collapsed'); });
renderTopo();
$('#compPrev').onclick = () => shiftComp(-1);
$('#compNext').onclick = () => shiftComp(1);
$('#competencia').onchange = (e) => {
  const m = /^(\d{1,2})\/(\d{4})$/.exec(e.target.value.trim());
  if (m && +m[1] >= 1 && +m[1] <= 12) return trocarCompetencia(compISO(e.target.value.trim()));
  toast('Use o formato MM/AAAA, com mês de 01 a 12.');
  e.target.value = compBR(state.entrada.competencia);
};
// ---------------------------------------------------------------- busca (usina, UC, concessão, competência, tela)
let idxBusca = { res: null, idx: null };
const ICO_BUSCA = { usina: '⚡', uc: '#', concessao: '◎', competencia: '▦', tela: '›' };
function indiceAtual() {
  if (idxBusca.res !== state.res) idxBusca = { res: state.res, idx: indiceBusca(state.res, { competencias: state.fonte === 'base' ? state.banco?.disponiveis || [] : [], telas: TABS.map(([k, , l]) => [k, l]) }) };
  return idxBusca.idx;
}
function abrirResultado(it) {
  fecharBusca(true);
  if (it.tipo === 'usina') location.hash = `#/rateio/usina/${encodeURIComponent(it.id)}`;
  else if (it.tipo === 'uc') { Object.assign(state.analise, { usina: it.usinaId, acao: '', motivo: '', q: it.id, page: 0 }); if (location.hash === '#/rateio/analise') render(); else location.hash = '#/rateio/analise'; }
  else if (it.tipo === 'concessao') { location.hash = '#/rateio/concessoes'; setTimeout(() => destacarLinha(it.id), 60); }
  else if (it.tipo === 'competencia') trocarCompetencia(it.id.slice(0, 7));
  else location.hash = `#/rateio/${it.id}`;
}
function destacarLinha(texto) {
  const tr = $$('#tab tr').find((t) => t.firstElementChild?.textContent.trim() === texto);
  if (tr) { tr.scrollIntoView({ block: 'center' }); tr.classList.add('destaque'); setTimeout(() => tr.classList.remove('destaque'), 2000); }
}
let resBusca = [], selBusca = 0;
function desenharBusca() {
  const q = $('#buscaQ').value, box = $('#buscaRes');
  const grupos = state.res ? buscar(indiceAtual(), q) : [];
  resBusca = grupos.flatMap((g) => g.itens);
  selBusca = Math.min(selBusca, Math.max(0, resBusca.length - 1));
  let i = 0;
  box.innerHTML = !q.trim() ? '' : grupos.length
    ? grupos.map((g) => `<div class="br-g" role="presentation">${esc(g.grupo)}${g.total > g.itens.length ? ` <span>${g.itens.length} de ${nf0.format(g.total)}</span>` : ''}</div>${g.itens.map((it) => { const k = i++; return `<div class="br-i${k === selBusca ? ' sel' : ''}" role="option" id="br${k}" data-k="${k}" aria-selected="${k === selBusca}"><span class="br-ico" aria-hidden="true">${ICO_BUSCA[it.tipo]}</span><span class="br-t">${esc(it.titulo)}</span><span class="br-s">${esc(it.sub)}</span></div>`; }).join('')}`).join('')
    : '<div class="br-vazio">Nada encontrado</div>';
  box.hidden = !q.trim();
  $('#buscaQ').setAttribute('aria-expanded', String(!box.hidden));
  $('#buscaQ').setAttribute('aria-activedescendant', resBusca.length ? `br${selBusca}` : '');
  $$('.br-i', box).forEach((d) => { d.onmousedown = (e) => { e.preventDefault(); abrirResultado(resBusca[+d.dataset.k]); }; });
  $('.br-i.sel', box)?.scrollIntoView({ block: 'nearest' });
}
function fecharBusca(limpar) {
  const inp = $('#buscaQ');
  if (limpar) { inp.value = ''; inp.blur(); }
  $('#buscaRes').hidden = true;
  inp.setAttribute('aria-expanded', 'false');
}
semRastro($('#buscaQ'));
$('#buscaQ').oninput = () => { selBusca = 0; desenharBusca(); };
$('#buscaQ').onfocus = () => desenharBusca();
$('#buscaQ').onblur = () => setTimeout(() => fecharBusca(false), 120);
$('#buscaQ').onkeydown = (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (resBusca.length) { selBusca = (selBusca + (e.key === 'ArrowDown' ? 1 : -1) + resBusca.length) % resBusca.length; desenharBusca(); } }
  else if (e.key === 'Enter' && resBusca[selBusca]) { e.preventDefault(); abrirResultado(resBusca[selBusca]); }
  else if (e.key === 'Escape') fecharBusca(true);
};
document.addEventListener('keydown', (e) => {
  const t = e.target, editando = t.closest?.('input, textarea, select, [contenteditable="true"]');
  if ((e.key === '/' && !editando) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); $('#buscaQ').focus(); $('#buscaQ').select(); }
});
window.addEventListener('hashchange', () => { render(); $('#content').focus({ preventScroll: true }); window.scrollTo(0, 0); });
if (!location.hash) location.replace('#/home');
$('#btnAtualizar').onclick = atualizarTudo;
if (state.aferi) await comCarga($('#content'), 'Calculando a sugestão de rateio…', async () => recalcular());
else recalcular();

// ---------------------------------------------------------------- stack e metodologia (botão discreto no rodapé)
const STACK = [
  ['Motor de cálculo', [
    ['Rust → WebAssembly', 'Motor próprio (rateio-core) compilado para WebAssembly e otimizado (wasm-opt -Oz). Roda no navegador e no servidor com o mesmo código, sem diferença de resultado.'],
    ['Números determinísticos', 'Mesma entrada, mesmo resultado, em qualquer máquina. Testes de regressão travam o resultado de bases fixas.'],
  ]],
  ['Otimização matemática', [
    ['Fórmula clássica (L/M/N)', 'Regra do rateio: L = 30% do saldo quando a carga excede a oferta, M = demanda de crédito novo, N = M ÷ ΣM.'],
    ['Water-filling (enchimento por níveis)', 'Método otimizado: distribui a injeção até cada UC atingir o seu consumo compensável, sem criar sobra enquanto há demanda. Usa o saldo antes de gerar crédito parado.'],
    ['Soma de subconjuntos (programação dinâmica com bitset)', 'Usina com performance abaixo de 80%: escolhe a combinação exata de UCs sem saldo a liberar para a carga ficar o mais perto possível de 90%, sem ficar abaixo.'],
    ['Empacotamento best-fit decrescente', 'Completa a carga mínima de 90% com o menor número de UCs sem saldo, escolhendo a maior que ainda cabe.'],
    ['Carteira da concessão', 'Usina abaixo de 90% recebe UCs sem saldo do excedente de outra usina da empresa da mesma concessão e do mesmo CNPJ raiz, sem deixar a doadora abaixo do mínimo nem da injeção.'],
    ['Programação linear inteira (MILP, HiGHS)', 'No rateio por usina: escolhe UCs e percentuais com variáveis binárias, projeção de saldo e penalidade de troca. Uma trava compara com o proporcional e fica com o melhor.'],
    ['Arredondamento por maiores restos', 'Duas casas, soma exata de 100,00% e mínimo de 0,01% para quem permanece.'],
  ]],
  ['Modelagem e previsão', [
    ['Projeção de saldo mês a mês', 'Memorial de 6 meses, cenário atual × novo: crédito novo = rateio × injeção prevista do mês; uso do saldo = mín(saldo, necessidade).'],
    ['Previsão sazonal de injeção', 'Por tipo de usina (solar, hídrica, eólica) e local: clima típico do tipo × UF ajustado ao histórico da própria usina (encolhimento bayesiano: mais anos, mais peso), nível pela mediana dos últimos 12 meses, degradação solar, mudança de patamar (ampliação ou perda) e anomalia recente que persiste mais na hídrica.'],
    ['Estatística robusta', 'Mediana e desvio absoluto mediano (MAD) para descartar meses fora da curva. Faixa de 80% (p10–p90) lognormal: ruído da usina + incerteza do nível e do perfil, calibrada no backtest.'],
    ['Fatura acumulada', 'Mês zerado seguido de mês bem acima da mediana conta como acumulado. Zeros no fim (fatura ainda não lida) ficam fora da média.'],
  ]],
  ['Regras e conformidade', [
    ['Regras do rateio em código', 'Carga mínima de 90%, performance < 80% limitada a 90%, critérios de zerar fechados, UCs novas só sem saldo, nenhuma UC em duas usinas, ações Incluir/Manter/Zerar.'],
    ['Regulação', 'Mesma área de concessão e mesmo titular no autoconsumo remoto (Lei 14.300/2022), créditos com validade de 60 meses (REN 1.000/2021).'],
    ['Validações automáticas', 'Soma de 100% por usina, duplicidade, UC nova com saldo, distribuidora, titular, GD III, saldo acima de 12 meses e outras, com bloqueio do envio quando há erro.'],
  ]],
  ['Dados e automação', [
    ['Carteira simulada', 'Usinas, UCs, faturas e geração fictícias, geradas com semente fixa (mesma data, mesmos números), com casos de qualidade de dados embutidos.'],
    ['Empresa (cadastro da base)', 'Rateio de uma empresa por vez, pela primeira palavra do nome da usina (ALFA ou BETA).'],
    ...(window.RGD_OFFLINE ? [] : [
      ['Servidor MCP', 'Model Context Protocol (mcp-handler da Vercel + SDK oficial v2, Streamable HTTP) em /api/mcp: o Claude consulta a carteira, o rateio da competência, a curva de agressoras e cada usina, com chave própria.'],
    ]),
    ['Dossiê em PDF (prontuário)', 'jsPDF + jsPDF-AutoTable no navegador, com a fonte Geist embutida: texto e gráficos vetoriais (selecionáveis), rateio atual × fórmula clássica × método otimizador, classificação de risco, exames com valor de referência, previsões e conduta.'],
    ...(window.RGD_OFFLINE
      ? [['Aplicativo offline', 'Executável único (Rust) que serve as telas só neste computador (127.0.0.1) e abre uma janela InPrivate do Edge: ao fechar, nada fica gravado, nem os rateios salvos. Carteira simulada, previsão e motor rodam aqui mesmo. Sem internet, sem login e sem o conector do Claude.']]
      : [
          ['Banco e segurança', 'Supabase Postgres com RLS, acesso só pelo papel do app, sessão de admin assinada (HMAC) e validação de entrada (zod).'],
          ['Aplicação', 'Next.js 16 (route handlers, after()), SheetJS para Excel e TypeScript estrito.'],
        ]),
  ]],
  ['Qualidade', [
    ['Testes', 'Testes do motor em Rust (regras do rateio, sazonalidade, carteira e regressão), testes de unidade em TypeScript (adaptador, previsão, progresso da coleta) e testes ponta a ponta no navegador (Playwright).'],
    ['Auditoria', 'Revisão de regras GD e da interface antes de publicar. Build, lint e checagem de tipos sem erro.'],
  ]],
];
// ---------------------------------------------------------------- conectar o Claude (servidor MCP)
const FERRAMENTAS_MCP = [
  ['situacao', 'carteira simulada e último rateio automático'],
  ['rateio_da_competencia', 'rateio da competência pelas regras do rateio, atual × novo, nos dois métodos'],
  ['usinas_agressoras', 'curva ABC da perda evitável, economia do novo rateio e ações por usina'],
  ['detalhe_usina', 'UCs da usina com ação, motivo e percentual atual → novo'],
  ['dossie_pdf', 'prontuário executivo em PDF (rateio atual × fórmula clássica × método otimizador)'],
  ['rateios_salvos', 'histórico de rateios salvos'],
];
async function abrirClaude() {
  let d = $('#claudeModal');
  if (!d) {
    d = document.createElement('div');
    d.id = 'claudeModal'; d.className = 'modal-fundo';
    d.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="claudeTitulo">
      <div class="modal-h"><h2 id="claudeTitulo">Conectar o Claude</h2><span class="hint">servidor MCP · dados simulados</span><button class="btn sm" id="claudeFechar" aria-label="Fechar">✕</button></div>
      <div class="modal-b" id="claudeCorpo"><p class="note">Carregando…</p></div></div>`;
    document.body.appendChild(d);
    const fechar = () => d.classList.toggle('open', false);
    $('#claudeFechar', d).onclick = fechar;
    d.addEventListener('click', (e) => { if (e.target === d) fechar(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
  }
  d.classList.add('open');
  $('#claudeFechar', d).focus();
  const corpo = $('#claudeCorpo', d);
  let j;
  try { j = await api('/api/admin/mcp'); } catch (e) { corpo.innerHTML = `<p class="note">Não foi possível ler a chave: ${esc(e.message)}</p>`; return; }
  const cmd = `claude mcp add --transport http aferi-rateio ${j.url} --header "Authorization: Bearer ${j.chave}"`;
  const bloco = (id, rotulo, valor) => `<div class="mcp-campo"><label for="${id}">${rotulo}</label><div class="mcp-linha"><input id="${id}" readonly value="${esc(valor)}" type="password" autocomplete="off" spellcheck="false"><button class="btn sm" data-ver="${id}">Mostrar</button><button class="btn sm" data-copiar="${id}">Copiar</button></div></div>`;
  corpo.innerHTML = `
    <p>Com o servidor MCP, o Claude consulta a ferramenta direto: situação da coleta, rateio da competência, curva de usinas agressoras e detalhe de cada usina. Também pode pedir uma nova leitura da base, sempre somente leitura.</p>
    <section class="stk"><h3>Claude Code (terminal)</h3>${bloco('mcpCmd', 'Comando', cmd)}</section>
    <section class="stk"><h3>Claude no navegador ou no app</h3><p class="note">Configurações → Conectores → Adicionar conector personalizado → cole a URL abaixo (a chave já vai nela).</p>${bloco('mcpUrl', 'URL do conector', j.urlComChave)}</section>
    <section class="stk"><h3>Ferramentas</h3><dl>${FERRAMENTAS_MCP.map(([n, t]) => `<dt><code>${n}</code></dt><dd>${t}</dd>`).join('')}</dl></section>
    <p class="note">A chave dá acesso aos dados do rateio: não compartilhe. Para trocar, defina MCP_TOKEN na Vercel.</p>`;
  $$('[data-ver]', corpo).forEach((b) => (b.onclick = () => { const i = $('#' + b.dataset.ver); const ver = i.type === 'password'; i.type = ver ? 'text' : 'password'; b.textContent = ver ? 'Ocultar' : 'Mostrar'; }));
  $$('[data-copiar]', corpo).forEach((b) => (b.onclick = async () => { const v = $('#' + b.dataset.copiar).value; try { await navigator.clipboard.writeText(v); toast('Copiado.'); } catch { toast('Não foi possível copiar: use Mostrar e copie à mão.'); } }));
}
function abrirStack() {
  let d = $('#stackModal');
  if (!d) {
    d = document.createElement('div');
    d.id = 'stackModal'; d.className = 'modal-fundo';
    d.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="stackTitulo">
      <div class="modal-h"><h2 id="stackTitulo">Stack e metodologia</h2><span class="hint">motor v${esc(versao())}</span><button class="btn sm" id="stackFechar" aria-label="Fechar">✕</button></div>
      <div class="modal-b">${STACK.map(([g, itens]) => `<section class="stk"><h3>${g}</h3><dl>${itens.map(([t, x]) => `<dt>${t}</dt><dd>${x}</dd>`).join('')}</dl></section>`).join('')}</div>
    </div>`;
    document.body.appendChild(d);
    const fechar = () => d.classList.remove('open');
    $('#stackFechar', d).onclick = fechar;
    d.addEventListener('click', (e) => { if (e.target === d) fechar(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
  }
  d.classList.add('open');
  $('#stackFechar', d).focus();
}
