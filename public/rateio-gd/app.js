// sistema de origem · módulo Rateio GD (Aferi)
// Motor de cálculo: Rust compilado para WebAssembly (pkg/, fonte em engine/rateio-core). Este arquivo só cuida da tela.
// Na Aferi (body[data-aferi]) os dados vêm do Supabase (o robô lê a base, só leitura) e o rateio é salvo por competência.
import init, { calcularRateio, gerarDemo, paramsPadrao, versao } from './pkg/rateio_core.js';
import { deveParar, linhasDaRodada, progressoColeta } from './progresso.js';
import { curvaAgressoras, TARIFA_MIN, TARIFA_MAX, TARIFA_FATOR } from './agressoras.js';
import { parecerExecutivo } from './parecer.js';
import { buscar, indiceBusca } from './busca.js';
import { FAVORITOS, GRUPOS, ICO, MODULO_NOVO, iconeCard, iconeGrupo, slug } from './base.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- formatação pt-BR
const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const kwh = (v) => nf0.format(v);
const mwh = (v) => nf1.format(v / 1000);
const pct = (v) => nf1.format(v * 100) + '%';
const pp = (v) => nf2.format(v) + '%';
const MOTIVO = {
  permanece: 'Permanece', novaSemSaldo: 'Nova sem saldo', reativada: 'Reincluída (0% na base)', realocada: 'Transferida (entrada)',
  saldoAcimaLimite: 'Saldo > 12 meses', semConsumoCompensavel: 'Sem consumo compensável', desativada: 'Desativada',
  semFatura: 'Sem fatura', outraDistribuidora: 'Outra distribuidora', duplicidade: 'Duplicidade (2 usinas)',
  liberadaPerformance: 'Liberada por performance', transferidaExcedente: 'Excedente transferido', fixaZero: 'Travada em zero',
};

// ---------------------------------------------------------------- estado
const state = {
  entrada: null,
  res: null,
  fonte: 'demo',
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

function recalcular(msg) {
  const t0 = performance.now();
  state.res = JSON.parse(calcularRateio(JSON.stringify(state.entrada)));
  const ms = performance.now() - t0;
  // mesma entrada no outro método: comparação lado a lado (trava de segurança da metodologia)
  try {
    const outro = state.res.params.metodo === 'otimizado' ? 'classico' : 'otimizado';
    const res = JSON.parse(calcularRateio(JSON.stringify({ ...state.entrada, params: { ...state.res.params, metodo: outro } })));
    state.alt = { metodo: outro, kpis: res.kpis, res };
  } catch { state.alt = null; }
  // cenário Estável × regra ALFA (mesmo método): só com o histórico de consumo das UCs (comparação em R$)
  state.est = null;
  if (state.res.backtest) {
    try {
      const emUso = !!state.res.params.prioridadeEstavel;
      const res = JSON.parse(calcularRateio(JSON.stringify({ ...state.entrada, params: { ...state.res.params, prioridadeEstavel: !emUso } })));
      state.est = { emUso, tim: emUso ? res : state.res, estavel: emUso ? state.res : res };
    } catch { state.est = null; }
  }
  if (msg) toast(`${msg} · ${nf0.format(state.res.linhas.length)} linhas calculadas em ${nf0.format(ms)} ms`);
  $('#competencia').value = compBR(state.entrada.competencia);
  $('#compLista').innerHTML = (state.fonte === 'base' ? state.banco?.disponiveis || [] : []).map((c) => `<option value="${compBR(c.slice(0, 7))}">`).join('');
  const b = $('#dataBadge');
  b.textContent = state.fonte === 'demo' ? 'Dados fictícios' : state.fonte === 'base' ? `base · foto ${compBR(state.banco.competenciaDados)}` : `Dados importados: ${state.fonte}`;
  b.classList.toggle('real', state.fonte !== 'demo');
  b.title = state.fonte === 'base' && state.banco.atualizadoEm ? `Lido da base em ${new Date(state.banco.atualizadoEm).toLocaleString('pt-BR')}` : '';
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
  if (coletando) return toast('A coleta está em andamento: ela atualiza a tela ao terminar.');
  const bt = $('#btnAtualizar');
  bt.disabled = true;
  try {
    await comCarga($('#content'), 'Lendo a foto da base guardada no banco…', async (passo) => {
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
  return comCarga($('#content'), `Lendo a foto ${compBR(comp)} da base…`, () => trocarCompetencia0(comp));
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
    <div class="oh-emp"><div><small>empresa padrão</small><strong>ALFA</strong></div><button aria-label="Trocar empresa">${ICO.lupa}</button></div>
    <button class="oh-ico sino" title="Notificações">${ICO.sino}</button>
    <button class="oh-ico avatar" title="Usuário">${ICO.avatar}<span class="caret">▾</span></button>`;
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
    <div class="oh-busca"><input id="buscaModulo" placeholder="Busque por módulo ou agrupador..." aria-label="Busque por módulo ou agrupador"><button aria-label="Buscar">${ICO.lupa}</button></div>
    <div class="cm-grid" id="cmTodos"></div></div>`;
  const lista = () => {
    const q = semAcento($('#buscaModulo').value || '');
    const itens = TODOS.filter((t) => (!g || t.g === g) && (!q || semAcento(t.m).includes(q) || semAcento(t.g).includes(q)));
    $('#cmTodos').innerHTML = itens.map((t) => cardModulo(t.m, FAVORITOS.includes(t.m))).join('') || '<p class="note">Nenhum módulo encontrado.</p>';
  };
  $('#buscaModulo').oninput = lista;
  lista();
}

// ---------------------------------------------------------------- roteamento
const TABS = [
  ['vigente', 'Foto vigente'], ['visao', 'Visão geral'], ['usinas', 'Usinas'], ['agressoras', 'Usinas agressoras'], ['analise', 'Análise do Rateio'], ['projecao', 'Projeção de saldo'],
  ['previsao', 'Previsão'], ['concessoes', 'Concessões'], ['validacao', 'Validação'], ['duplicados', 'Cadastros duplicados'], ['dados', 'Parâmetros e dados'],
];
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
  const tab = parts[1] || (fotoVigente() ? 'vigente' : 'visao');
  const r = state.res;
  const nErr = r.validacoes.filter((v) => v.severidade === 'erro').length;
  const nAl = r.validacoes.filter((v) => v.severidade === 'alerta').length;
  c.innerHTML = `
    <div class="page-head">
      <h1>${MODULO_NOVO}</h1>
      <span class="sub">${esc(state.fonte === 'base' && state.banco?.empresa === '*' ? 'Todas as empresas' : state.entrada.usinas[0]?.cliente || '')} · competência ${compBR(r.competencia)} · ${r.usinas.length} usinas · projeção ${r.params.horizonteMeses} meses</span>
      ${tab === 'vigente' ? '<span class="method-tag vigente" title="Rateio em vigor na base">Em vigor na base</span>' : `<span class="method-tag" title="Método de cálculo do percentual">${r.params.metodo === 'otimizado' ? 'Método otimizado' : 'Fórmula clássica'}</span><span class="method-tag sugestao" title="O rateio novo só vale depois de protocolado e aprovado pela distribuidora">Sugestão · vale após aprovação</span>`}
      <div class="actions">
        <button class="btn" id="btnImportar">⇪ Importar export da base</button>
        <button class="btn primary" id="btnDossie" title="Prontuário do rateio: indicadores do rateio atual, da fórmula clássica e do otimizado, gráficos, previsões e conduta">⇩ Exportar PDF</button>
        <div class="dropdown" id="ddExport"><button class="btn" aria-haspopup="true" aria-expanded="false" aria-controls="ddExportMenu">Mais formatos ▾</button>
          <div class="dropdown-menu" id="ddExportMenu">
            <button data-exp="dossie">Dossiê executivo (PDF)<small>Prontuário do rateio: atual × clássico × otimizado, gráficos e conduta</small></button>
            <button data-exp="planilha">Planilha do rateio (Excel)<small>Resumo · Análise do Rateio (com filtro) · Notas · Validação</small></button>
            <button data-exp="distribuidora">Lista para a distribuidora (Excel)<small>Uma aba por usina: instalação e percentual</small></button>
            <button data-exp="json">Resultado completo (JSON)<small>Para integração / auditoria</small></button>
          </div></div>
      </div>
    </div>
    <nav class="tabs" aria-label="Telas do rateio">${TABS.map(([k, n]) => `<a href="#/rateio/${k}" ${tab === k || (tab === 'usina' && k === 'usinas') ? 'class="active" aria-current="page"' : ''}>${n}${k === 'validacao' && nErr + nAl ? `<span class="count">${nErr + nAl}</span>` : ''}${k === 'analise' ? `<span class="count">${nf0.format(r.linhas.length)}</span>` : ''}${k === 'duplicados' && duplicadosNaFoto().length ? `<span class="count">${duplicadosNaFoto().length}</span>` : ''}</a>`).join('')}</nav>
    <div id="tab"></div>`;
  const el = $('#tab');
  atualizarSino();
  ({ vigente: telaVigente, visao, usinas: telaUsinas, agressoras: telaAgressoras, usina: () => telaUsina(decodeURIComponent(parts.slice(2).join('/'))), analise, projecao, previsao, concessoes, validacao, duplicados: telaDuplicados, dados }[tab] || visao)(el);
  $('#btnImportar').onclick = () => $('#fileInput').click();
  $('#btnDossie').onclick = () => exportarDossie();
  const dd = $('#ddExport');
  const botaoDd = dd.firstElementChild;
  botaoDd.onclick = (e) => {
    e.stopPropagation();
    const aberto = dd.classList.toggle('open');
    botaoDd.setAttribute('aria-expanded', String(aberto));
    if (aberto) $('[data-exp]', dd)?.focus();
  };
  dd.onkeydown = (e) => {
    const itens = $$('[data-exp]', dd);
    const i = itens.indexOf(document.activeElement);
    if (e.key === 'Escape') { fecharMenus(); botaoDd.focus(); }
    else if (e.key === 'ArrowDown' && dd.classList.contains('open')) { e.preventDefault(); itens[(i + 1) % itens.length].focus(); }
    else if (e.key === 'ArrowUp' && dd.classList.contains('open')) { e.preventDefault(); itens[(i - 1 + itens.length) % itens.length].focus(); }
  };
  $$('[data-exp]', dd).forEach((b) => (b.onclick = () => { fecharMenus(); exportar(b.dataset.exp); }));
}
function fecharMenus() {
  $$('.dropdown.open').forEach((d) => { d.classList.remove('open'); d.firstElementChild?.setAttribute('aria-expanded', 'false'); });
}
document.addEventListener('click', fecharMenus);

const METODO_PREV = { perfil_estimado: 'Estimada × performance', mesmo_mes_ano_anterior: 'Mesmo mês do ano anterior', indice_sazonal: 'Índice sazonal', sem_dados: 'Sem histórico' };
/** Previsão de injeção por usina (vem do servidor: histórico da base + sazonalidade). */
function previsao(el) {
  const lista = state.fonte === 'base' ? state.banco?.previsao || [] : [];
  if (!lista.length) {
    el.innerHTML = `<div class="card"><div class="card-b"><p>A previsão usa o histórico de injeção guardado da base (até 24 meses) e aparece assim que houver dados coletados.</p>
      <p class="note">Com dados fictícios a projeção de saldo usa a média em todos os meses.</p></div></div>`;
    return;
  }
  const meses = lista[0].meses.map((m) => m.competencia);
  const tot = meses.map((_, k) => lista.reduce((a, u) => [a[0] + (u.meses[k]?.previstaKwh || 0), a[1] + (u.meses[k]?.p10Kwh || 0), a[2] + (u.meses[k]?.p90Kwh || 0), a[3] + (u.meses[k]?.estimadaKwh || 0)], [0, 0, 0, 0]));
  const mwh = (v) => nf0.format(Math.round(v / 1000));
  const max = Math.max(...tot.map((t) => t[2]), 1);
  const alertas = lista.flatMap((u) => u.alertas.map((a) => [u.nome, a]));
  el.innerHTML = `
    <div class="kpis">${tot.map((t, k) => `<div class="card kpi"><div class="lbl">${compBR(meses[k])}</div><div class="val">${mwh(t[0])} <small>MWh</small></div><div class="from">faixa ${mwh(t[1])}–${mwh(t[2])}${t[3] ? ` · estimada ${mwh(t[3])}` : ''}</div></div>`).join('')}</div>
    <div class="card"><div class="card-h"><h2>Injeção prevista · todas as usinas</h2><span class="hint">barra = previsão; traço = faixa de 80% (p10–p90)</span></div><div class="card-b">
      <div class="prev-barras" role="img" aria-label="Injeção prevista por mês">${tot.map((t, k) => `<div class="pb" title="${compBR(meses[k])}: ${mwh(t[0])} MWh (${mwh(t[1])}–${mwh(t[2])})">
        <div class="pb-area"><span class="pb-faixa" style="bottom:${(t[1] / max) * 100}%;height:${((t[2] - t[1]) / max) * 100}%"></span><span class="pb-bar" style="height:${(t[0] / max) * 100}%"></span></div>
        <b>${mwh(t[0])}</b><small>${compBR(meses[k])}</small></div>`).join('')}</div>
    </div></div>
    <div class="card"><div class="card-h"><h2>Por usina (MWh)</h2><span class="hint">a projeção de saldo já usa estes valores mês a mês</span></div><div class="card-b"><div class="grid-wrap"><table class="grid">
      <thead><tr><th>Usina</th><th>Método</th><th class="num">Performance</th><th class="num">Meses</th>${meses.map((m) => `<th class="num">${compBR(m)}</th>`).join('')}</tr></thead>
      <tbody>${lista.map((u) => `<tr><td>${esc(u.nome)}</td><td>${esc(METODO_PREV[u.metodo] || u.metodo)}</td><td class="num">${u.fatorPerformance == null ? '—' : pct(u.fatorPerformance)}</td><td class="num">${u.mesesUsados}</td>
        ${u.meses.map((m) => `<td class="num" title="faixa ${mwh(m.p10Kwh)}–${mwh(m.p90Kwh)} MWh">${mwh(m.previstaKwh)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div></div></div>
    ${alertas.length ? `<div class="card"><div class="card-h"><h2>Alertas da previsão</h2></div><div class="card-b"><ul class="note">${alertas.map(([n, a]) => `<li><b>${esc(n)}</b>: ${esc(a)}</li>`).join('')}</ul></div></div>` : ''}
    <p class="note">Método: estimada da base × performance mediana dos últimos 12 meses (sem meses fora da curva); sem estimada, mesmo mês do ano anterior com tendência; sem histórico, índice sazonal. Mês zerado seguido de mês acumulado é dividido entre os dois. É estimativa, não garantia.</p>`;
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
function kpi(lbl, val, from, delta, cls = '') {
  return `<div class="card kpi ${cls}"><div class="lbl">${lbl}</div><div class="val">${val}</div>${from ? `<div class="from">${from}</div>` : ''}${delta ? `<div class="delta ${delta.c}">${delta.t}</div>` : ''}</div>`;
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
  const max = niceMax(Math.max(1, ...a, ...b));
  const ticks = 4;
  const x0 = (i) => m.l + (iw / labels.length) * i;
  const gw = iw / labels.length;
  const bw = Math.min(26, (gw - 18) / 2);
  const y = (v) => m.t + ih - (v / max) * ih;
  const bar = (x, v, cor, i, s) => {
    const h = Math.max(0, (v / max) * ih), r = Math.min(4, h);
    const yy = m.t + ih - h;
    return `<path data-i="${i}" data-s="${s}" fill="${cor}" d="M${x},${m.t + ih} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + bw - r} Q${x + bw},${yy} ${x + bw},${yy + r} V${m.t + ih} Z"/>`;
  };
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.titulo || '')}"><g class="axis">`;
  for (let k = 0; k <= ticks; k++) {
    const v = (max / ticks) * k;
    svg += `<line class="${k ? 'grid-line' : 'baseline'}" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${nf0.format(v / (opts.div || 1))}</text>`;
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
  <details class="tableview"><summary>Ver tabela</summary><table class="grid"><thead><tr><th>Mês</th><th class="num">${opts.na || 'Atual'}</th><th class="num">${opts.nb || 'Novo'}</th></tr></thead><tbody>${labels.map((l, i) => `<tr><td>${l}</td><td class="num">${nf1.format(a[i] / (opts.div || 1))}</td><td class="num">${nf1.format(b[i] / (opts.div || 1))}</td></tr>`).join('')}</tbody></table></details>`;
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
function niceMax(v) {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const f of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (f * p >= v) return f * p;
  return 10 * p;
}

// ---------------------------------------------------------------- telas
const NOME_METODO = { classico: 'Fórmula clássica (padrão ALFA)', otimizado: 'Otimizado (water-filling)' };
/** Os dois métodos com os mesmos dados: eficiência, saldo parado, consumo descoberto e crédito convertido. */
function cardComparacao(r) {
  if (!state.alt) return '';
  const a = { metodo: r.params.metodo, kpis: r.kpis }, b = state.alt;
  const [cl, ot] = a.metodo === 'classico' ? [a, b] : [b, a];
  const mwhC = (v) => nf0.format(Math.round(v / 1000));
  const linhas = [
    ['Eficiência do crédito', (k) => pct(k.eficienciaNova), (k) => k.eficienciaNova, 1],
    [`Saldo parado em ${r.params.horizonteMeses} meses (MWh)`, (k) => mwhC(k.saldoFimUniversoNovoKwh), (k) => k.saldoFimUniversoNovoKwh, -1],
    ['Consumo sem crédito (MWh)', (k) => mwhC(k.descobertoNovoKwh), (k) => k.descobertoNovoKwh, -1],
    ['Crédito parado → desconto', (k) => brl.format(k.saldoConvertidoRs), (k) => k.saldoConvertidoRs, 1],
  ];
  const ganho = (ot.kpis.eficienciaNova - cl.kpis.eficienciaNova) * 100;
  const melhor = (f, dir) => { const d = (f(ot.kpis) - f(cl.kpis)) * dir; return d > 1e-9 ? 'ot' : d < -1e-9 ? 'cl' : ''; };
  const difSaldo = cl.kpis.saldoFimUniversoNovoKwh - ot.kpis.saldoFimUniversoNovoKwh;
  const difDesc = cl.kpis.descobertoNovoKwh - ot.kpis.descobertoNovoKwh;
  const leitura = Math.abs(ganho) < 0.05
    ? (Math.abs(difSaldo) < 500 && Math.abs(difDesc) < 500
      ? 'Os dois métodos dão o mesmo resultado nestes dados.'
      : `Mesma eficiência nos dois. Diferença no detalhe: ${Math.abs(difDesc) >= 500 ? `${mwhC(Math.abs(difDesc))} MWh de consumo sem crédito a ${difDesc > 0 ? 'menos no otimizado' : 'menos na fórmula clássica'}` : `${mwhC(Math.abs(difSaldo))} MWh de saldo parado a ${difSaldo > 0 ? 'menos no otimizado' : 'menos na fórmula clássica'}`}.`)
    : ganho > 0
      ? `O otimizado aproveita ${nf1.format(ganho)} p.p. a mais do crédito gerado, com as mesmas UCs, ações e regras ALFA. A fórmula clássica continua o padrão da planilha.`
      : `A fórmula clássica aproveita ${nf1.format(-ganho)} p.p. a mais nestes dados.`;
  const outro = state.alt.metodo;
  return `<div class="card comp"><div class="card-h"><h2>Comparação de métodos</h2><span class="hint">mesmos dados, mesmas regras; muda só o cálculo do percentual</span>
    <button class="btn sm right" id="btnTrocaMetodo" data-m="${outro}">Usar ${outro === 'otimizado' ? 'o otimizado' : 'a fórmula clássica'}</button></div>
    <div class="card-b"><div class="grid-wrap"><table class="grid"><thead><tr><th></th><th class="num" style="white-space:normal">${NOME_METODO.classico}${a.metodo === 'classico' ? ' · em uso' : ''}</th><th class="num" style="white-space:normal">${NOME_METODO.otimizado}${a.metodo === 'otimizado' ? ' · em uso' : ''}</th></tr></thead>
    <tbody>${linhas.map(([n, fmt, f, dir]) => { const m = melhor(f, dir); return `<tr><td style="white-space:normal;min-width:130px">${n}</td><td class="num ${m === 'cl' ? 'melhor' : ''}">${fmt(cl.kpis)}</td><td class="num ${m === 'ot' ? 'melhor' : ''}">${fmt(ot.kpis)}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="note">${leitura}</p></div></div>`;
}
/** Cenário Estável × regra ALFA, comparados em R$ no consumo real dos últimos meses (backtest do motor). */
function cardEstavel(r) {
  const e = state.est;
  if (!e) return '';
  const bt = e.tim.backtest, be = e.estavel.backtest;
  const fim = state.banco?.competenciaDados || state.entrada.competencia;
  const [a, m] = fim.split('-').map(Number);
  const ini = new Date(Date.UTC(a, m - bt.meses, 1));
  const periodo = `${String(ini.getUTCMonth() + 1).padStart(2, '0')}/${ini.getUTCFullYear()} a ${compBR(fim)}`;
  const mwhC = (v) => nf1.format(v / 1000);
  const col = (c, k, n) => ({ c, k, n });
  const cols = [col(bt.atual, null, 'Rateio atual (base)'), col(bt.novo, e.tim.kpis, `Novo · regra ALFA${e.emUso ? '' : ' · em uso'}`), col(be.novo, e.estavel.kpis, `Novo · Estável${e.emUso ? ' · em uso' : ''}`)];
  const linhas = [
    ['Crédito convertido em desconto no mês (R$/mês)', (x) => brl.format(x.c.economiaRsMes), (x) => x.c.economiaRsMes, 1],
    ['Pior mês do período (R$)', (x) => brl.format(x.c.economiaRsPiorMes), (x) => x.c.economiaRsPiorMes, 1],
    ['Crédito que sobrou e virou saldo (MWh/mês)', (x) => mwhC(x.c.sobraKwhMes), (x) => x.c.sobraKwhMes, -1],
    ['Crédito em UCs de consumo estável', (x) => pct(x.c.creditoEmEstaveis), (x) => x.c.creditoEmEstaveis, 1],
    ['Carga dos contratos', (x) => pct(x.k ? x.k.cargaNova : r.kpis.cargaAtual), null, 0],
    ['UCs incluídas', (x) => (x.k ? nf0.format(x.k.incluidas) : '—'), null, 0],
  ];
  const melhorIdx = (f, dir) => {
    if (!f || !dir) return -1;
    const v = cols.map(f);
    const best = dir > 0 ? Math.max(...v) : Math.min(...v);
    return v.filter((x) => Math.abs(x - best) < 1e-6).length === v.length ? -1 : v.findIndex((x) => Math.abs(x - best) < 1e-6);
  };
  const dif = be.novo.economiaRsMes - bt.novo.economiaRsMes;
  const leitura = Math.abs(dif) < 1
    ? 'Nos dados do período, o cenário Estável e a regra ALFA dão o mesmo resultado: as UCs que completam a carga são as mesmas.'
    : dif > 0
      ? `No consumo real de ${periodo}, o Estável converteria ${brl.format(dif)}/mês a mais em desconto (${brl.format(dif * bt.meses)} no período) que a regra ALFA, com as mesmas regras e a mesma carga mínima: muda só a ordem de escolha das UCs que completam a carga (as de consumo estável primeiro).`
      : `No consumo real de ${periodo}, a regra ALFA converte ${brl.format(-dif)}/mês a mais que o Estável: mantenha a regra ALFA.`;
  return `<div class="card comp"><div class="card-h"><h2>Cenário Estável · comparação em R$</h2><span class="hint">rateio aplicado ao consumo real de ${periodo} · ${nf0.format(bt.ucsEstaveis)} de ${nf0.format(bt.ucsComHistorico)} UCs com consumo estável (variação ≤ ${pct(r.params.cvEstavel)})</span>
    <button class="btn sm right" id="btnEstavel" data-v="${e.emUso ? '0' : '1'}">${e.emUso ? 'Voltar à regra ALFA' : 'Usar o cenário Estável'}</button></div>
    <div class="card-b"><div class="table-wrap"><table class="grid"><thead><tr><th></th>${cols.map((c) => `<th class="num">${c.n}</th>`).join('')}</tr></thead>
    <tbody>${linhas.map(([n, fmt, f, dir]) => { const b = melhorIdx(f, dir); return `<tr><td style="white-space:normal;min-width:150px">${n}</td>${cols.map((c, i) => `<td class="num ${i === b ? 'melhor' : ''}">${fmt(c)}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div>
    <p class="note">${leitura} Valores estimados: crédito do mês (rateio × injetada média da usina) compensado no consumo do próprio mês, pela tarifa de cada UC.</p></div></div>`;
}
/** Parecer executivo: manchete, 4 números que decidem e recomendações em ordem de impacto. */
function cardParecer(r) {
  const pe = parecerExecutivo(r, curvaAgressoras(r, state.alt?.res || null));
  const PRIO = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
  return `<section class="card parecer" aria-labelledby="parecerTit">
    <div class="parecer-topo"><span class="parecer-rot">Parecer executivo · ${compBR(r.competencia)}</span><h2 id="parecerTit">${esc(pe.manchete)}</h2></div>
    <div class="parecer-kpis">${pe.kpis.map((x) => `<div class="pk ${x.tom}"><span class="pk-rot">${esc(x.rotulo)}</span><b class="pk-val">${esc(x.valor)}${x.unidade ? `<small>${esc(x.unidade)}</small>` : ''}</b><span class="pk-apoio">${esc(x.apoio)}</span></div>`).join('')}</div>
    <div class="parecer-recs"><h3>Próximas ações</h3>
      <ol>${pe.recomendacoes.map((x) => `<li class="rec ${x.prioridade}"><span class="rec-prio">${PRIO[x.prioridade]}</span><div class="rec-txt"><a href="#/rateio/${x.aba}"><b>${esc(x.titulo)}</b></a><span>${esc(x.detalhe)}</span></div><span class="rec-imp">${esc(x.impacto)}</span></li>`).join('') || '<li class="rec baixa"><div class="rec-txt"><b>Nada pendente</b></div></li>'}</ol></div>
  </section>`;
}
function visao(el) {
  const r = state.res, k = r.kpis, p = r.params;
  const tot = r.projecoes.find((x) => x.escopo === 'TOTAL');
  const nErr = r.validacoes.filter((v) => v.severidade === 'erro').length;
  const nAl = r.validacoes.filter((v) => v.severidade === 'alerta').length;
  const dEf = k.eficienciaNova - k.eficienciaAtual;
  const alertas = [
    ...r.validacoes.filter((v) => v.severidade === 'erro').map((v) => ({ c: 'err', t: v.descricao, d: v.detalhe })),
    ...r.usinas.flatMap((u) => u.alertas.filter((a) => !a.startsWith('Rateio atual')).map((a) => ({ c: '', t: u.nome, d: a }))),
    ...r.validacoes.filter((v) => v.severidade === 'alerta' && !['V11', 'V12'].includes(v.codigo)).map((v) => ({ c: '', t: v.descricao, d: v.detalhe })),
  ];
  el.innerHTML = `
  ${cardParecer(r)}
  <h2 class="secao-tit">Indicadores</h2>
  <div class="kpis">
    ${kpi('Carga dos contratos', pct(k.cargaNova), `atual ${pct(k.cargaAtual)} · mínimo ${pct(p.cargaMinima)}`, k.usinasAbaixoCarga ? { c: 'down', t: `${k.usinasAbaixoCarga} usina(s) abaixo do mínimo` } : { c: 'up', t: 'todas as usinas ≥ mínimo' }, 'accent')}
    ${kpi('Eficiência do crédito', pct(k.eficienciaNova), `atual ${pct(k.eficienciaAtual)} · crédito compensado ÷ gerado`, { c: dEf >= 0 ? 'up' : 'down', t: `${dEf >= 0 ? '+' : ''}${nf1.format(dEf * 100)} p.p.` }, 'accent')}
    ${kpi(`Saldo total em ${p.horizonteMeses} meses`, `${mwh(k.saldoFimUniversoNovoKwh)} <small>MWh</small>`, `atual ${mwh(k.saldoFimUniversoAtualKwh)} MWh · hoje ${mwh(k.saldoAtualKwh)} MWh · mesmo universo de UCs`, { c: k.saldoFimUniversoNovoKwh <= k.saldoFimUniversoAtualKwh ? 'up' : 'down', t: `${mwh(Math.abs(k.saldoFimUniversoAtualKwh - k.saldoFimUniversoNovoKwh))} MWh de crédito parado ${k.saldoFimUniversoNovoKwh <= k.saldoFimUniversoAtualKwh ? 'a menos' : 'a mais'}` })}
    ${kpi('Crédito parado → desconto', brl.format(k.saldoConvertidoRs), `saldo usado em ${p.horizonteMeses} meses em vez de ficar parado (tarifa por UC; a implausível da base vale a mediana da distribuidora)`, { c: '', t: `<span class="muted">não é economia nova: antecipa o uso do saldo</span>` })}
    ${kpi('UCs no rateio', nf0.format(k.ucsNovo), `atual ${nf0.format(k.ucsAtual)}`, { c: '', t: `<span class="up">+${k.incluidas} incluir</span> · <span class="down">−${k.zeradas} zerar</span> · ${k.realocadas} transferidas` })}
    ${kpi('Validação', nErr ? `${nErr} <small>erro(s)</small>` : '✓ <small>pronto</small>', `${nAl} alerta(s) · ${r.validacoes.length} checagens`, nErr ? { c: 'down', t: 'corrigir antes de enviar' } : { c: 'up', t: 'apto para envio à distribuidora' })}
  </div>
  ${cardComparacao(r)}
  ${cardEstavel(r)}
  <div class="grid-2">
    <div class="card"><div class="card-h"><h2>Saldo de créditos em ${p.horizonteMeses} meses: rateio atual × novo rateio (MWh)</h2><span class="hint">UCs do rateio em cada cenário · ${mwh(k.saldoSaidaKwh)} MWh saem com as UCs retiradas</span></div><div class="card-b" id="chTotal"></div></div>
    <div class="card"><div class="card-h"><h2>Pontos de atenção</h2><span class="hint">${alertas.length}</span></div><div class="card-b alerts" style="max-height:330px;overflow:auto">${alertas.map((a) => `<div class="alert ${a.c}"><div><div class="t">${esc(a.t)}</div>${esc(a.d)}</div></div>`).join('') || '<div class="muted">Nenhum ponto de atenção.</div>'}</div></div>
  </div>
  <div class="card" style="margin-top:14px"><div class="card-h"><h2>Usinas</h2><span class="hint">barra laranja = carga nova · traço azul = carga atual · marca = mínimo ${pct(p.cargaMinima)}</span></div>
  <div class="table-wrap">${tabelaUsinas(r.usinas)}</div></div>`;
  barras($('#chTotal'), tot.pontos.map((x) => x.mes), tot.pontos.map((x) => x.saldoAtualKwh), tot.pontos.map((x) => x.saldoNovoKwh), { div: 1000, unidade: 'MWh', titulo: 'Saldo projetado' });
  bindUsinaRows(el);
  const bt = $('#btnTrocaMetodo', el);
  if (bt) bt.onclick = () => { state.entrada.params.metodo = bt.dataset.m; recalcular(bt.dataset.m === 'otimizado' ? 'Método otimizado' : 'Fórmula clássica'); };
  const be = $('#btnEstavel', el);
  if (be) be.onclick = () => { state.entrada.params = { ...state.entrada.params, prioridadeEstavel: be.dataset.v === '1' }; recalcular(be.dataset.v === '1' ? 'Cenário Estável' : 'Regra ALFA'); };
}
// ---------------------------------------------------------------- foto vigente (o rateio em vigor, como a base mostra)
/** Foto da base só vale com os dados da base na tela (importação de planilha não tem foto). */
const fotoVigente = () => (state.fonte === 'base' ? state.banco?.foto : null);
const chaveLinha = (usinaId, inst) => `${usinaId}|${String(inst).replace(/\D/g, '').replace(/^0+/, '')}`;
/** Ponte da foto da base para a sugestão: linhas que ficam de fora (0%) e UCs novas. */
function ponteVigente() {
  const f = fotoVigente(), r = state.res;
  if (!f || !r) return null;
  const dobase = state.entrada.ucs.filter((u) => u.usinaId != null);
  const naSugestao = new Set(r.linhas.map((l) => chaveLinha(l.usinaId, l.instalacao)));
  const fora = dobase.filter((u) => !naSugestao.has(chaveLinha(u.usinaId, u.instalacao)));
  const novas = r.linhas.filter((l) => l.motivo === 'novaSemSaldo').length;
  return { base: f.linhas, lidas: dobase.length, fora: fora.length, foraComSaldo: fora.filter((u) => Math.abs(u.saldoKwh) > 0).length, foraComRateio: fora.filter((u) => u.pctAtual > 0).length, novas, sugestao: r.linhas.length };
}
const ok = (b) => (b ? '<span class="pill ok">✓ confere</span>' : '<span class="pill erro">✕ não confere</span>');
function telaVigente(el) {
  const f = fotoVigente();
  if (!f) { el.innerHTML = '<div class="card"><div class="card-b"><p class="note">Sem foto da base guardada: clique em <b>Atualizar</b> ou em "Coletar agora" para ler a base.</p></div></div>'; return; }
  const b = state.banco, pt = ponteVigente();
  const fechaPonte = pt.base - pt.fora + pt.novas === pt.sugestao;
  const somaOk = f.porUsina.filter((u) => Math.abs(u.somaPct - 100) <= 0.05).length;
  el.innerHTML = `
  <div class="vig-faixa"><b>Rateio em vigor na base</b> · foto ${compBR(b.competenciaDados)}${b.atualizadoEm ? ` · lida em ${new Date(b.atualizadoEm).toLocaleString('pt-BR')}` : ''} · mesmos números do relatório <b>Unidade Rateio GD</b>, sem nenhum ajuste. As outras abas mostram a <b>sugestão</b> de rateio novo, que só vale depois de protocolada e aprovada pela distribuidora.</div>
  <div class="kpis">
    ${kpi('Usinas', nf0.format(f.usinas), 'com UCs no rateio da base')}
    ${kpi('Linhas (Unidade Rateio GD)', nf0.format(f.linhas), `${nf0.format(f.comRateio)} com percentual > 0`, null, 'accent')}
    ${kpi('UCs distintas', nf0.format(f.ucsDistintas), `${nf0.format(f.emMaisDeUmaUsina)} em mais de uma usina`)}
    ${kpi('Saldo de créditos', `${mwh(f.saldoAbsKwh ?? f.saldoKwh)} <small>MWh</small>`, f.negativos?.linhas ? `${nf0.format(Math.round(f.saldoAbsKwh))} kWh sem o sinal, igual ao "saldo absoluto" do export · ${nf0.format(f.negativos.linhas)} ${f.negativos.linhas === 1 ? 'linha negativa' : 'linhas negativas'} (${nf0.format(Math.round(-f.negativos.kwh))} kWh) com o sinal da distribuidora: são crédito e contam sem o sinal no rateio` : 'soma do saldo de todas as linhas')}
    ${kpi('Consumo compensável', `${mwh(f.compensavelKwhMes)} <small>MWh/mês</small>`, 'média da base, todas as linhas')}
  </div>
  <div class="grid-2">
    <div class="card"><div class="card-h"><h2>Conferência com a base</h2></div><div class="card-b">
      <table class="grid conf"><tbody>
        <tr><td>Linhas lidas da base = linhas usadas no cálculo</td><td class="num">${nf0.format(pt.base)} = ${nf0.format(pt.lidas)}</td><td>${ok(pt.base === pt.lidas)}</td></tr>
        ${f.negativos?.linhas ? `<tr><td>Saldo sem o sinal (export) = com o sinal + 2 × negativos</td><td class="num">${nf0.format(Math.round(f.saldoAbsKwh))} = ${nf0.format(Math.round(f.saldoKwh))} + ${nf0.format(Math.round(-2 * f.negativos.kwh))}</td><td>${ok(Math.abs(f.saldoAbsKwh - (f.saldoKwh - 2 * f.negativos.kwh)) < 1)}</td></tr>` : ''}
        <tr><td>Usinas com rateio somando 100% na base</td><td class="num">${somaOk} de ${f.usinas}</td><td>${somaOk === f.usinas ? ok(true) : `<span class="pill alerta" title="Soma diferente de 100% está assim no próprio base">⚠ ${f.usinas - somaOk} fora de 100%</span>`}</td></tr>
        <tr><td>Toda linha com rateio na base está na sugestão</td><td class="num">${nf0.format(pt.foraComRateio)} fora</td><td>${ok(pt.foraComRateio === 0)}</td></tr>
        <tr><td>Ponte base → sugestão fecha</td><td class="num">${nf0.format(pt.base)} − ${nf0.format(pt.fora)} + ${nf0.format(pt.novas)} = ${nf0.format(pt.sugestao)}</td><td>${ok(fechaPonte)}</td></tr>
      </tbody></table>
    </div></div>
    <div class="card"><div class="card-h"><h2>Da base para a sugestão</h2><span class="hint">linhas</span></div><div class="card-b">
      <div class="ponte">
        <div class="pz"><small>Na base hoje</small><b>${nf0.format(pt.base)}</b></div>
        <div class="pz menos"><small>Com 0% que ficam de fora</small><b>− ${nf0.format(pt.fora)}</b><span>${nf0.format(pt.foraComSaldo)} com saldo · ${nf0.format(pt.fora - pt.foraComSaldo)} sem saldo</span></div>
        <div class="pz mais"><small>UCs novas (base de faturas)</small><b>+ ${nf0.format(pt.novas)}</b></div>
        <div class="pz fim"><small>Na sugestão</small><b>${nf0.format(pt.sugestao)}</b>${fechaPonte ? '<span>✓ fecha</span>' : ''}</div>
      </div>
      <p class="note">Nenhuma UC com rateio na base sai da lista: as que zeram aparecem na sugestão com a ação "Zerar" e o motivo.</p>
    </div></div>
  </div>
  <div class="card" style="margin-top:14px"><div class="card-h"><h2>Usinas · rateio em vigor</h2><span class="hint">clique na usina para ver a sugestão dela</span></div>
  <div class="table-wrap"><table class="grid"><thead><tr><th>Usina</th><th>Distribuidora</th><th class="num">Linhas</th><th class="num">Com rateio</th><th class="num">Soma do rateio</th><th class="num">Saldo (MWh)</th><th class="num">Compensável (MWh/mês)</th></tr></thead><tbody>${f.porUsina
    .map((u) => `<tr class="clickable" data-usina="${esc(u.id)}"><td><b>${esc(u.nome)}</b></td><td>${esc(u.distribuidora)}</td><td class="num">${nf0.format(u.linhas)}</td><td class="num">${nf0.format(u.comRateio)}</td><td class="num">${Math.abs(u.somaPct - 100) <= 0.05 ? `<span class="pill ok">${pp(u.somaPct)}</span>` : `<span class="pill alerta">${pp(u.somaPct)}</span>`}</td><td class="num">${mwh((u.saldoAbsKwh ?? u.saldoKwh))}</td><td class="num">${mwh(u.compensavelKwhMes)}</td></tr>`)
    .join('')}</tbody><tfoot><tr><td><b>Total</b></td><td></td><td class="num"><b>${nf0.format(f.linhas)}</b></td><td class="num"><b>${nf0.format(f.comRateio)}</b></td><td></td><td class="num"><b>${mwh((f.saldoAbsKwh ?? f.saldoKwh))}</b></td><td class="num"><b>${mwh(f.compensavelKwhMes)}</b></td></tr></tfoot></table></div></div>`;
  bindUsinaRows(el);
}
// ---------------------------------------------------------------- usinas agressoras
const CLASSE_TXT = { A: 'A · prioridade', B: 'B · acompanhar', C: 'C · baixa' };
function curvaAbcSvg(itens) {
  const W = 640, H = 240, m = { t: 18, r: 14, b: 30, l: 46 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = itens.length;
  const x = (i) => m.l + (iw * (i + 1)) / n;
  const y = (v) => m.t + ih - v * ih;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Curva ABC: perda acumulada por usina"><g class="axis">`;
  for (const v of [0, 0.25, 0.5, 0.75, 1]) svg += `<line class="${v ? 'grid-line' : 'baseline'}" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v * 100}%</text>`;
  for (const [v, t] of [[0.8, 'A: até 80% da perda'], [0.95, 'B: até 95%']]) svg += `<line class="ref" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="ref-t" x="${m.l + 6}" y="${y(v) - 4}">${t}</text>`;
  svg += `<text x="${m.l + iw / 2}" y="${H - 6}" text-anchor="middle">usinas, da que mais custa para a que menos custa (${n})</text></g>`;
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
  const metodoTxt = (m) => (m === 'otimizado' ? 'otimizado (water-filling)' : 'fórmula clássica');
  el.innerHTML = `
    <div class="kpis">
      ${kpi('Perda evitável hoje', `${brl.format(total.perdaAtualRs)} <small>/mês</small>`, 'consumo pago à distribuidora enquanto sobra crédito na mesma usina')}
      ${kpi('Com o novo rateio', `${brl.format(total.perdaNovoRs)} <small>/mês</small>`, `método: ${metodoTxt(r.params.metodo)}`, total.perdaNovoRs < total.perdaAtualRs ? { c: 'up', t: `− ${brl.format(total.perdaAtualRs - total.perdaNovoRs)}/mês` } : null)}
      ${kpi('Economia do novo rateio', `${brl.format(total.recuperavelRs)} <small>/mês</small>`, `consumo sem crédito a menos na concessão, contando as UCs que saem · média dos ${r.params.horizonteMeses} meses projetados (parte é saldo acumulado sendo usado)`, total.recuperavelRs > 0 ? { c: 'up', t: 'caixa a menos pago à distribuidora' } : { c: 'down', t: 'sem economia neste método' })}
      ${kpi('Concentração', `${nA} <small>usina${nA === 1 ? '' : 's'}</small>`, `${pct(k.fracaoUsinas)} das usinas = ${pct(k.fracaoPerda)} da perda`)}
      ${kpi('Saldo ocioso (estoque)', brl.format(total.saldoOciosoRs), `${mwhm(total.saldoOciosoKwh)} MWh acima de ${r.params.saldoMesesMax ?? 12} meses de consumo`)}
    </div>
    ${c.metodoMelhor ? `<div class="card comp"><div class="card-b"><b>Mais economia com o método ${metodoTxt(c.metodoMelhor)}:</b> ${brl.format(total.recuperavelAltRs)}/mês, contra ${brl.format(total.recuperavelRs)}/mês do método em uso (mesma entrada, menos consumo pago sem crédito).
      <button class="btn sm right" id="btnMetodoAgr" data-m="${c.metodoMelhor}">Usar ${c.metodoMelhor === 'otimizado' ? 'o otimizado' : 'a fórmula clássica'}</button></div></div>` : ''}
    <div class="agr-grid">
      <div class="card"><div class="card-h"><h2>Curva ABC das agressoras</h2><span class="hint">% acumulado da perda</span></div><div class="card-b"><div class="chart" id="chAbc">${curvaAbcSvg(itens)}</div>
        <details class="tableview"><summary>Ver tabela</summary><table class="grid"><thead><tr><th>#</th><th>Usina</th><th class="num">Perda (R$/mês)</th><th class="num">Acumulado</th><th>Classe</th></tr></thead><tbody>${itens.map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.nome)}</td><td class="num">${brl.format(it.perdaAtualRs)}</td><td class="num">${pct(it.acumulado)}</td><td>${it.classe}</td></tr>`).join('')}</tbody></table></details></div></div>
      <div class="card"><div class="card-h"><h2>Maiores perdas: hoje × novo rateio</h2><span class="hint">R$/mês, ${top.length} usinas</span></div><div class="card-b">
        <div class="agr-barras" role="img" aria-label="Perda por usina, rateio atual e novo">${top.map((it) => `<div class="agr-l" title="${esc(it.nome)}: hoje ${brl.format(it.perdaAtualRs)} · novo ${brl.format(it.perdaNovoRs)}"><span class="agr-n">${esc(it.nome)}</span>
          <span class="agr-b"><i class="a" style="width:${(it.perdaAtualRs / maxTop) * 100}%"></i><i class="n" style="width:${(it.perdaNovoRs / maxTop) * 100}%"></i></span><b>${brl.format(it.perdaAtualRs)}</b></div>`).join('') || '<p class="note">Nenhuma usina com perda.</p>'}</div>
        <div class="legend"><span><i style="background:var(--series-atual)"></i>Rateio atual</span><span><i style="background:var(--series-novo)"></i>Novo rateio</span></div></div></div>
    </div>
    <div class="card" style="margin-top:14px"><div class="card-h"><h2>Usinas por perda e o que fazer</h2><span class="hint">regras ALFA: carga mínima ${pct(r.params.cargaMinima)} · performance mínima ${pct(r.params.performanceMinima)} · saldo até ${r.params.saldoMesesMax ?? 12} meses</span></div>
    <div class="table-wrap"><table class="grid agr-tab"><thead><tr><th>#</th><th>Usina</th><th>Classe</th><th class="num">Performance</th><th>Carga atual → nova</th><th class="num">Crédito parado (MWh/mês)</th><th class="num">Sem crédito (MWh/mês)</th><th class="num">Tarifa (R$/kWh)</th><th class="num">Perda evitável hoje</th><th class="num">Perda evitável nova</th><th class="num">Redução</th><th class="num">Acumulado</th></tr></thead>
    <tbody>${itens.map((it, i) => `<tr class="clickable" data-usina="${esc(it.id)}"><td>${i + 1}</td><td><b>${esc(it.nome)}</b><div class="note">${esc(it.distribuidora || 'sem distribuidora')}</div></td>
      <td><span class="pill cls${it.classe}">${CLASSE_TXT[it.classe]}</span></td>
      <td class="num ${it.performance < r.params.performanceMinima ? 'down' : ''}">${pct(it.performance)}</td>
      <td>${cargaBar(it.cargaAtual, it.cargaNova, r.params.cargaMinima)}<span class="note">${pct(it.cargaAtual)} → <b>${pct(it.cargaNova)}</b></span></td>
      <td class="num">${mwhm(it.sobraAtualKwh)} → ${mwhm(it.sobraNovoKwh)}</td><td class="num">${mwhm(it.descobertoAtualKwh)} → ${mwhm(it.descobertoNovoKwh)}</td>
      <td class="num">${nf2.format(it.tarifa)}${it.tarifaEstimada ? ' <span title="Sem tarifa nas UCs da usina: mediana das demais">*</span>' : it.ucsTarifaCorrigida ? ` <span title="${it.ucsTarifaCorrigida} UC(s) com tarifa implausível na base (média da base ${nf2.format(it.tarifabase)}): usamos a mediana da distribuidora">†</span>` : ''}</td>
      <td class="num">${brl.format(it.perdaAtualRs)}</td><td class="num">${brl.format(it.perdaNovoRs)}</td><td class="num ${it.recuperavelRs > 0 ? 'up' : it.recuperavelRs < 0 ? 'down' : ''}">${brl.format(it.recuperavelRs)}</td><td class="num">${pct(it.acumulado)}</td></tr>
      <tr class="agr-sub"><td></td><td colspan="11">${it.acoes.length ? `<ul class="agr-acoes">${it.acoes.map((a) => `<li>${esc(a.texto)}</li>`).join('')}</ul>` : '<span class="pill ok">✓ dentro das regras</span>'}</td></tr>`).join('')}</tbody></table></div></div>
    <p class="note">Perda evitável = consumo compensável pago à distribuidora no mês em que sobrou crédito na mesma usina (o menor dos dois) × tarifa média das UCs, média mensal da projeção de ${r.projecoes?.[0]?.pontos?.length || 6} meses do motor: é o que o rateio resolve. Economia = consumo sem crédito a menos com o novo rateio × tarifa, medido em cada concessão com todas as UCs (a UC zerada ou liberada continua consumindo, então não vira economia). Redução = perda evitável a menos na usina. O consumo sem crédito acima da sobra é falta de geração (${nf0.format(total.faltaGeracaoAtualKwh / 1000)} MWh/mês hoje; ação: cobrar a geradora ou buscar mais GD) e o crédito que sobra vira saldo da própria ALFA; nenhum dos dois entra na perda. É estimativa, não garantia. * tarifa estimada. † UC com tarifa fora da faixa plausível na base (R$ ${nf2.format(TARIFA_MIN)}–${nf2.format(TARIFA_MAX)}/kWh ou mais de ${TARIFA_FATOR}× a mediana da distribuidora): no cálculo vale a mediana da distribuidora${total.ucsTarifaCorrigida ? ` (${nf0.format(total.ucsTarifaCorrigida)} UCs nesta competência)` : ''}; nada muda na base.</p>`;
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
  if (bt) bt.onclick = () => { state.entrada.params.metodo = bt.dataset.m; recalcular(bt.dataset.m === 'otimizado' ? 'Método otimizado' : 'Fórmula clássica'); };
}
/** Selo da injeção: meses do período com a fatura da própria usina lida na base (só "validada" se todos). */
function seloInjecao(id) {
  const f = state.entrada?.usinas?.find((x) => String(x.id) === String(id))?.faturaUsina;
  if (!f) return '<span class="note">—</span>';
  if (!f.meses) return '<span class="pill erro" title="Sem fatura da usina lida na base: injeção estimada">✕ sem fatura</span>';
  if (f.meses >= f.periodo) return `<span class="pill ok" title="Fatura da usina lida em todos os meses do período">✓ ${f.meses}/${f.periodo}</span>`;
  return `<span class="pill alerta" title="Fatura da usina lida em ${f.meses} de ${f.periodo} meses; a média usa só os meses com fatura">⚠ ${f.meses}/${f.periodo}</span>`;
}
function tabelaUsinas(us) {
  const p = state.res.params;
  return `<table class="grid"><thead><tr><th>Usina</th><th>Distribuidora</th><th class="num">Contratada (MWh/mês)</th><th class="num">Injetada (MWh/mês)</th><th title="Meses com a fatura da usina lida na base / meses do período">Fatura da usina</th><th class="num">Performance</th><th>Carga atual → nova</th><th class="num">UCs</th><th class="num">Incluir</th><th class="num">Zerar</th><th class="num">Saldo (MWh)</th><th>Situação</th></tr></thead><tbody>${us
    .map((u) => `<tr class="clickable" data-usina="${esc(u.id)}"><td><b>${esc(u.nome)}</b></td><td>${esc(u.distribuidora)}</td><td class="num">${mwh(u.contratadaKwhMes)}</td><td class="num">${mwh(u.injetadaMediaKwh)}${u.injetadaProxy ? ' <span title="Sem fatura da usina: 100% da gerada">*</span>' : ''}</td><td>${seloInjecao(u.id)}</td><td class="num ${u.abaixoPerformance ? 'down' : ''}">${pct(u.performance)}</td><td>${cargaBar(u.cargaAtual, u.cargaNova, p.cargaMinima)}<span class="note">${pct(u.cargaAtual)} → <b>${pct(u.cargaNova)}</b></span></td><td class="num">${u.ucsAtual} → ${u.ucsNovo}</td><td class="num up">${u.incluidas || ''}</td><td class="num down">${u.zeradas || ''}</td><td class="num">${mwh(u.saldoNovoKwh)}</td><td>${u.alertas.filter((a) => !a.startsWith('Rateio atual')).length ? '<span class="pill alerta">⚠ atenção</span>' : '<span class="pill ok">✓ ok</span>'}</td></tr>`)
    .join('')}</tbody></table>`;
}
const bindUsinaRows = (el) => $$('tr[data-usina]', el).forEach((tr) => (tr.onclick = () => (location.hash = `#/rateio/usina/${encodeURIComponent(tr.dataset.usina)}`)));

function telaUsinas(el) {
  el.innerHTML = `<div class="card"><div class="card-h"><h2>Resumo por usina</h2><span class="hint">clique numa usina para abrir o resumo do rateio</span></div><div class="table-wrap">${tabelaUsinas(state.res.usinas)}</div></div>`;
  bindUsinaRows(el);
}

function telaUsina(id) {
  const el = $('#tab');
  const r = state.res, p = r.params;
  const u = r.usinas.find((x) => x.id === id);
  if (!u) return telaUsinas(el);
  const ls = r.linhas.filter((l) => l.usinaId === id);
  const conc = r.concessoes.find((c) => c.distribuidora === u.distribuidora);
  const proj = r.projecoes.find((x) => x.escopo === id);
  const ret = ls.filter((l) => l.acao === 'Zerar');
  const novas = ls.filter((l) => l.motivo === 'novaSemSaldo');
  const transf = ls.filter((l) => l.motivo === 'duplicidade' || l.motivo === 'liberadaPerformance' || l.motivo === 'transferidaExcedente' || l.motivo === 'realocada');
  const soma = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const row = (k, a, b) => `<span class="k">${k}</span><span class="v">${a}</span><span class="v">${b}</span>`;
  el.innerHTML = `
  <div class="page-head" style="margin-bottom:10px"><a class="btn sm" href="#/rateio/usinas">‹ Usinas</a><h1 style="font-size:17px">${esc(u.nome)}</h1><span class="sub">${esc(u.distribuidora)} · média ${esc(u.periodoMedia)}</span>
  <div class="actions"><button class="btn sm" id="verAnalise">Ver linhas na Análise do Rateio</button></div></div>
  ${u.alertas.length ? `<div class="alerts" style="margin-bottom:12px">${u.alertas.map((a) => `<div class="alert"><div>${esc(a)}</div></div>`).join('')}</div>` : ''}
  <div class="bloco">
    <div class="mini"><h3>Usina: geração × contrato</h3><div class="kv"><span></span><span class="h">kWh/mês</span><span class="h"></span>
      ${row('Contratada', kwh(u.contratadaKwhMes), '')}${row('Gerada (média)', kwh(u.geradaMediaKwh), pct(u.performance))}${row(u.injetadaProxy ? 'Injetada (proxy)' : 'Injetada (faturas)', kwh(u.injetadaMediaKwh), seloInjecao(u.id))}</div></div>
    <div class="mini"><h3>Consumo e carga</h3><div class="kv"><span></span><span class="h">Atual</span><span class="h">Novo</span>
      ${row('Compensável (kWh/mês)', kwh(u.compensavelAtualKwh), kwh(u.compensavelNovoKwh))}${row('Carga do contrato', pct(u.cargaAtual), pct(u.cargaNova))}${row('Total concessão', pct(conc.cargaAtual), pct(conc.cargaNova))}</div></div>
    <div class="mini"><h3>Saldo (kWh)</h3><div class="kv"><span></span><span class="h">Atual</span><span class="h">Novo</span>
      ${row('Saldo das UCs', kwh(u.saldoAtualKwh), kwh(u.saldoNovoKwh))}${row(`Em ${p.horizonteMeses} meses`, kwh(proj.pontos.at(-1).saldoAtualKwh), kwh(proj.pontos.at(-1).saldoNovoKwh))}${row('Total concessão', kwh(conc.saldoAtualKwh), kwh(conc.saldoAberturaNovoKwh))}</div></div>
    <div class="mini"><h3>Movimentação de UCs</h3><div class="kv"><span></span><span class="h">UCs</span><span class="h">MWh/mês</span>
      ${row('No rateio', `${u.ucsAtual} → ${u.ucsNovo}`, '')}${row('Incluídas', u.incluidas, mwh(soma(ls.filter((l) => l.acao === 'Incluir'), (l) => l.compensavelKwhMes)))}${row('Retiradas', ret.length, mwh(soma(ret, (l) => l.compensavelKwhMes)))}${row('Transferidas', transf.length, mwh(soma(transf, (l) => l.compensavelKwhMes)))}</div></div>
  </div>
  <div class="grid-2" style="margin-top:14px">
    <div class="card"><div class="card-h"><h2>Saldo das UCs da usina em ${p.horizonteMeses} meses (MWh)</h2></div><div class="card-b" id="chUsina"></div></div>
    <div class="card"><div class="card-h"><h2>Observações para o e-mail</h2><span class="hint">formato aprovado</span></div><div class="card-b" style="font-size:12.5px;line-height:1.6">${observacoes(u, ls, ret, novas, transf)}</div></div>
  </div>`;
  barras($('#chUsina'), proj.pontos.map((x) => x.mes), proj.pontos.map((x) => x.saldoAtualKwh), proj.pontos.map((x) => x.saldoNovoKwh), { div: 1000, unidade: 'MWh' });
  $('#verAnalise').onclick = () => { Object.assign(state.analise, { usina: id, acao: '', motivo: '', q: '', page: 0 }); location.hash = '#/rateio/analise'; };
}
function observacoes(u, ls, ret, novas, transf) {
  const soma = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const out = [];
  if (ret.length) {
    const motivos = [...new Set(ret.map((l) => (MOTIVO[l.motivo] ?? l.motivo).toLowerCase()))].join(', ');
    const s = soma(ret, (l) => l.saldoKwh);
    out.push(`<b>UCs Retiradas:</b> ${esc(motivos)}.<br>&nbsp;&nbsp;– ${ret.length} UCs, com ${mwh(soma(ret, (l) => l.compensavelKwhMes))} MWh/mês de consumo compensável e ${s > 0 ? mwh(s) + ' MWh de créditos' : 'sem saldo de créditos'}.`);
  }
  if (novas.length) out.push(`<b>UCs adicionadas:</b><br>&nbsp;&nbsp;– ${novas.length} novas UCs, com ${mwh(soma(novas, (l) => l.compensavelKwhMes))} MWh/mês de consumo compensável.`);
  const entr = ls.filter((l) => l.motivo === 'realocada');
  if (entr.length) out.push(`<b>UCs Transferidas, de outras usinas da concessão:</b><br>&nbsp;&nbsp;– ${entr.length} UCs, com ${mwh(soma(entr, (l) => l.compensavelKwhMes))} MWh/mês de energia compensável, sem saldo de créditos.`);
  const dup = ls.filter((l) => l.motivo === 'duplicidade');
  if (dup.length) out.push(`<b>UCs Transferidas, em duplicidade de alocação em usinas:</b><br>&nbsp;&nbsp;– ${dup.length} UCs, com ${mwh(soma(dup, (l) => l.compensavelKwhMes))} MWh/mês de energia compensável, ${esc(dup.map((l) => l.motivoTexto.replace('Atendida pela usina ', 'para ')).join('; '))}.`);
  out.push(`<b>Atendimento do contrato:</b><br>&nbsp;&nbsp;– Percentual de energia consumida pela contratada: ${pct(u.cargaAtual)} → ${pct(u.cargaNova)}.`);
  return out.join('<br><br>');
}

function analise(el) {
  const r = state.res, f = state.analise;
  const motivos = [...new Set(r.linhas.map((l) => l.motivo))];
  el.innerHTML = `<div class="card">
    <div class="filters">
      <label>Usina<select id="fUsina"><option value="">Todas</option>${r.usinas.map((u) => `<option value="${esc(u.id)}" ${f.usina === u.id ? 'selected' : ''}>${esc(u.nome)}</option>`).join('')}</select></label>
      <label>Ação<select id="fAcao"><option value="">Todas</option>${['Incluir', 'Manter', 'Zerar'].map((a) => `<option ${f.acao === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      <label>Motivo<select id="fMotivo"><option value="">Todos</option>${motivos.map((m) => `<option value="${m}" ${f.motivo === m ? 'selected' : ''}>${esc(MOTIVO[m] ?? m)}</option>`).join('')}</select></label>
      <label>Instalação ou apelido<input id="fQ" type="search" value="${esc(f.q)}" placeholder="Buscar"></label>
      <button class="btn sm" id="fLimpar">Limpar</button>
      <span class="note" style="margin-left:auto">L = uso mensal do próprio saldo · M = demanda de crédito novo · N = novo rateio</span>
    </div>
    <div class="table-wrap" id="gridWrap"></div>
    <div class="pager" id="pager"></div>
  </div>`;
  const set = (k) => (e) => { f[k] = e.target.value; f.page = 0; desenharGrid(); };
  $('#fUsina').onchange = set('usina'); $('#fAcao').onchange = set('acao'); $('#fMotivo').onchange = set('motivo'); let tBusca; $('#fQ').oninput = (e) => { clearTimeout(tBusca); tBusca = setTimeout(() => set('q')(e), 180); };
  $('#fLimpar').onclick = () => { Object.assign(f, { usina: '', acao: '', motivo: '', q: '', page: 0 }); analise(el); };
  desenharGrid();
}
const COLS = [
  ['usinaId', 'Usina', (l) => esc(nomeUsina(l.usinaId))],
  ['instalacao', 'Instalação', (l) => `<span class="mono">${esc(l.instalacao)}</span>`],
  ['apelido', 'Apelido', (l) => esc(l.apelido)],
  ['saldoKwh', 'Saldo (G) kWh', (l) => kwh(l.saldoKwh), 'num'],
  ['compensavelKwhMes', 'Compensável (H) kWh/mês', (l) => kwh(l.compensavelKwhMes), 'num'],
  ['mesesSaldo', 'Meses de saldo', (l) => (l.mesesSaldo ? nf1.format(l.mesesSaldo) : '–'), 'num'],
  ['usoSaldoKwh', 'L', (l) => kwh(l.usoSaldoKwh), 'num'],
  ['demandaKwh', 'M', (l) => kwh(l.demandaKwh), 'num'],
  ['pctAtual', 'Rateio atual', (l) => pp(l.pctAtual), 'num'],
  ['pctNovo', 'Novo rateio (N)', (l) => `<b>${pp(l.pctNovo)}</b>`, 'num'],
  ['delta', 'Δ p.p.', (l) => { const d = l.pctNovo - l.pctAtual; return `<span class="delta-pp ${d > 0.004 ? 'pos' : d < -0.004 ? 'neg' : ''}">${d > 0 ? '+' : ''}${nf2.format(d)}</span>`; }, 'num'],
  ['creditoNovoKwh', 'Crédito novo kWh/mês', (l) => kwh(l.creditoNovoKwh), 'num'],
  ['acao', 'Ação', (l) => pill(l.acao)],
  ['motivoTexto', 'Motivo', (l) => esc(l.motivoTexto), 'wrap'],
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
  $('#gridWrap').innerHTML = `<table class="grid"><thead><tr>${COLS.map(([k, n, , c]) => `<th class="sortable ${c === 'num' ? 'num' : ''}" data-k="${k}" tabindex="0" aria-sort="${f.sort === k ? (f.dir > 0 ? 'ascending' : 'descending') : 'none'}" title="Ordenar por ${esc(n)}">${n}${f.sort === k ? (f.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
  <tbody>${pg.map((l) => `<tr>${COLS.map(([, , fn, c]) => `<td class="${c || ''}">${fn(l)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${COLS.length}" class="muted">Nenhuma linha com esses filtros.</td></tr>`}</tbody>
  <tfoot><tr><td colspan="3">Total filtrado (${nf0.format(ls.length)} linhas)</td><td class="num">${kwh(sum('saldoKwh'))}</td><td class="num">${kwh(sum('compensavelKwhMes'))}</td><td></td><td class="num">${kwh(sum('usoSaldoKwh'))}</td><td class="num">${kwh(sum('demandaKwh'))}</td><td class="num">${f.usina ? pp(sum('pctAtual')) : ''}</td><td class="num">${f.usina ? pp(sum('pctNovo')) : ''}</td><td></td><td class="num">${kwh(sum('creditoNovoKwh'))}</td><td colspan="2"></td></tr></tfoot></table>`;
  $('#pager').innerHTML = `Mostrando ${ls.length ? f.page * f.size + 1 : 0}–${Math.min((f.page + 1) * f.size, ls.length)} de ${nf0.format(ls.length)}
    <div class="right"><select id="pgSize">${[25, 50, 100, 500].map((n) => `<option ${n === f.size ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <button class="btn sm" id="pgPrev" ${f.page ? '' : 'disabled'}>‹</button><span>${f.page + 1} / ${pages}</span><button class="btn sm" id="pgNext" ${f.page < pages - 1 ? '' : 'disabled'}>›</button>
    <button class="btn sm" id="pgExport">⇩ Excel (filtrado)</button></div>`;
  const ordenar = (th) => { const k = th.dataset.k; f.dir = f.sort === k ? -f.dir : 1; f.sort = k; desenharGrid(); $(`th.sortable[data-k="${k}"]`)?.focus(); };
  $$('th.sortable').forEach((th) => {
    th.onclick = () => ordenar(th);
    th.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ordenar(th); } };
  });
  $('#pgSize').onchange = (e) => { f.size = +e.target.value; f.page = 0; desenharGrid(); };
  $('#pgPrev').onclick = () => { f.page--; desenharGrid(); };
  $('#pgNext').onclick = () => { f.page++; desenharGrid(); };
  $('#pgExport').onclick = async () => { try { await precisaXLSX(); } catch (e) { toast(`Não foi possível exportar: ${e.message}`, 8000); return; } const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, folhaAnalise(ls), 'Análise do Rateio'); XLSX.writeFile(wb, `analise_rateio_${state.res.competencia}.xlsx`); };
}

function projecao(el) {
  const r = state.res;
  const opts = [['TOTAL', 'Todas as usinas'], ...r.concessoes.map((c) => [c.distribuidora, `Concessão ${c.distribuidora}`]), ...r.usinas.map((u) => [u.id, u.nome])];
  if (!r.projecoes.find((x) => x.escopo === state.escopo)) state.escopo = 'TOTAL';
  const pj = r.projecoes.find((x) => x.escopo === state.escopo);
  const s = (k) => pj.pontos.reduce((a, x) => a + x[k], 0);
  el.innerHTML = `<div class="card"><div class="card-h"><h2>Evolução do saldo de créditos em ${r.params.horizonteMeses} meses (${pj.pontos[0].mes} a ${pj.pontos.at(-1).mes}): rateio atual × novo rateio (MWh)</h2>
    <div class="right"><select id="escopo" class="btn">${opts.map(([v, n]) => `<option value="${esc(v)}" ${v === state.escopo ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div></div>
    <div class="card-b"><div class="grid-2"><div id="chProj"></div>
    <div class="stack"><div class="mini"><h3>Ponte do saldo</h3><div class="kv"><span></span><span class="h">Atual</span><span class="h">Novo</span>
      <span class="k">Saldo de abertura</span><span class="v">${mwh(pj.aberturaAtualKwh)}</span><span class="v">${mwh(pj.aberturaNovoKwh)}</span>
      <span class="k">Saldo em ${pj.pontos.at(-1).mes}</span><span class="v">${mwh(pj.pontos.at(-1).saldoAtualKwh)}</span><span class="v">${mwh(pj.pontos.at(-1).saldoNovoKwh)}</span>
      <span class="k">Crédito que sobra (vira saldo)</span><span class="v">${mwh(s('sobraAtualKwh'))}</span><span class="v">${mwh(s('sobraNovoKwh'))}</span>
      <span class="k">Consumo sem crédito</span><span class="v">${mwh(s('descobertoAtualKwh'))}</span><span class="v">${mwh(s('descobertoNovoKwh'))}</span></div><p class="note">MWh. Memorial por UC e mês: crédito novo = rateio × injetada; se o consumo compensável passa do crédito, usa o saldo; senão a sobra vira saldo. Créditos novos iguais nos dois cenários.</p></div></div></div></div></div>
  <div class="card" style="margin-top:14px"><div class="table-wrap"><table class="grid"><thead><tr><th>Mês</th><th class="num">Saldo atual (MWh)</th><th class="num">Saldo novo (MWh)</th><th class="num">Sobra atual</th><th class="num">Sobra novo</th><th class="num">Sem crédito atual</th><th class="num">Sem crédito novo</th></tr></thead><tbody>${pj.pontos.map((x) => `<tr><td>${x.mes}</td><td class="num">${mwh(x.saldoAtualKwh)}</td><td class="num"><b>${mwh(x.saldoNovoKwh)}</b></td><td class="num">${mwh(x.sobraAtualKwh)}</td><td class="num">${mwh(x.sobraNovoKwh)}</td><td class="num">${mwh(x.descobertoAtualKwh)}</td><td class="num">${mwh(x.descobertoNovoKwh)}</td></tr>`).join('')}</tbody></table></div></div>`;
  barras($('#chProj'), pj.pontos.map((x) => x.mes), pj.pontos.map((x) => x.saldoAtualKwh), pj.pontos.map((x) => x.saldoNovoKwh), { div: 1000, unidade: 'MWh' });
  $('#escopo').onchange = (e) => { state.escopo = e.target.value; projecao(el); };
}

function concessoes(el) {
  const r = state.res;
  el.innerHTML = `<div class="card"><div class="card-h"><h2>Totais por concessão</h2><span class="hint">UC em duas usinas conta uma vez</span></div><div class="table-wrap"><table class="grid"><thead><tr><th>Concessão</th><th class="num">Usinas</th><th class="num">Contratada (MWh/mês)</th><th class="num">Injetada (MWh/mês)</th><th>Carga atual → nova</th><th class="num">Saldo atual</th><th class="num">− Saídas</th><th class="num">+ Entradas</th><th class="num">= Abertura novo (MWh)</th><th class="num">UCs novas alocadas</th><th class="num">Novas disponíveis</th><th class="num">Liberadas sem destino</th></tr></thead><tbody>${r.concessoes
    .map((c) => `<tr><td><b>${esc(c.distribuidora)}</b></td><td class="num">${c.usinas}</td><td class="num">${mwh(c.contratadaKwhMes)}</td><td class="num">${mwh(c.injetadaKwhMes)}</td><td>${cargaBar(c.cargaAtual, c.cargaNova, r.params.cargaMinima)}<span class="note">${pct(c.cargaAtual)} → <b>${pct(c.cargaNova)}</b></span></td><td class="num">${mwh(c.saldoAtualKwh)}</td><td class="num">${mwh(c.saidasSaldoKwh)}</td><td class="num">${mwh(c.entradasSaldoKwh)}</td><td class="num"><b>${mwh(c.saldoAberturaNovoKwh)}</b></td><td class="num">${c.novasAlocadas}</td><td class="num">${c.novasDisponiveis - c.novasAlocadas}</td><td class="num">${c.liberadasSemDestino}</td></tr>`)
    .join('')}</tbody></table></div></div>
  <div class="card" style="margin-top:14px"><div class="card-h"><h2>UCs da base de faturas fora do rateio</h2><span class="hint">${r.novasNaoAlocadas.length} UCs: disponíveis para outros projetos ou recusadas pela regra</span></div><div class="table-wrap" style="max-height:420px"><table class="grid"><thead><tr><th>Instalação</th><th>Apelido</th><th>Distribuidora</th><th class="num">Compensável (kWh/mês)</th><th class="num">Saldo (kWh)</th><th>Situação</th></tr></thead><tbody>${r.novasNaoAlocadas
    .map((l) => `<tr><td class="mono">${esc(l.instalacao)}</td><td>${esc(l.apelido)}</td><td>${esc(l.distribuidora)}</td><td class="num">${kwh(l.compensavelKwhMes)}</td><td class="num">${kwh(l.saldoKwh)}</td><td>${esc(l.motivoTexto)}</td></tr>`)
    .join('')}</tbody></table></div></div>`;
}

function validacao(el) {
  const r = state.res;
  el.innerHTML = `<div class="card"><div class="card-h"><h2>Validação do lote</h2><span class="hint">critério de pronto: 0 erro; cada alerta explicado</span></div><div class="table-wrap"><table class="grid"><thead><tr><th>Código</th><th>Verificação</th><th>Resultado</th><th>Detalhe</th><th>Fundamento</th></tr></thead><tbody>${r.validacoes
    .map((v) => `<tr><td class="mono">${v.codigo}</td><td><b>${esc(v.descricao)}</b></td><td>${sevPill(v.severidade)}</td><td class="wrap">${esc(v.detalhe)}</td><td class="wrap note">${esc(v.fonte)}</td></tr>`)
    .join('')}</tbody></table></div></div>
  <p class="note" style="margin-top:10px">Fundamentos regulatórios extraídos das normas (Lei 14.300/2022 e REN ANEEL 1.000/2021 com a REN 1.059/2023); conferir no texto integral antes de usar em contestação.</p>`;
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
  const hist = new Map((state.duplicados?.abertas || []).map((d) => [d.chave, d]));
  const corrigidas = state.duplicados?.corrigidas || [];
  const data = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
  const fica = (d) => {
    const l = r.linhas.find((x) => chaveDup(x.instalacao) === d.chave && x.pctNovo > 0);
    return l ? esc(r.usinas.find((u) => u.id === l.usinaId)?.nome || l.usinaId) : '<span class="note">nenhuma (zerada por critério)</span>';
  };
  const usinasTxt = (us) => us.map((u) => `${esc(u.nome)} <span class="note">(${nf2.format(u.pct)}%)</span>`).join('<br>');
  el.innerHTML = `
    <div class="card"><div class="card-h"><h2>Abertas · corrigir na base</h2><span class="hint">${lista.length} UC(s) com rateio em mais de uma usina na foto de ${compBR(r.competencia)}</span></div>
    ${lista.length ? `<div class="table-wrap" style="max-height:520px"><table class="grid"><thead><tr><th>Instalação</th><th>Usinas na base (% atual)</th><th>Fica no novo rateio</th><th>Aberta desde</th><th>Situação</th></tr></thead><tbody>${lista
      .map((d) => `<tr><td class="mono">${esc(d.instalacao)}</td><td class="wrap">${usinasTxt(d.usinas)}</td><td>${fica(d)}</td><td>${data(hist.get(d.chave)?.primeiraVez)}</td><td><span class="pill alerta">⚠ Corrigir na base</span></td></tr>`)
      .join('')}</tbody></table></div>` : '<div class="card-b"><p>Nenhuma UC com rateio em mais de uma usina nesta foto.</p></div>'}</div>
    <div class="card" style="margin-top:14px"><div class="card-h"><h2>Corrigidas</h2><span class="hint">sumiram da foto da base nos últimos 90 dias</span></div>
    ${corrigidas.length ? `<div class="table-wrap" style="max-height:420px"><table class="grid"><thead><tr><th>Instalação</th><th>Estava em</th><th>Aberta em</th><th>Corrigida em</th></tr></thead><tbody>${corrigidas
      .map((d) => `<tr><td class="mono">${esc(d.instalacao)}</td><td class="wrap">${usinasTxt(d.usinas)}</td><td>${data(d.primeiraVez)}</td><td><span class="pill ok">✓ ${data(d.corrigidaEm)}</span></td></tr>`)
      .join('')}</tbody></table></div>` : `<div class="card-b"><p class="note">${state.duplicados?.erro ? `Não foi possível ler o histórico: ${esc(state.duplicados.erro)}` : state.aferi ? 'Nenhuma correção registrada ainda. A rotina diária confere a foto da base e marca aqui o que foi corrigido.' : 'O histórico de correções aparece com os dados da base (admin da Aferi).'}</p></div>`}</div>
    <p class="note" style="margin-top:10px">A ferramenta só lê a base: aponta a duplicidade e acompanha a correção. No novo rateio a UC fica numa usina só (motivo "Atendida pela usina X").</p>`;
}

function dados(el) {
  const p = state.entrada.params;
  const campo = (k, lbl, step, ajuda, fator = 1) => `<label>${lbl}<input type="number" step="${step}" data-p="${k}" data-f="${fator}" value="${+(p[k] * fator).toFixed(4)}"><small>${ajuda}</small></label>`;
  el.innerHTML = `<div class="stack">
  ${state.aferi ? cardAferi() : ''}
  <div class="card"><div class="card-h"><h2>Método de cálculo do percentual</h2></div><div class="card-b metodo-box">
    <button class="metodo ${p.metodo === 'otimizado' ? 'sel' : ''}" data-m="otimizado"><b>Otimizado (water-filling)</b><span>Cobre a demanda M de cada UC. Se a usina injeta mais que a demanda, o excedente vai só para quem ainda tem consumo sem crédito (até H), em vez de virar saldo parado em UC já coberta.</span></button>
    <button class="metodo ${p.metodo === 'classico' ? 'sel' : ''}" data-m="classico"><b>Fórmula clássica (padrão ALFA)</b><span>N = M ÷ ΣM, com L = 30% do saldo quando a carga passa da oferta e M = H − L (ou 10% de H se L > H). Igual à aba Análise do Rateio.</span></button>
  </div></div>
  <div class="card"><div class="card-h"><h2>Parâmetros da metodologia</h2><button class="btn primary sm right" id="btnRecalc">Recalcular</button></div><div class="card-b form">
    ${campo('cargaMinima', 'Carga mínima (% do contrato)', 1, 'contrato bilateral: 90%', 100)}
    ${campo('cargaAlvoMax', 'Teto ao completar carga (%)', 1, 'UCs do pool entram até este teto', 100)}
    ${campo('performanceMinima', 'Performance mínima (%)', 1, 'abaixo disso a carga fica no mínimo', 100)}
    ${campo('saldoMesesMax', 'Zerar saldo acima de (meses)', 1, 'UC consome o próprio saldo')}
    ${campo('usoSaldoMensal', 'Uso mensal do saldo, L (%)', 1, '30% do saldo por mês', 100)}
    ${campo('pisoDemanda', 'Piso da demanda, M (% de H)', 1, '10% de H quando L > H', 100)}
    ${campo('pctMinimo', 'Rateio mínimo (p.p.)', 0.01, 'quem fica nunca tem 0,00%')}
    ${campo('horizonteMeses', 'Horizonte da projeção (meses)', 1, 'cenário atual × novo')}
    ${campo('validadeCreditoMeses', 'Validade do crédito (meses)', 1, 'Lei 14.300/2022: 60 meses')}
  </div></div>
  <div class="card"><div class="card-h"><h2>Dados do ciclo</h2><span class="hint">fonte única: export da base + base de faturas + tabela de contratos</span></div><div class="card-b stack">
    <div class="drop" id="drop"><b>Arraste o arquivo aqui</b> ou <a href="#" id="pick">escolha no computador</a><br><span class="note">Excel com as abas <b>Usinas</b> e <b>UCs</b> (baixe o modelo abaixo) ou JSON do contrato de dados. Processado no navegador: nada é enviado para servidor.</span></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="btnModelo">⇩ Baixar modelo de importação (Excel)</button><button class="btn" id="btnDemo">↻ Recarregar dados fictícios</button><label class="note" style="display:flex;align-items:center;gap:6px">semente <input type="number" id="seed" value="${state.seed}" style="width:70px" class="btn sm"></label></div>
    <p class="note">Abas do modelo. <b>Usinas</b>: id, nome, distribuidora, contratada (kWh/mês), gerada média, injetada média (vazio = sem fatura → proxy), período da média, potência kW, modalidade, CNPJ raiz. <b>UCs</b>: instalação, apelido, usina (id; vazio = UC nova da base de faturas), rateio atual (%), saldo, consumo compensável (kWh/mês), distribuidora, ativa, tem fatura, tarifa, fixa zero, CNPJ raiz. Uma linha por UC e usina: UC em duas usinas aparece duas vezes.</p>
  </div></div></div>`;
  $$('.metodo', el).forEach((b) => (b.onclick = () => { state.entrada.params.metodo = b.dataset.m; recalcular(b.dataset.m === 'otimizado' ? 'Método otimizado' : 'Fórmula clássica'); }));
  $('#btnRecalc').onclick = () => {
    $$('[data-p]', el).forEach((i) => (state.entrada.params[i.dataset.p] = +i.value / +i.dataset.f));
    state.entrada.params.horizonteMeses = Math.max(1, Math.min(24, Math.round(state.entrada.params.horizonteMeses)));
    recalcular('Parâmetros aplicados');
  };
  $('#btnDemo').onclick = () => { state.seed = +$('#seed').value || 7; carregarDemo(); recalcular('Dados fictícios recarregados'); };
  $('#btnModelo').onclick = baixarModelo;
  if (state.aferi) ligarCardAferi(el);
  $('#pick').onclick = (e) => { e.preventDefault(); $('#fileInput').click(); };
  const d = $('#drop');
  d.ondragover = (e) => { e.preventDefault(); d.classList.add('over'); };
  d.ondragleave = () => d.classList.remove('over');
  d.ondrop = (e) => { e.preventDefault(); d.classList.remove('over'); if (e.dataTransfer.files[0]) importar(e.dataTransfer.files[0]); };
}

// ---------------------------------------------------------------- importação
const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ALIAS_USINA = {
  id: ['id', 'id usina', 'usina id', 'codigo'], nome: ['nome', 'usina', 'nome usina'], distribuidora: ['distribuidora', 'concessao', 'area de concessao'],
  contratadaKwhMes: ['contratada', 'energia contratada', 'contratada kwh mes', 'contratada kwh'], geradaMediaKwh: ['gerada', 'gerada media', 'geracao media', 'gerada media kwh', 'geracao'],
  injetadaMediaKwh: ['injetada', 'injetada media', 'injecao media', 'injetada media kwh'], periodoMedia: ['periodo', 'periodo da media', 'periodo media'],
  potenciaKw: ['potencia', 'potencia kw'], modalidade: ['modalidade'], titularCnpjRaiz: ['cnpj', 'cnpj raiz', 'titular'], cliente: ['cliente', 'empresa'],
};
const ALIAS_UC = {
  instalacao: ['instalacao', 'n instalacao', 'numero instalacao', 'nr instalacao', 'uc'], apelido: ['apelido', 'nome'], usinaId: ['usina', 'id usina', 'usina id'],
  pctAtual: ['rateio', 'rateio atual', 'percentual', 'pct', 'pct rateio', 'rateio atual'], saldoKwh: ['saldo', 'saldo kwh', 'saldo de creditos'],
  compensavelKwhMes: ['compensavel', 'consumo compensavel', 'consumo compensavel kwh mes', 'compensavel kwh mes'], distribuidora: ['distribuidora'],
  ativa: ['ativa', 'status'], temFatura: ['tem fatura', 'fatura'], subgrupo: ['subgrupo'], tarifaRsKwh: ['tarifa', 'tarifa r kwh', 'tarifa rs kwh'],
  fixaZero: ['fixa zero', 'travada'], titularCnpjRaiz: ['cnpj', 'cnpj raiz', 'titular'],
};
function num(v) {
  if (typeof v === 'number') return v;
  if (v == null || v === '') return 0;
  let s = String(v).replace(/[^\d,.\-]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return +s || 0;
}
const bool = (v, d = true) => (v == null || v === '' ? d : !/^(n|nao|false|0|inativ|desativ)/.test(semAcento(v)));
function mapear(linhas, alias) {
  if (!linhas.length) return [];
  const cab = Object.keys(linhas[0]);
  const idx = {};
  for (const [campo, nomes] of Object.entries(alias)) { const h = cab.find((c) => nomes.includes(semAcento(c))); if (h) idx[campo] = h; }
  return linhas.map((l) => Object.fromEntries(Object.entries(idx).map(([k, h]) => [k, l[h]])));
}
async function importar(file) {
  try {
    let entrada;
    if (file.name.toLowerCase().endsWith('.json')) {
      entrada = JSON.parse(await file.text());
    } else {
      await precisaXLSX();
      const wb = XLSX.read(await file.arrayBuffer());
      const aba = (n) => wb.SheetNames.find((s) => semAcento(s).startsWith(n));
      if (!aba('usina') || !aba('uc')) throw new Error('o Excel precisa das abas "Usinas" e "UCs" (baixe o modelo em Parâmetros e dados)');
      const us = mapear(XLSX.utils.sheet_to_json(wb.Sheets[aba('usina')], { defval: '' }), ALIAS_USINA);
      const ucs = mapear(XLSX.utils.sheet_to_json(wb.Sheets[aba('uc')], { defval: '' }), ALIAS_UC);
      const usinas = us.filter((u) => u.id !== '' || u.nome).map((u) => ({
        id: String(u.id || u.nome), nome: String(u.nome || u.id), distribuidora: String(u.distribuidora || ''), cliente: String(u.cliente || ''),
        contratadaKwhMes: num(u.contratadaKwhMes), geradaMediaKwh: num(u.geradaMediaKwh), injetadaMediaKwh: num(u.injetadaMediaKwh),
        periodoMedia: String(u.periodoMedia || ''), potenciaKw: num(u.potenciaKw), modalidade: String(u.modalidade || ''), titularCnpjRaiz: String(u.titularCnpjRaiz || ''),
      }));
      const porNome = Object.fromEntries(usinas.map((u) => [semAcento(u.nome), u.id]));
      const ids = new Set(usinas.map((u) => u.id));
      let linhas = ucs.filter((u) => u.instalacao !== '' && u.instalacao != null).map((u) => {
        const ref = String(u.usinaId ?? '').trim();
        const usinaId = !ref ? null : ids.has(ref) ? ref : porNome[semAcento(ref)] || ref;
        return {
          instalacao: String(u.instalacao).trim(), apelido: String(u.apelido || ''), usinaId, pctAtual: num(u.pctAtual), saldoKwh: num(u.saldoKwh),
          compensavelKwhMes: num(u.compensavelKwhMes), distribuidora: String(u.distribuidora || ''), ativa: bool(u.ativa), temFatura: bool(u.temFatura),
          subgrupo: String(u.subgrupo || ''), tarifaRsKwh: num(u.tarifaRsKwh), fixaZero: bool(u.fixaZero, false), titularCnpjRaiz: String(u.titularCnpjRaiz || ''),
        };
      });
      // rateio em fração (0–1)? converte para p.p.
      for (const id of ids) {
        const g = linhas.filter((l) => l.usinaId === id);
        const s = g.reduce((a, l) => a + l.pctAtual, 0);
        if (g.length && s > 0 && s <= 1.0001) g.forEach((l) => (l.pctAtual *= 100));
      }
      entrada = { competencia: state.entrada.competencia, usinas, ucs: linhas, params: state.entrada.params };
    }
    if (!entrada.usinas?.length) throw new Error('nenhuma usina encontrada');
    entrada.params = { ...state.entrada.params, ...(entrada.params || {}) };
    state.entrada = entrada;
    state.fonte = file.name;
    state.analise = { ...state.analise, usina: '', page: 0 };
    recalcular(`${file.name}: ${entrada.usinas.length} usinas, ${entrada.ucs.length} linhas de UC`);
    location.hash = '#/rateio/visao';
  } catch (err) {
    toast('Não foi possível importar: ' + err.message, 6000);
  }
}
$('#fileInput').onchange = (e) => { if (e.target.files[0]) importar(e.target.files[0]); e.target.value = ''; };

// ---------------------------------------------------------------- exportação
function folhaAnalise(ls) {
  const rows = ls.map((l) => ({
    Usina: nomeUsina(l.usinaId), Instalação: l.instalacao, Apelido: l.apelido, 'Saldo (G) kWh': Math.round(l.saldoKwh), 'Compensável (H) kWh/mês': Math.round(l.compensavelKwhMes),
    'Meses de saldo': +l.mesesSaldo.toFixed(1), 'L kWh': Math.round(l.usoSaldoKwh), 'M kWh': Math.round(l.demandaKwh), 'Rateio atual %': l.pctAtual, 'Novo rateio (N) %': l.pctNovo,
    'Δ p.p.': +(l.pctNovo - l.pctAtual).toFixed(2), 'Crédito novo kWh/mês': Math.round(l.creditoNovoKwh), Ação: l.acao, Motivo: l.motivoTexto,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: 13 } }) };
  ws['!cols'] = [28, 18, 16, 12, 14, 10, 10, 10, 11, 12, 9, 12, 9, 60].map((w) => ({ wch: w }));
  return ws;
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
  const bt = $('#btnDossie');
  const antes = bt?.textContent;
  if (bt) { bt.disabled = true; bt.textContent = 'Gerando PDF…'; }
  try {
    const { jsPDF, autoTable, fontes, mod } = await precisaPDF();
    await new Promise((ok) => setTimeout(ok, 30)); // deixa a tela mostrar o "Gerando"
    const empresa = state.fonte === 'base' ? state.banco?.empresa || state.empresa : state.entrada.usinas[0]?.cliente || '';
    const origem = state.fonte === 'demo' ? 'Dados fictícios (demonstração)' : state.fonte === 'base' ? `base · foto ${compBR(state.banco.competenciaDados)}` : `Importado: ${state.fonte}`;
    const doc = mod.montarDossie({ jsPDF, autoTable, fontes }, { res: state.res, alt: state.alt?.res || null, empresa, origem, previsao: state.fonte === 'base' ? state.banco?.previsao || [] : [], emissao: new Date(), avisos: state.fonte === 'base' ? state.banco?.avisos || [] : [] });
    doc.save(mod.nomeArquivoDossie(empresa, state.res.competencia));
    toast(`Dossiê em PDF pronto · ${doc.getNumberOfPages()} folhas`);
  } catch (e) {
    toast(`Não foi possível gerar o PDF: ${e.message}`, 8000);
  } finally {
    if (bt) { bt.disabled = false; bt.textContent = antes; }
  }
}
async function exportar(tipo) {
  if (tipo === 'dossie') return exportarDossie();
  try { if (tipo !== 'json') await precisaXLSX(); exportarSemErro(tipo); } catch (e) { toast(`Não foi possível exportar: ${e.message}`, 8000); }
}
function exportarSemErro(tipo) {
  const r = state.res;
  if (tipo === 'json') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }));
    a.download = `rateio_${r.competencia}.json`; a.click();
    return;
  }
  const wb = XLSX.utils.book_new();
  if (tipo === 'distribuidora') {
    const usados = new Set();
    for (const u of r.usinas) {
      const rows = r.linhas.filter((l) => l.usinaId === u.id && l.pctNovo > 0).sort((a, b) => b.pctNovo - a.pctNovo).map((l) => ({ Instalação: l.instalacao, 'Percentual (%)': l.pctNovo }));
      rows.push({ Instalação: 'TOTAL', 'Percentual (%)': +rows.reduce((s, x) => s + x['Percentual (%)'], 0).toFixed(2) });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), nomeAba(u.nome, usados));
    }
    XLSX.writeFile(wb, `lista_rateio_distribuidora_${r.competencia}.xlsx`);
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
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumo), 'Resumo do rateio');
  XLSX.utils.book_append_sheet(wb, folhaAnalise(r.linhas), 'Análise do Rateio');
  const notas = r.linhas.filter((l) => l.acao === 'Zerar' || (l.compensavelKwhMes === 0 && l.saldoKwh > 0)).map((l) => ({ Usina: nomeUsina(l.usinaId), Instalação: l.instalacao, Apelido: l.apelido, 'Saldo kWh': Math.round(l.saldoKwh), 'Compensável kWh/mês': Math.round(l.compensavelKwhMes), 'Rateio atual %': l.pctAtual, Motivo: l.motivoTexto }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(notas), 'Notas');
  const proj = r.projecoes.flatMap((p) => p.pontos.map((x) => ({ Escopo: r.usinas.find((u) => u.id === p.escopo)?.nome || p.escopo, Mês: x.mes, 'Saldo atual kWh': Math.round(x.saldoAtualKwh), 'Saldo novo kWh': Math.round(x.saldoNovoKwh), 'Sobra atual kWh': Math.round(x.sobraAtualKwh), 'Sobra novo kWh': Math.round(x.sobraNovoKwh), 'Sem crédito atual kWh': Math.round(x.descobertoAtualKwh), 'Sem crédito novo kWh': Math.round(x.descobertoNovoKwh) })));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(proj), 'Saldo projetado');
  const agr = curvaAgressoras(r, state.alt?.res || null).itens.map((it, i) => ({ '#': i + 1, Usina: it.nome, Distribuidora: it.distribuidora, Classe: it.classe, Performance: +it.performance.toFixed(4), 'Carga atual': +it.cargaAtual.toFixed(4), 'Carga nova': +it.cargaNova.toFixed(4), 'Crédito parado atual kWh/mês': Math.round(it.sobraAtualKwh), 'Crédito parado novo kWh/mês': Math.round(it.sobraNovoKwh), 'Sem crédito atual kWh/mês': Math.round(it.descobertoAtualKwh), 'Sem crédito novo kWh/mês': Math.round(it.descobertoNovoKwh), 'Tarifa R$/kWh': +it.tarifa.toFixed(4), 'Perda evitável atual R$/mês': Math.round(it.perdaAtualRs), 'Perda evitável nova R$/mês': Math.round(it.perdaNovoRs), 'Redução da perda evitável R$/mês': Math.round(it.recuperavelRs), 'Falta de geração kWh/mês': Math.round(it.faltaGeracaoAtualKwh), 'Saldo ocioso kWh': Math.round(it.saldoOciosoKwh), Acumulado: +it.acumulado.toFixed(4), Ações: it.acoes.map((x) => x.texto).join(' | ') }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(agr), 'Usinas agressoras');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(r.validacoes.map((v) => ({ Código: v.codigo, Verificação: v.descricao, Resultado: v.severidade, Detalhe: v.detalhe, Fundamento: v.fonte }))), 'Validação');
  XLSX.writeFile(wb, `rateio_${r.competencia}.xlsx`);
}
async function baixarModelo() {
  try { await precisaXLSX(); } catch (err) { toast(`Não foi possível gerar o modelo: ${err.message}`, 8000); return; }
  const e = state.entrada;
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(e.usinas.map((u) => ({ id: u.id, nome: u.nome, distribuidora: u.distribuidora, cliente: u.cliente, contratada: u.contratadaKwhMes, 'gerada media': u.geradaMediaKwh, 'injetada media': u.injetadaMediaKwh || '', 'periodo da media': u.periodoMedia, 'potencia kw': u.potenciaKw, modalidade: u.modalidade, 'cnpj raiz': u.titularCnpjRaiz }))), 'Usinas');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(e.ucs.map((u) => ({ instalacao: u.instalacao, apelido: u.apelido, usina: u.usinaId ?? '', 'rateio atual': u.pctAtual, saldo: u.saldoKwh, 'consumo compensavel': u.compensavelKwhMes, distribuidora: u.distribuidora, ativa: u.ativa ? 'sim' : 'nao', 'tem fatura': u.temFatura ? 'sim' : 'nao', subgrupo: u.subgrupo, tarifa: u.tarifaRsKwh, 'fixa zero': u.fixaZero ? 'sim' : '', 'cnpj raiz': u.titularCnpjRaiz }))), 'UCs');
  XLSX.writeFile(wb, 'modelo_importacao_rateio_gd.xlsx');
}

// ---------------------------------------------------------------- utilidades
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
    pintarEmpresas(j.empresas);
    // sem foto até esta competência: mantém a foto que já estava na tela (só atualiza a lista)
    if (!j.entrada || !j.entrada.ucs.length) { state.banco = state.fonte === 'base' && state.banco ? { ...state.banco, disponiveis: j.disponiveis } : j; return false; }
    state.banco = j;
    state.entrada = { ...j.entrada, competencia: comp, params: params || state.entrada?.params || JSON.parse(paramsPadrao()) };
    state.fonte = 'base';
    return true;
  } catch (e) {
    if (!vale()) return null;
    if (state.fonte === 'base' && state.banco) toast(`Não foi possível ler o banco: ${e.message}`, 6000);
    else state.banco = { erro: e.message, disponiveis: [], avisos: [] };
    return false;
  }
}
/** Seletor de empresa: as empresas com UCs guardadas na foto (a escolhida fica mesmo sem dados). */
function pintarEmpresas(lista) {
  const sel = $('#empresa');
  if (!sel || !Array.isArray(lista)) return;
  const opts = lista.map((e) => [e.nome, `${e.nome} (${nf0.format(e.usinas)})`]);
  if (!opts.some(([v]) => v === state.empresa) && state.empresa !== '*') opts.unshift([state.empresa, `${state.empresa} (0)`]);
  if (lista.length > 1) opts.push(['*', `Todas (${nf0.format(lista.reduce((a, e) => a + e.usinas, 0))})`]);
  sel.innerHTML = opts.map(([v, n]) => `<option value="${esc(v)}" ${v === state.empresa ? 'selected' : ''}>${esc(n)}</option>`).join('');
}
async function trocarEmpresa(e) {
  if (coletando) { toast('Aguarde a coleta terminar para trocar de empresa.'); $('#empresa').value = state.empresa; return; }
  state.empresa = e;
  try { localStorage.setItem('rgd-empresa', e); } catch { /* sem armazenamento */ }
  const ok = await comCarga($('#content'), `Lendo a foto da ${nomeEmpresa(e)} no banco…`, async (passo) => {
    const lido = await carregarAferi(state.entrada.competencia, state.entrada.params);
    if (lido === null || state.empresa !== e) return null; // outra empresa foi escolhida no meio
    await passo('Atualizando a rotina e os duplicados…');
    await carregarRotina();
    carregarDuplicados();
    if (lido) { await passo('Calculando a sugestão de rateio…'); recalcular(`Empresa ${nomeEmpresa(e)} · ${nf0.format(state.entrada.usinas.length)} usinas`); }
    return lido;
  });
  if (ok || ok === null) return;
  toast(`Sem UCs guardadas de ${nomeEmpresa(e)} nesta competência. Clique em "Coletar agora" para buscar na base.`, 7000);
  render();
}
async function carregarCiclos() {
  try { state.ciclos = (await api('/api/admin/rateio-gd/ciclos')).ciclos; } catch (e) { state.ciclos = { erro: e.message }; }
}
function cardAferi() {
  const b = state.banco || {};
  const av = (b.avisos || []).slice(0, 30);
  const ciclos = Array.isArray(state.ciclos) ? state.ciclos : [];
  const linhaCiclo = (c) => `<tr><td>${compBR(c.competencia)}</td><td>${new Date(c.criadoEm).toLocaleString('pt-BR')}</td><td>${c.metodo === 'otimizado' ? 'Otimizado' : 'Clássica'}</td><td class="num">${nf0.format(c.usinas)}</td><td class="num">${nf0.format(c.ucs)}</td><td class="num">${pct(c.kpis?.cargaNova ?? 0)}</td><td class="num">${pct(c.kpis?.eficienciaNova ?? 0)}</td><td>${esc(c.fonte)}</td></tr>`;
  return `<div class="card"><div class="card-h"><h2>Dados da base (banco da Aferi)</h2><span class="hint">o robô lê a base em modo somente leitura e guarda aqui</span></div><div class="card-b stack">
    ${b.erro ? `<p class="note"><b>Não foi possível ler o banco:</b> ${esc(b.erro)}</p>` : ''}
    <p>${state.fonte === 'base'
      ? `Usando a foto de <b>${compBR(b.competenciaDados)}</b> da <b>${esc(nomeEmpresa(b.empresa || state.empresa))}</b> (${nf0.format(state.entrada.usinas.length)} usinas, ${nf0.format(state.entrada.ucs.length)} UCs)${b.atualizadoEm ? `, lida em ${new Date(b.atualizadoEm).toLocaleString('pt-BR')}` : ''}.`
      : 'Ainda não há UCs da base guardadas para esta competência: a tela mostra dados <b>fictícios</b>. Clique em <b>Coletar agora</b> ou rode um rateio em "Buscar na base" no Rateio GD da Aferi.'}</p>
    ${(b.disponiveis || []).length ? `<p class="note">Competências guardadas: ${b.disponiveis.map((c) => `<a href="#" data-comp="${esc(c)}">${esc(compBR(c))}</a>`).join(' · ')}</p>` : ''}
    ${av.length ? `<details><summary>${nf0.format((b.avisos || []).length)} aviso(s) dos dados</summary><ul class="note">${av.map((a) => `<li>${a.usina ? `<b>${esc(a.usina)}</b>: ` : ''}${esc(a.texto)}</li>`).join('')}</ul></details>` : ''}
    <p class="note">UCs novas vêm da base de faturas do mês, que o robô não traz: importe a planilha em "Dados do ciclo" para incluir UCs novas.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="btnRecarregarBase">↻ Recarregar do banco</button><button class="btn" id="btnColetar2">⟳ Coletar agora na base</button><button class="btn primary" id="btnSalvar2">Salvar este rateio</button></div>
    <h3 style="margin:8px 0 0">Rateios salvos</h3>
    ${state.ciclos?.erro ? `<p class="note">${esc(state.ciclos.erro)}</p>` : ciclos.length
      ? `<div class="grid-wrap"><table class="grid"><thead><tr><th>Competência</th><th>Salvo em</th><th>Método</th><th class="num">Usinas</th><th class="num">UCs</th><th class="num">Carga nova</th><th class="num">Eficiência</th><th>Fonte</th></tr></thead><tbody>${ciclos.map(linhaCiclo).join('')}</tbody></table></div>`
      : '<p class="note">Nenhum rateio salvo ainda.</p>'}
  </div></div>`;
}
function ligarCardAferi(el) {
  $$('[data-comp]', el).forEach((a) => (a.onclick = async (e) => { e.preventDefault(); if (await carregarAferi(a.dataset.comp)) recalcular(`Foto ${compBR(a.dataset.comp)} da base`); }));
  $('#btnRecarregarBase', el).onclick = async () => { if (await carregarAferi(state.entrada.competencia)) recalcular('Dados da base recarregados'); else { toast('Sem UCs da base guardadas para esta competência.'); render(); } };
  $('#btnColetar2', el).onclick = coletarAgora;
  $('#btnSalvar2', el).onclick = salvarRateio;
}
let coletando = false;
let pararColeta = false;
const MAX_RODADAS = 20;
const LOG_KEY = 'rgd-log-coleta';
/** Log de atividades da coleta (fica salvo no navegador para reabrir depois). */
const logColeta = { linhas: [], pct: 0, fase: '', rodada: 0, inicio: 0, fimEm: 0, ativo: false };
try { Object.assign(logColeta, JSON.parse(localStorage.getItem(LOG_KEY) || '{}'), { ativo: false }); } catch { /* sem log salvo */ }
const FASES = { inicio: 'Entrando na base', ucs: 'Baixando UCs e saldos', gerencial: 'Lendo geração e Relatório Gerencial', fim: 'Leitura concluída', rateio: 'Calculando o rateio', pronto: 'Concluído', erro: 'Interrompido' };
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
    d.innerHTML = `<div class="log-h"><h2 id="logTitulo">Coleta da base</h2><span class="hint">somente leitura</span><button class="btn sm" id="logFechar" aria-label="Fechar o log">✕</button></div>
      <div class="log-prog"><div class="log-pct" id="logPct">0%</div><div class="log-fase"><b id="logFase"></b><span id="logTempo"></span></div>
      <div class="log-bar" role="progressbar" aria-label="Andamento da coleta" aria-valuemin="0" aria-valuemax="100" id="logBar"><span id="logBarFill"></span></div></div>
      <ol class="log-lista" id="logLista" aria-live="polite"></ol>
      <div class="log-f"><button class="btn sm" id="logParar">Parar após esta rodada</button><button class="btn sm" id="logLimpar">Limpar log</button><button class="btn sm primary" id="logColetar">⟳ Coletar agora</button></div>`;
    document.body.appendChild(d);
    const fundo = document.createElement('div');
    fundo.className = 'log-fundo';
    fundo.onclick = () => d.classList.remove('open');
    document.body.appendChild(fundo);
    $('#logFechar', d).onclick = () => d.classList.remove('open');
    $('#logParar', d).onclick = () => { pararColeta = true; registrar('aviso', 'Pedido de parada: termina a rodada atual e calcula o rateio com o que já foi lido.'); };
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
  $('#logFase', d).textContent = logColeta.fase ? `${FASES[logColeta.fase] || logColeta.fase}${logColeta.ativo && logColeta.rodada ? ` · rodada ${logColeta.rodada}` : ''}` : 'Nenhuma coleta registrada';
  const seg = logColeta.inicio ? Math.max(0, Math.round(((logColeta.ativo ? Date.now() : logColeta.fimEm || Date.now()) - logColeta.inicio) / 1000)) : 0;
  $('#logTempo', d).textContent = logColeta.inicio ? ` · ${Math.floor(seg / 60)}min ${String(seg % 60).padStart(2, '0')}s` : '';
  $('#logParar', d).hidden = !logColeta.ativo;
  $('#logColetar', d).hidden = logColeta.ativo;
  $('#logLimpar', d).disabled = logColeta.ativo;
  const hora = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const ol = $('#logLista', d);
  ol.innerHTML = logColeta.linhas.length
    ? logColeta.linhas.map((l) => `<li class="lg ${l.tipo}"><time>${hora(l.t)}</time><span>${esc(l.texto)}</span></li>`).join('')
    : '<li class="lg info"><span>Clique em Coletar agora para ler a base. O log mostra cada etapa: usinas, UCs e saldos, geração e o rateio calculado.</span></li>';
  ol.scrollTop = ol.scrollHeight;
  $$('#btnColetar, #btnColetar2').forEach((b) => { if (logColeta.ativo && logColeta.fase !== 'rateio') b.textContent = `⟳ Coletando · ${logColeta.pct}%`; });
}
/** Lê a base (somente leitura) em rodadas até terminar todas as usinas; depois roda o rateio automático. */
async function coletarAgora() {
  if (coletando) { abrirLog(); return; }
  coletando = true; pararColeta = false;
  const comp = state.entrada.competencia;
  const botoes = () => $$('#btnColetar, #btnColetar2');
  Object.assign(logColeta, { linhas: [], pct: 0, fase: 'inicio', rodada: 0, inicio: Date.now(), fimEm: 0, ativo: true });
  botoes().forEach((b) => (b.disabled = true));
  abrirLog();
  relogio = setInterval(pintarLog, 1000);
  const empresa = state.empresa;
  registrar('info', `Coleta de ${compBR(comp)} (${nomeEmpresa(empresa)}) iniciada. O robô só lê a base: nada é alterado lá.`);
  let anterior = null, ultimo = null, paradas = 0, falhas = 0;
  try {
    for (let rodada = 1; rodada <= MAX_RODADAS; rodada++) {
      logColeta.rodada = rodada;
      registrar('info', rodada === 1 ? 'Entrando na base e listando as usinas…' : `Rodada ${rodada}: continuando de onde parou…`);
      let j;
      try {
        j = await api('/api/admin/base/coleta', { method: 'POST', body: JSON.stringify({ competencia: comp, refazerUcs: rodada === 1, empresa }) });
      } catch (e) {
        if (/sessão expirada/.test(e.message)) throw e;
        falhas++;
        registrar('erro', `Rodada ${rodada} falhou: ${e.message}${falhas < 3 ? '. Tentando de novo…' : ''}`);
        if (falhas >= 3) throw new Error('três rodadas seguidas falharam');
        continue;
      }
      falhas = 0;
      if (j.ok === false || !j.indice) throw new Error(j.erro || 'o base não respondeu');
      ultimo = j.indice;
      for (const l of linhasDaRodada(anterior, ultimo, rodada)) registrar(l.tipo, l.texto);
      const p = progressoColeta(ultimo);
      Object.assign(logColeta, { pct: p.pct, fase: p.fase });
      pintarLog();
      const d = deveParar(anterior, ultimo, rodada, MAX_RODADAS);
      anterior = ultimo;
      if (d.motivo === 'sem_avanco') { if (++paradas < 2 && !pararColeta) continue; } else paradas = 0;
      if (d.parar || pararColeta) {
        const txt = { concluida: 'Leitura da base concluída.', sem_usinas: 'A base não listou nenhuma usina de GD para este usuário.', limite: `Limite de ${MAX_RODADAS} rodadas: o que faltou fica para a rotina diária.`, sem_avanco: 'Duas rodadas sem avanço: parando para não insistir na base.' }[d.motivo] || 'Parada pedida.';
        registrar(d.motivo === 'concluida' ? 'ok' : 'aviso', txt);
        break;
      }
    }
    logColeta.fase = 'rateio';
    botoes().forEach((b) => (b.textContent = '⟳ Calculando o rateio…'));
    registrar('info', 'Montando o rateio com os dados guardados (regras ALFA, previsão e projeção de saldo)…');
    const auto = await api('/api/admin/rateio-gd/automatico', { method: 'POST', body: JSON.stringify({ competencia: comp, empresa }) }).catch((e) => ({ erro: e.message }));
    if (auto.id) registrar('ok', `Rateio automático nº ${auto.id} salvo: ${auto.usinas} usina(s), ${auto.ucs} UC(s), ${auto.erros} erro(s) de validação.`);
    else registrar('aviso', `Rateio não calculado: ${auto.erro || 'sem UCs guardadas para a competência'}.`);
    const mesmaComp = comp === state.entrada.competencia && !compAlvo;
    const ok = mesmaComp && (await carregarAferi(comp, state.entrada.params));
    await Promise.all([carregarCiclos(), carregarRotina()]);
    if (!mesmaComp) registrar('aviso', `A competência da tela mudou durante a coleta: abra ${compBR(comp)} para ver os dados lidos.`);
    Object.assign(logColeta, { fase: 'pronto', pct: ultimo ? progressoColeta(ultimo).pct : 0 });
    registrar(ok ? 'ok' : 'aviso', ok ? `Tela atualizada com a foto da base de ${compBR(state.banco?.competenciaDados || comp)}.` : `Ainda não há UCs guardadas para ${compBR(comp)}: a tela continua como estava.`);
    if (ok) recalcular(`base lido · ${logColeta.pct}%${auto.id ? ` · rateio nº ${auto.id} salvo` : ''}`);
    else render();
  } catch (e) {
    logColeta.fase = 'erro';
    registrar('erro', `Coleta não concluída: ${e.message}`);
    toast(`Coleta não concluída: ${e.message}`, 9000);
  } finally {
    clearInterval(relogio);
    coletando = false;
    Object.assign(logColeta, { ativo: false, fimEm: Date.now() });
    salvarLog(); pintarLog();
    botoes().forEach((b) => { b.disabled = false; b.textContent = b.id === 'btnColetar' ? '⟳ Coletar agora' : '⟳ Coletar agora na base'; });
  }
}
async function carregarRotina() {
  try { state.rotina = await api(`/api/admin/rateio-gd/automatico?empresa=${encodeURIComponent(state.empresa)}`); } catch (e) { state.rotina = { erro: e.message }; }
  pintarRotina();
}
function pintarRotina() {
  const el = $('#rotina'); if (!el) return;
  const c = state.rotina?.coleta;
  if (state.rotina?.erro) { el.textContent = 'Rotina diária: não foi possível ler o status'; el.className = 'rotina atencao'; el.title = state.rotina.erro; return; }
  if (!c) { el.textContent = 'Rotina diária: aguardando a primeira leitura'; el.className = 'rotina'; return; }
  const quando = new Date(c.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const hoje = new Date(c.em).toDateString() === new Date().toDateString();
  el.textContent = `Rotina diária · base lido ${quando}${c.pendentes ? ` · ${c.pendentes} pendente(s)` : ''}`;
  el.className = `rotina ${hoje && !c.pendentes ? 'ok' : 'atencao'}`;
  el.title = 'Todo dia, perto de 0h e de 6h, o robô lê a base (somente leitura), guarda no banco e recalcula o rateio.' + (c.erros?.length ? `\nAvisos: ${c.erros.join(' | ')}` : '');
}
let salvando = false;
async function salvarRateio() {
  if (salvando) return;
  const r = state.res;
  const erros = r.validacoes.filter((v) => v.severidade === 'erro').length;
  if (state.fonte === 'demo' && !confirm('A tela está com dados fictícios. Salvar mesmo assim?')) return;
  if (erros && !confirm(`A validação tem ${erros} erro(s). Salvar mesmo assim?`)) return;
  salvando = true;
  $$('#btnSalvar, #btnSalvar2').forEach((b) => (b.disabled = true));
  try {
    const fonte = state.fonte === 'base' ? `base · ${state.banco.empresa === '*' ? 'todas as empresas' : state.banco.empresa || state.empresa} · foto ${compBR(state.banco.competenciaDados)}` : state.fonte === 'demo' ? 'Dados fictícios' : `Importado: ${state.fonte}`;
    const j = await api('/api/admin/rateio-gd/ciclos', { method: 'POST', body: JSON.stringify({ competencia: r.competencia, fonte, resultado: r }) });
    toast(`Rateio ${compBR(r.competencia)} salvo (nº ${j.id}).`);
    await carregarCiclos();
    if (location.hash.includes('/dados')) render();
  } catch (e) {
    toast(`Não salvou: ${e.message}`, 8000);
  } finally {
    salvando = false;
    $$('#btnSalvar, #btnSalvar2').forEach((b) => (b.disabled = false));
  }
}

// ---------------------------------------------------------------- início
await init({ module_or_path: new URL(`./pkg/rateio_core_bg.wasm${new URL(import.meta.url).search}`, import.meta.url) });
$('#ver').textContent = versao();
carregarDemo();
if (!state.aferi) $('#empresaBox')?.remove();
if (state.aferi) {
  const ok = await comCarga($('#content'), 'Lendo a foto da base guardada no banco…', () => carregarAferi(competenciaAnterior(), state.entrada.params));
  if (!ok) state.entrada.competencia = competenciaAnterior();
  carregarCiclos().then(() => { if (location.hash.includes('/dados')) render(); });
  carregarRotina();
  carregarDuplicados();
  $('#btnColetar').onclick = coletarAgora;
  $('#empresa').onchange = (e) => trocarEmpresa(e.target.value);
  $('#btnSalvar').onclick = salvarRateio;
  $('#btnLog').onclick = abrirLog;
  $('#rotina').onclick = abrirLog;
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
  if (idxBusca.res !== state.res) idxBusca = { res: state.res, idx: indiceBusca(state.res, { competencias: state.fonte === 'base' ? state.banco?.disponiveis || [] : [], telas: TABS }) };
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
    ['Fórmula clássica (L/M/N)', 'Regra do rateio ALFA: L = 30% do saldo quando a carga excede a oferta, M = demanda de crédito novo, N = M ÷ ΣM.'],
    ['Water-filling (enchimento por níveis)', 'Método otimizado: distribui a injeção até cada UC atingir o seu consumo compensável, sem criar sobra enquanto há demanda. Usa o saldo antes de gerar crédito parado.'],
    ['Soma de subconjuntos (programação dinâmica com bitset)', 'Usina com performance abaixo de 80%: escolhe a combinação exata de UCs sem saldo a liberar para a carga ficar o mais perto possível de 90%, sem ficar abaixo.'],
    ['Empacotamento best-fit decrescente', 'Completa a carga mínima de 90% com o menor número de UCs sem saldo, escolhendo a maior que ainda cabe.'],
    ['Carteira da concessão', 'Usina abaixo de 90% recebe UCs sem saldo do excedente de outra usina ALFA da mesma concessão e do mesmo CNPJ raiz, sem deixar a doadora abaixo do mínimo nem da injeção.'],
    ['Programação linear inteira (MILP, HiGHS)', 'No rateio por usina do robô da Aferi: escolhe UCs e percentuais com variáveis binárias, projeção de saldo e penalidade de troca. Uma trava compara com o proporcional e fica com o melhor.'],
    ['Arredondamento por maiores restos', 'Duas casas, soma exata de 100,00% e mínimo de 0,01% para quem permanece.'],
  ]],
  ['Modelagem e previsão', [
    ['Projeção de saldo mês a mês', 'Memorial de 6 meses, cenário atual × novo: crédito novo = rateio × injeção prevista do mês; uso do saldo = mín(saldo, necessidade).'],
    ['Previsão sazonal de injeção', 'Estimada da base × performance mediana dos últimos 12 meses. Sem estimada, mesmo mês do ano anterior com tendência. Sem histórico, índice sazonal do Sudeste.'],
    ['Estatística robusta', 'Mediana e desvio absoluto mediano (MAD) para descartar meses fora da curva. Faixa de 80% (p10–p90) pelos quantis empíricos.'],
    ['Fatura acumulada', 'Mês zerado seguido de mês bem acima da mediana conta como acumulado. Zeros no fim (fatura ainda não lida) ficam fora da média.'],
  ]],
  ['Regras e conformidade', [
    ['Regras ALFA em código', 'Carga mínima de 90%, performance < 80% limitada a 90%, critérios de zerar fechados, UCs novas só sem saldo, nenhuma UC em duas usinas, ações Incluir/Manter/Zerar.'],
    ['Regulação', 'Mesma área de concessão e mesmo titular no autoconsumo remoto (Lei 14.300/2022), créditos com validade de 60 meses (REN 1.000/2021).'],
    ['18 validações automáticas', 'Soma de 100% por usina, duplicidade, UC nova com saldo, distribuidora, titular, GD III, saldo acima de 12 meses e outras, com bloqueio do envio quando há erro.'],
  ]],
  ['Dados e automação', [
    ['Robô da base somente leitura', 'Rotas de escrita bloqueadas no cliente. Lê UCs, saldos, geração e o Relatório Gerencial.'],
    ['Rotina diária', 'Vercel Cron três vezes por dia, com rodadas encadeadas até ler todas as usinas da ALFA, seguidas do rateio automático salvo por competência.'],
    ['Empresa (cadastro da base)', 'Rateio de uma empresa por vez, pela primeira palavra do nome da usina na base (padrão ALFA), com coleta sob demanda da empresa escolhida.'],
    ['Servidor MCP', 'Model Context Protocol (mcp-handler da Vercel + SDK oficial v2, Streamable HTTP) em /api/mcp: o Claude consulta a coleta, o rateio da competência, a curva de agressoras e cada usina, com chave própria.'],
    ['Dossiê em PDF (prontuário)', 'jsPDF + jsPDF-AutoTable no navegador, com a fonte Geist embutida: texto e gráficos vetoriais (selecionáveis), atual × fórmula clássica × otimizado, classificação de risco, exames com valor de referência, previsões e conduta.'],
    ['Banco e segurança', 'Supabase Postgres com RLS, acesso só pelo papel do app, sessão de admin assinada (HMAC) e validação de entrada (zod).'],
    ['Aplicação', 'Next.js 16 (route handlers, after()), SheetJS para Excel e TypeScript estrito.'],
  ]],
  ['Qualidade', [
    ['Testes', 'Testes do motor em Rust (regras ALFA, sazonalidade, carteira e regressão), testes de unidade em TypeScript (adaptador, previsão, progresso da coleta) e testes ponta a ponta no navegador (Playwright).'],
    ['Auditoria', 'Revisão de regras GD/ALFA e da interface antes de publicar. Build, lint e checagem de tipos sem erro.'],
  ]],
];
// ---------------------------------------------------------------- conectar o Claude (servidor MCP)
const FERRAMENTAS_MCP = [
  ['situacao_coleta', 'última leitura da base e último rateio automático'],
  ['rateio_da_competencia', 'rateio da competência pelas regras ALFA, atual × novo, nos dois métodos'],
  ['usinas_agressoras', 'curva ABC da perda evitável, economia do novo rateio e ações por usina'],
  ['detalhe_usina', 'UCs da usina com ação, motivo e percentual atual → novo'],
  ['dossie_pdf', 'prontuário executivo em PDF (atual × clássico × otimizado)'],
  ['rateios_salvos', 'histórico de rateios salvos'],
  ['coletar_base', 'uma rodada da coleta na base (somente leitura)'],
];
async function abrirClaude() {
  let d = $('#claudeModal');
  if (!d) {
    d = document.createElement('div');
    d.id = 'claudeModal'; d.className = 'modal-fundo';
    d.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="claudeTitulo">
      <div class="modal-h"><h2 id="claudeTitulo">Conectar o Claude</h2><span class="hint">servidor MCP · somente leitura na base</span><button class="btn sm" id="claudeFechar" aria-label="Fechar">✕</button></div>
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
