// Dossiê executivo do rateio em PDF, no formato de prontuário: identificação, classificação de
// risco, sinais vitais, exames (indicadores com valor de referência), exames de imagem (gráficos
// em fundo branco, sem enfeites), hipóteses diagnósticas, conduta, evolução e prognóstico.
// Módulo puro (sem DOM): recebe jsPDF, autoTable e as fontes; usado pela tela e pelos testes.
// Três cenários lado a lado: rateio atual (base), novo pela fórmula clássica e novo por um método otimizador.
import { curvaAgressoras } from './agressoras.js';
import { escala } from './eixo.js';
import { resumoDasRessalvas } from './parecer.js';
import { plural } from './texto.js';

// A4 retrato, mm
const W = 210;
const H = 297;
const M = 12;
const CW = W - 2 * M;
const TOPO = 22; // abaixo do cabeçalho das folhas internas
// carga mínima: mesma tolerância do motor (TOL_CARGA, 0,05 p.p.; o rateio tem 2 casas)
const TOL_CARGA = 0.0005;
const BASE = H - 14; // acima do rodapé

const hex = (h) => [0, 2, 4].map((i) => parseInt(h.replace('#', '').slice(i, i + 2), 16));
// paleta validada (3 primeiras posições da paleta categórica de referência)
const SERIE = { atual: hex('#257de0'), classico: hex('#f47230'), otimizado: hex('#00b894') };
const NOME_SERIE = { atual: 'Rateio atual', classico: 'Novo · fórmula clássica', otimizado: 'Novo · otimizado' };
// o lugar "otimizado" é do método otimizador em uso ou comparado: no app são dois botões, e o texto diz qual deles é
const nomeDoOtimizador = (r) => (r?.params?.metodo === 'personalizado' ? 'personalizado' : 'otimizado');
const ABREV = { personalizado: 'person.', otimizado: 'otim.' };
const maiuscula = (s) => s[0].toUpperCase() + s.slice(1);
const C = {
  tinta: [25, 25, 25],
  mudo: [102, 102, 102],
  linha: [210, 210, 210],
  fundo: [244, 246, 246],
  cabeca: hex('#0f4c5c'),
  cabecaClaro: [226, 236, 238],
  ref: [90, 90, 90],
  alto: [185, 28, 28],
};
// classificação de risco (cores de triagem; sempre com o nome escrito ao lado)
const TRIAGEM = [
  { k: 'vermelho', nome: 'Vermelho', prazo: 'Emergência', cor: [200, 30, 45], texto: [255, 255, 255] },
  { k: 'laranja', nome: 'Laranja', prazo: 'Muito urgente', cor: [234, 110, 20], texto: [255, 255, 255] },
  { k: 'amarelo', nome: 'Amarelo', prazo: 'Urgente', cor: [242, 190, 20], texto: [25, 25, 25] },
  { k: 'verde', nome: 'Verde', prazo: 'Pouco urgente', cor: [34, 139, 60], texto: [255, 255, 255] },
  { k: 'azul', nome: 'Azul', prazo: 'Não urgente', cor: [37, 99, 190], texto: [255, 255, 255] },
];
const TRI = Object.fromEntries(TRIAGEM.map((t) => [t.k, t]));

const nf = (d) => new Intl.NumberFormat('pt-BR', { signDisplay: 'negative', minimumFractionDigits: d, maximumFractionDigits: d });
const N0 = nf(0);
const N1 = nf(1);
const N2 = nf(2);
const ok = (v) => typeof v === 'number' && Number.isFinite(v);
const f0 = (v) => (ok(v) ? N0.format(v) : '—');
const mwh = (kwh) => (ok(kwh) ? N0.format(kwh / 1000) : '—');
const pct = (x) => (ok(x) ? `${N1.format(x * 100)}%` : '—');
const pct0 = (x) => (ok(x) ? `${N0.format(x * 100)}%` : '—');
const brl = (v) => (ok(v) ? `R$ ${N0.format(v)}` : '—');
// emissão sempre no horário de Brasília (o servidor roda em UTC)
const FUSO = { timeZone: 'America/Sao_Paulo' };
const dataBR = (d) => d.toLocaleDateString('pt-BR', FUSO);
const horaBR = (d) => d.toLocaleTimeString('pt-BR', { ...FUSO, hour: '2-digit', minute: '2-digit' });
const comp = (c) => (c ? `${c.slice(5, 7)}/${c.slice(0, 4)}` : '');
const soma = (xs, f) => xs.reduce((a, x) => a + (f(x) || 0), 0);
const corta = (doc, s, w) => {
  let t = String(s ?? '');
  if (doc.getTextWidth(t) <= w) return t;
  while (t.length > 1 && doc.getTextWidth(`${t}…`) > w) t = t.slice(0, -1);
  return `${t}…`;
};

/** Número do prontuário: estável para os mesmos dados (hash FNV-1a dos indicadores). */
export function numeroProntuario(res, empresa) {
  let h = 0x811c9dc5;
  const s = JSON.stringify([res.competencia, res.kpis, res.params?.metodo, empresa]);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  const emp = String(empresa || 'GD').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6) || 'TODAS';
  return `RGD-${emp}-${(res.competencia || '').replace('-', '')}-${h.toString(36).toUpperCase().padStart(7, '0').slice(-7)}`;
}

/** Os dois métodos, cada um no seu lugar, a partir do resultado em uso e do outro método. */
export function cenarios(res, alt) {
  const emUso = res.params?.metodo === 'classico' ? 'classico' : 'otimizado';
  const ot = emUso === 'otimizado' ? res : alt || null;
  NOME_SERIE.otimizado = `Novo · ${nomeDoOtimizador(ot)}`;
  return { emUso, cl: emUso === 'classico' ? res : alt || null, ot };
}

/** Classificação de risco da usina (cores de triagem) a partir da curva de agressoras e das regras do rateio. */
export function triagemDaUsina(it, p) {
  const perf = it.contratadaKwh > 0 && it.performance < (p.performanceMinima ?? 0.8);
  const carga = it.contratadaKwh > 0 && it.cargaNova < (p.cargaMinima ?? 0.9) - TOL_CARGA;
  if (it.classe === 'A' && (perf || carga)) return 'vermelho';
  if (it.classe === 'A' || perf) return 'laranja';
  if (it.classe === 'B' || carga || it.saldoOciosoKwh > 1) return 'amarelo';
  if (it.acoes.length) return 'verde';
  return 'azul';
}

const MOTIVO = {
  saldoAcimaLimite: 'saldo acima de 12 meses de consumo',
  semConsumoCompensavel: 'sem consumo compensável',
  desativada: 'UC desativada',
  semFatura: 'sem fatura',
  outraDistribuidora: 'instalação de outra distribuidora',
  duplicidade: 'estava em duas usinas (fica na outra)',
  liberadaPerformance: 'liberada por performance < mínimo',
  transferidaExcedente: 'transferida para usina da concessão abaixo do mínimo',
  fixaZero: 'travada em zero por regra do mês',
  novaSemSaldo: 'UC nova sem saldo',
  reativada: 'reincluída (estava com 0%)',
  realocada: 'veio de outra usina da concessão',
  permanece: 'permanece',
};

// ------------------------------------------------------------------ dados do dossiê
/** Tudo que o PDF mostra, já calculado (também usado pelos testes). `importada` = os dados vieram de uma planilha, não da base. */
export function dadosDoDossie({ res, alt = null, empresa = '', origem = '', importada = false, previsao = [], emissao = new Date(), avisos = [] }) {
  const onde = importada ? 'planilha' : 'base', novasDe = importada ? 'planilha' : 'base de faturas';
  const p = res.params || {};
  const { emUso, cl, ot } = cenarios(res, alt);
  const nomeOt = nomeDoOtimizador(ot);
  const ka = res.kpis;
  const kc = cl?.kpis || null;
  const ko = ot?.kpis || null;
  const curva = curvaAgressoras(res, alt);
  const curvaCl = cl ? curvaAgressoras(cl) : null;
  const curvaOt = ot ? curvaAgressoras(ot) : null;
  const usinaCl = new Map((cl?.usinas || []).map((u) => [u.id, u]));
  const usinaOt = new Map((ot?.usinas || []).map((u) => [u.id, u]));
  const itens = curva.itens.map((it) => ({ ...it, triagem: triagemDaUsina(it, p), cargaCl: usinaCl.get(it.id)?.cargaNova, cargaOt: usinaOt.get(it.id)?.cargaNova }));
  const porTriagem = Object.fromEntries(TRIAGEM.map((t) => [t.k, itens.filter((x) => x.triagem === t.k).length]));
  const abaixo = (r, campo) => (r ? r.usinas.filter((u) => u.contratadaKwhMes > 0 && u[campo] < (p.cargaMinima ?? 0.9) - TOL_CARGA).length : null);
  const perfBaixa = res.usinas.filter((u) => u.contratadaKwhMes > 0 && u.performance < (p.performanceMinima ?? 0.8)).length;
  const performance = ka.contratadaKwhMes > 0 ? ka.injetadaKwhMes / ka.contratadaKwhMes : null;
  const sev = (r, s) => (r ? r.validacoes.filter((v) => v.severidade === s).length : null);
  const linhas = res.linhas || [];
  const acoes = ['Incluir', 'Manter', 'Zerar'].map((a) => {
    const ls = linhas.filter((l) => l.acao === a);
    return { acao: a, ucs: ls.length, compensavelKwh: soma(ls, (l) => l.compensavelKwhMes), saldoKwh: soma(ls, (l) => l.saldoKwh) };
  });
  const motivosZerar = {};
  for (const l of linhas.filter((x) => x.acao === 'Zerar')) {
    const m = (motivosZerar[l.motivo] ??= { motivo: l.motivo, texto: MOTIVO[l.motivo] || l.motivoTexto || l.motivo, ucs: 0, compensavelKwh: 0, saldoKwh: 0 });
    m.ucs++;
    m.compensavelKwh += l.compensavelKwhMes || 0;
    m.saldoKwh += l.saldoKwh || 0;
  }
  const problemas = [
    { cod: 'GD-01', nome: 'Subperformance da geradora', criterio: `performance < ${pct(p.performanceMinima ?? 0.8)}`, n: perfBaixa, un: 'usinas', triagem: perfBaixa ? 'laranja' : 'azul', conduta: `Carga limitada a ${pct(p.cargaMinima ?? 0.9)} do contrato; cobrar da geradora ${mwh(curva.total.aCobrarKwh)} MWh/mês não entregues.` },
    { cod: 'GD-02', nome: 'Carga abaixo do mínimo', criterio: `carga nova < ${pct(p.cargaMinima ?? 0.9)}`, n: abaixo(res, 'cargaNova'), un: 'usinas', triagem: abaixo(res, 'cargaNova') ? 'amarelo' : 'azul', conduta: 'Receber UCs sem saldo de outras usinas da empresa da mesma concessão ou da base de faturas.' },
    { cod: 'GD-03', nome: 'Saldo acumulado acima do limite', criterio: `saldo > ${p.saldoMesesMax ?? 12} meses de consumo`, n: motivosZerar.saldoAcimaLimite?.ucs || 0, un: 'UCs', triagem: motivosZerar.saldoAcimaLimite ? 'amarelo' : 'azul', conduta: `Zerar as UCs para consumirem o próprio saldo (${mwh(motivosZerar.saldoAcimaLimite?.saldoKwh || 0)} MWh em estoque).` },
    { cod: 'GD-04', nome: 'UC em duas usinas', criterio: 'mesma instalação com rateio em 2 usinas', n: motivosZerar.duplicidade?.ucs || 0, un: 'UCs', triagem: motivosZerar.duplicidade ? 'amarelo' : 'azul', conduta: 'Manter a UC só em uma usina; a outra linha vai a zero com o motivo.' },
    { cod: 'GD-05', nome: 'Crédito sobrando no novo rateio', criterio: 'sobra > 5% da injetada', n: itens.filter((x) => x.acoes.some((a) => a.regra === 'sobra')).length, un: 'usinas', triagem: 'verde', conduta: 'Incluir UCs sem saldo da base de faturas do mês.' },
    { cod: 'GD-06', nome: 'Consumo sem crédito', criterio: 'consumo compensável sem crédito > 5%', n: itens.filter((x) => x.acoes.some((a) => a.regra === 'descoberto')).length, un: 'usinas', triagem: 'verde', conduta: `${emUso === 'classico' ? 'Usar o método personalizado ou liberar' : 'Liberar'} UCs para outra usina da concessão.` },
    { cod: 'GD-07', nome: `Tarifa implausível na ${onde}`, criterio: 'R$/kWh fora da faixa ou 3× a mediana', n: curva.total.ucsTarifaCorrigida || 0, un: 'UCs', triagem: curva.total.ucsTarifaCorrigida ? 'verde' : 'azul', conduta: 'No cálculo vale a mediana da distribuidora; conferir as faturas na base.' },
    { cod: 'GD-08', nome: 'Cadastro incompleto', criterio: 'usina sem distribuidora ou injetada sem fatura', n: itens.filter((x) => x.acoes.some((a) => a.regra === 'cadastro')).length + res.usinas.filter((u) => u.injetadaProxy).length, un: 'usinas', triagem: 'verde', conduta: 'Completar o cadastro na base (a usina fica fora de transferências).' },
    { cod: 'GD-09', nome: 'Erro de validação', criterio: 'checagens do lote', n: sev(res, 'erro'), un: 'erros', triagem: sev(res, 'erro') ? 'vermelho' : 'azul', conduta: 'Corrigir antes de enviar à distribuidora.' },
  ];
  const projecao = (r) => r?.projecoes?.find((x) => x.escopo === 'TOTAL') || null;
  const pjA = projecao(res);
  return {
    avisos: (avisos || []).map((a) => ({ usina: a.usina || '', texto: a.texto || String(a) })),
    res, p, emUso, cl, ot, nomeOt, ka, kc, ko, curva, curvaCl, curvaOt, itens, porTriagem, perfBaixa, performance,
    abaixoAtual: abaixo(res, 'cargaAtual'), abaixoCl: abaixo(cl, 'cargaNova'), abaixoOt: abaixo(ot, 'cargaNova'),
    errosCl: sev(cl, 'erro'), errosOt: sev(ot, 'erro'), alertasCl: sev(cl, 'alerta'), alertasOt: sev(ot, 'alerta'),
    acoes, motivosZerar: Object.values(motivosZerar).sort((a, b) => b.ucs - a.ucs), problemas,
    pjA, pjCl: projecao(cl), pjOt: projecao(ot),
    previsao: Array.isArray(previsao) ? previsao : [],
    empresa: empresa || res.usinas?.[0]?.cliente || '',
    origem, importada, onde, novasDe, emissao, numero: numeroProntuario(res, empresa),
  };
}

// ------------------------------------------------------------------ desenho
/** Troca os poucos símbolos que a fonte não tem. */
export const limpa = (s) => String(s ?? '').replace(/Σ\s*/g, 'soma do ').replace(/[✓✔]/g, 'ok').replace(/[✕✗]/g, 'x').replace(/⚠/g, '!');
function texto(doc, s, x, y, { t = 8, b = false, cor = C.tinta, align = 'left', maxW } = {}) {
  s = limpa(s);
  doc.setFont('Geist', b ? 'bold' : 'normal');
  doc.setFontSize(t);
  doc.setTextColor(...cor);
  doc.text(maxW ? corta(doc, s, maxW) : String(s), x, y, { align });
}
function rotulo(doc, s, x, y, cor = C.mudo) {
  texto(doc, String(s).toUpperCase(), x, y, { t: 5.8, b: true, cor });
}
function paragrafo(doc, s, x, y, w, { t = 8, cor = C.tinta, b = false, entre = 1.25 } = {}) {
  doc.setFont('Geist', b ? 'bold' : 'normal');
  doc.setFontSize(t);
  doc.setTextColor(...cor);
  const ls = doc.splitTextToSize(limpa(s), w);
  doc.text(ls, x, y, { lineHeightFactor: entre });
  return y + ls.length * t * 0.3528 * entre;
}
let secao = 0;
function titulo(doc, _n, s, y, sub) {
  const n = ++secao;
  doc.setFillColor(...C.cabeca);
  doc.rect(M, y - 3.6, 1.4, 5, 'F');
  texto(doc, `${n}. ${s.toUpperCase()}`, M + 3.4, y, { t: 9.5, b: true, cor: C.cabeca });
  if (sub) texto(doc, sub, W - M, y, { t: 6.8, cor: C.mudo, align: 'right' });
  doc.setDrawColor(...C.cabeca);
  doc.setLineWidth(0.25);
  doc.line(M, y + 1.8, W - M, y + 1.8);
  return y + 7;
}
function caixa(doc, x, y, w, h, { fundo = null, borda = C.linha, lw = 0.2 } = {}) {
  if (fundo) {
    doc.setFillColor(...fundo);
    doc.rect(x, y, w, h, 'F');
  }
  doc.setDrawColor(...borda);
  doc.setLineWidth(lw);
  doc.rect(x, y, w, h, 'S');
}
function marcaSerie(doc, k, x, y) {
  doc.setDrawColor(...SERIE[k]);
  doc.setLineWidth(0.7);
  doc.line(x, y - 1, x + 4, y - 1);
  doc.setFillColor(...SERIE[k]);
  doc.circle(x + 2, y - 1, 0.7, 'F');
}
function larguraLegenda(doc, ks) {
  doc.setFont('Geist', 'normal');
  doc.setFontSize(6.8);
  return ks.reduce((a, k) => a + 11 + doc.getTextWidth(NOME_SERIE[k]), 0) - 4;
}
function legendaDireita(doc, ks, y) {
  legenda(doc, ks, W - M - larguraLegenda(doc, ks), y);
}
function legenda(doc, ks, x, y) {
  let cx = x;
  for (const k of ks) {
    marcaSerie(doc, k, cx, y);
    texto(doc, NOME_SERIE[k], cx + 5.2, y, { t: 6.8, cor: C.tinta });
    cx += 7 + doc.getTextWidth(NOME_SERIE[k]) + 4;
  }
}
function quadrado(doc, x, y, lado, cor) {
  doc.setFillColor(...cor);
  doc.roundedRect(x, y, lado, lado, 0.5, 0.5, 'F');
}

/** Fundo do gráfico: branco, só com a moldura fina (as linhas de grade saem do eixo Y). */
function papel(doc, x, y, w, h) {
  doc.setDrawColor(...C.linha);
  doc.setLineWidth(0.15);
  doc.line(x, y + h, x + w, y + h);
}

const MWH = { div: 1000 };
const percentual = (vmax) => { const e = escala(vmax, { div: 0.01 }); return { ...e, fmt: (v) => `${e.fmt(v)}%` }; };
/** Área do gráfico com eixo Y (rótulos à esquerda) sobre papel quadriculado. */
function areaGrafico(doc, { x, y, w, h, max, fmt, passos = 4, min = 0 }) {
  const px = x + 13;
  const pw = w - 15;
  const py = y + 2;
  const ph = h - 9;
  papel(doc, px, py, pw, ph);
  const yv = (v) => py + ph - ((Math.max(min, Math.min(max, v)) - min) / (max - min || 1)) * ph;
  doc.setLineWidth(0.1);
  doc.setDrawColor(230, 233, 236);
  for (let i = 0; i <= passos; i++) {
    const v = min + ((max - min) * i) / passos;
    const yy = yv(v);
    doc.line(px, yy, px + pw, yy);
    texto(doc, fmt(v), px - 1.4, yy + 1, { t: 5.8, cor: C.mudo, align: 'right' });
  }
  return { px, pw, py, ph, yv };
}
/** Linha de referência, com o rótulo na ponta em que não há dado: à direita, ou à esquerda. */
function linhaRef(doc, a, v, rot, lado = 'right') {
  const yy = a.yv(v);
  doc.setDrawColor(...C.ref);
  doc.setLineWidth(0.3);
  doc.setLineDashPattern([1.2, 0.8], 0);
  doc.line(a.px, yy, a.px + a.pw, yy);
  doc.setLineDashPattern([], 0);
  texto(doc, rot, lado === 'right' ? a.px + a.pw - 1 : a.px + 1, yy - 0.9, { t: 5.8, b: true, cor: C.ref, align: lado });
}

/** Linhas mês a mês (até 3 séries), com rótulo direto no fim de cada linha. */
function grafLinhas(doc, { x, y, w, h, meses, series, fmtFim, fimW = 24, tx = 6 }) {
  const vals = series.flatMap((s) => s.valores).filter(ok);
  const a = areaGrafico(doc, { x, y, w: w - fimW, h, ...escala(Math.max(...vals) * 1.04, MWH) });
  const n = meses.length;
  const xv = (i) => a.px + ((i + 0.5) / n) * a.pw;
  meses.forEach((m, i) => texto(doc, m, xv(i), a.py + a.ph + 4, { t: tx, cor: C.mudo, align: 'center' }));
  const fins = [];
  for (const s of series) {
    const pts = s.valores.map((v, i) => [xv(i), a.yv(v)]);
    doc.setDrawColor(...SERIE[s.k]);
    doc.setLineWidth(0.55);
    for (let i = 1; i < pts.length; i++) doc.line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    for (const [px, py] of pts) {
      doc.setFillColor(255, 255, 255);
      doc.circle(px, py, 0.95, 'F');
      doc.setFillColor(...SERIE[s.k]);
      doc.circle(px, py, 0.65, 'F');
    }
    fins.push({ k: s.k, y: pts.at(-1)[1], v: s.valores.at(-1) });
  }
  // rótulos diretos sem colisão
  fins.sort((p, q) => p.y - q.y);
  for (let i = 1; i < fins.length; i++) if (fins[i].y - fins[i - 1].y < 3.3) fins[i].y = fins[i - 1].y + 3.3;
  const lx = a.px + a.pw + 2;
  for (const f of fins) {
    doc.setFillColor(...SERIE[f.k]);
    doc.circle(lx + 0.8, f.y - 0.9, 0.8, 'F');
    texto(doc, fmtFim(f.v), lx + 2.6, f.y, { t: tx + 0.4, b: true });
  }
}

/** Barras agrupadas por mês (até 3 séries), com 0,4 mm de vão entre barras. */
function grafBarras(doc, { x, y, w, h, meses, series }) {
  const vals = series.flatMap((s) => s.valores).filter(ok);
  const a = areaGrafico(doc, { x, y, w, h, ...escala(Math.max(...vals) * 1.04, MWH) });
  const n = meses.length;
  const banda = a.pw / n;
  const k = series.length;
  const bw = Math.min(5, (banda * 0.72 - (k - 1) * 0.4) / k);
  meses.forEach((m, i) => {
    const x0 = a.px + i * banda + (banda - (k * bw + (k - 1) * 0.4)) / 2;
    series.forEach((s, j) => {
      const v = s.valores[i];
      if (!ok(v) || v <= 0) return;
      const yy = a.yv(v);
      doc.setFillColor(...SERIE[s.k]);
      doc.rect(x0 + j * (bw + 0.4), yy, bw, a.py + a.ph - yy, 'F');
    });
    texto(doc, m, a.px + (i + 0.5) * banda, a.py + a.ph + 4, { t: 6, cor: C.mudo, align: 'center' });
  });
}

/** Uma marca por usina (ordenadas), em até 3 séries, com linha de referência. Valores acima do teto viram ▲ no topo. */
function grafFaixa(doc, { x, y, w, h, series, eixo, ref, refRot }) {
  const a = areaGrafico(doc, { x, y, w, h, ...eixo }), teto = eixo.max;
  const n = Math.max(1, series[0].valores.length);
  const r = n > 60 ? 0.45 : 0.7;
  const banda = a.pw / n;
  series.forEach((s, j) => {
    const dx = (j - (series.length - 1) / 2) * Math.min(banda * 0.28, 1.6);
    const xv = (i) => a.px + ((i + 0.5) / n) * a.pw + dx;
    s.valores.forEach((v, i) => {
      if (!ok(v)) return;
      const yy = a.yv(v);
      if (v > teto) {
        doc.setFillColor(...SERIE[s.k]);
        doc.triangle(xv(i) - 0.7, a.py + 1.4, xv(i) + 0.7, a.py + 1.4, xv(i), a.py + 0.2, 'F');
        return;
      }
      doc.setFillColor(255, 255, 255);
      doc.circle(xv(i), yy, r + 0.25, 'F');
      doc.setFillColor(...SERIE[s.k]);
      doc.circle(xv(i), yy, r, 'F');
    });
  });
  if (ref != null) linhaRef(doc, a, ref, refRot);
  texto(doc, `usinas, da ${series[0].ordem || 'maior para a menor'} (${n})`, a.px + a.pw / 2, a.py + a.ph + 4, { t: 6, cor: C.mudo, align: 'center' });
}

/** Barras verticais finas (uma série), ordenadas, com linha de referência. */
function grafBarrasFinas(doc, { x, y, w, h, valores, eixo, ref, refRot, cor, rotX }) {
  const a = areaGrafico(doc, { x, y, w, h, ...eixo });
  const n = Math.max(1, valores.length);
  const banda = a.pw / n;
  const bw = Math.min(7, Math.max(0.25, banda - Math.min(0.4, banda * 0.3)));
  valores.forEach((v, i) => {
    if (!ok(v) || v <= 0) return;
    const yy = a.yv(v);
    doc.setFillColor(...cor);
    doc.rect(a.px + i * banda + (banda - bw) / 2, yy, bw, a.py + a.ph - yy, 'F');
  });
  if (ref != null) linhaRef(doc, a, ref, refRot);
  texto(doc, rotX, a.px + a.pw / 2, a.py + a.ph + 4, { t: 6, cor: C.mudo, align: 'center' });
}

/** Curva ABC (acumulado da perda) com as faixas A (80%) e B (95%). */
function grafAbc(doc, { x, y, w, h, itens }) {
  const a = areaGrafico(doc, { x, y, w, h, max: 1, fmt: (v) => `${N0.format(v * 100)}%` });
  const n = Math.max(1, itens.length);
  const xv = (i) => a.px + ((i + 0.5) / n) * a.pw;
  const pts = itens.map((it, i) => [xv(i), a.yv(it.acumulado)]);
  doc.setDrawColor(...SERIE.atual);
  doc.setLineWidth(0.55);
  for (let i = 1; i < pts.length; i++) doc.line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
  itens.forEach((it, i) => {
    const t = TRI[it.triagem];
    doc.setFillColor(255, 255, 255);
    doc.circle(pts[i][0], pts[i][1], n > 60 ? 0.7 : 1, 'F');
    doc.setFillColor(...t.cor);
    doc.circle(pts[i][0], pts[i][1], n > 60 ? 0.45 : 0.7, 'F');
  });
  linhaRef(doc, a, 0.8, 'classe A até 80%', 'left');
  linhaRef(doc, a, 0.95, 'classe B até 95%', 'left');
  texto(doc, `usinas, da que mais custa para a que menos custa (${n}) · cor = classificação de risco`, a.px + a.pw / 2, a.py + a.ph + 4, { t: 6, cor: C.mudo, align: 'center' });
}

/** Previsão de injeção: barra = previsão; traço = faixa p10–p90. */
function grafPrevisao(doc, { x, y, w, h, meses, prev, p10, p90 }) {
  const a = areaGrafico(doc, { x, y, w, h, ...escala(Math.max(...p90, ...prev) * 1.05, MWH) });
  const n = meses.length;
  const banda = a.pw / n;
  const bw = Math.min(9, banda * 0.5);
  meses.forEach((m, i) => {
    const cx = a.px + (i + 0.5) * banda;
    const yy = a.yv(prev[i]);
    doc.setFillColor(...SERIE.atual);
    doc.rect(cx - bw / 2, yy, bw, a.py + a.ph - yy, 'F');
    doc.setDrawColor(...C.tinta);
    doc.setLineWidth(0.3);
    doc.line(cx, a.yv(p10[i]), cx, a.yv(p90[i]));
    doc.line(cx - 1.5, a.yv(p10[i]), cx + 1.5, a.yv(p10[i]));
    doc.line(cx - 1.5, a.yv(p90[i]), cx + 1.5, a.yv(p90[i]));
    texto(doc, N0.format(prev[i] / 1000), cx, yy - 1.4 - (a.yv(p90[i]) < yy - 1 ? yy - a.yv(p90[i]) : 0), { t: 6, b: true, align: 'center' });
    texto(doc, m, cx, a.py + a.ph + 4, { t: 6, cor: C.mudo, align: 'center' });
  });
}

// ------------------------------------------------------------------ tabelas
function tabela(doc, autoTable, opts) {
  autoTable(doc, {
    theme: 'grid',
    margin: { left: M, right: M, top: TOPO, bottom: H - BASE + 2 },
    styles: { font: 'Geist', fontSize: 7, cellPadding: { top: 1.1, bottom: 1.1, left: 1.4, right: 1.4 }, textColor: C.tinta, lineColor: C.linha, lineWidth: 0.15, overflow: 'linebreak', valign: 'middle' },
    headStyles: { fillColor: C.cabeca, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 6.6 },
    alternateRowStyles: { fillColor: [250, 251, 251] },
    ...opts,
  });
  return doc.lastAutoTable.finalY;
}

/** Linhas da tabela de exames: valor nos 3 cenários, referência e marcação de alterado. */
export function exames(d) {
  const { ka, kc, ko, p, curva, curvaCl, curvaOt } = d;
  const min = p.cargaMinima ?? 0.9;
  const perfMin = p.performanceMinima ?? 0.8;
  const hz = p.horizonteMeses ?? 6;
  // [grupo] ou [nome, atual, clássico, otimizado, referência, fmt, regra(v) => 'A'|'B'|'' , melhor: 1 maior | -1 menor | 0]
  const L = [];
  const g = (s) => L.push({ grupo: s });
  const e = (nome, a, c, o, ref, fmt, fora = () => '', melhor = 0) => L.push({ nome, v: [a, c, o], ref, fmt, fora, melhor });
  g('Contrato e geração');
  e('Energia contratada (MWh/mês)', ka.contratadaKwhMes, kc?.contratadaKwhMes, ko?.contratadaKwhMes, 'tabela do contrato', mwh);
  e('Injetada média (MWh/mês)', ka.injetadaKwhMes, kc?.injetadaKwhMes, ko?.injetadaKwhMes, `média da ${d.onde}`, mwh);
  e('Performance da carteira (injetada ÷ contratada)', d.performance, kc ? d.performance : null, ko ? d.performance : null, `≥ ${pct(perfMin)}`, pct, (v) => (v < perfMin ? 'B' : ''));
  e('Usinas abaixo da performance mínima', d.perfBaixa, kc ? d.perfBaixa : null, ko ? d.perfBaixa : null, '0', f0, (v) => (v > 0 ? 'A' : ''));
  g('Carga dos contratos');
  e('Carga (compensável das UCs ÷ contratada)', ka.cargaAtual, kc?.cargaNova, ko?.cargaNova, `≥ ${pct(min)}`, pct, (v) => (v < min ? 'B' : ''));
  e('Usinas abaixo da carga mínima', d.abaixoAtual, d.abaixoCl, d.abaixoOt, '0', f0, (v) => (v > 0 ? 'A' : ''), -1);
  g(`Crédito e saldo · projeção de ${hz} meses`);
  e('Eficiência do crédito (compensado ÷ gerado)', ka.eficienciaAtual, kc?.eficienciaNova, ko?.eficienciaNova, 'quanto maior, melhor', pct, () => '', 1);
  e(`Crédito que sobra e vira saldo (MWh em ${hz} meses)`, ka.sobraAtualKwh, kc?.sobraNovoKwh, ko?.sobraNovoKwh, 'quanto menor, melhor', mwh, () => '', -1);
  e(`Consumo sem crédito (MWh em ${hz} meses)`, ka.descobertoAtualKwh, kc?.descobertoNovoKwh, ko?.descobertoNovoKwh, 'quanto menor, melhor', mwh, () => '', -1);
  e('Saldo de créditos hoje (MWh)', ka.saldoAtualKwh, kc?.saldoAtualKwh, ko?.saldoAtualKwh, `foto da ${d.onde}`, mwh);
  e(`Saldo em ${hz} meses, mesmo universo de UCs (MWh)`, ka.saldoFimUniversoAtualKwh, kc?.saldoFimUniversoNovoKwh, ko?.saldoFimUniversoNovoKwh, 'quanto menor, melhor', mwh, () => '', -1);
  e(`Saldo em ${hz} meses, UCs do rateio (MWh)`, ka.saldoFimAtualKwh, kc?.saldoFimNovoKwh, ko?.saldoFimNovoKwh, 'quanto menor, melhor', mwh, () => '', -1);
  e('Saldo que sai com as UCs retiradas (MWh)', null, kc?.saldoSaidaKwh, ko?.saldoSaidaKwh, 'consumido pela própria UC', mwh);
  e(`Crédito parado convertido em desconto (${hz} meses)`, null, kc?.saldoConvertidoRs, ko?.saldoConvertidoRs, 'já faz parte da economia: não somar', brl, () => '', 1);
  g('UCs');
  e('UCs no rateio', ka.ucsAtual, kc?.ucsNovo, ko?.ucsNovo, '—', f0);
  e('Incluir · Zerar · Transferidas', null, kc ? `${f0(kc.incluidas)} · ${f0(kc.zeradas)} · ${f0(kc.realocadas)}` : null, ko ? `${f0(ko.incluidas)} · ${f0(ko.zeradas)} · ${f0(ko.realocadas)}` : null, 'regras do rateio', (v) => v ?? '—');
  g('Estimativa financeira (R$/mês, tarifa das UCs)');
  e('Consumo pago sem crédito (custo na fatura)', curva.total.semCreditoAtualRs, curvaCl?.total.semCreditoNovoRs, curvaOt?.total.semCreditoNovoRs, 'quanto menor, melhor', brl, () => '', -1);
  e('Economia do novo rateio (sem crédito a menos na concessão)', null, curvaCl?.total.recuperavelRs, curvaOt?.total.recuperavelRs, 'quanto maior, melhor', brl, () => '', 1);
  e('Perda evitável (pago com crédito sobrando na usina)', curva.total.perdaAtualRs, curvaCl?.total.perdaNovoRs, curvaOt?.total.perdaNovoRs, 'o que o rateio resolve', brl, () => '', -1);
  e('Falta de geração (MWh/mês, sem crédito acima da sobra)', curva.total.faltaGeracaoAtualKwh, curvaCl?.total.faltaGeracaoNovoKwh, curvaOt?.total.faltaGeracaoNovoKwh, 'cobrar a geradora / mais GD', mwh);
  e('Crédito parado (vira saldo da empresa)', curva.total.creditoParadoAtualRs, curvaCl?.total.creditoParadoNovoRs, curvaOt?.total.creditoParadoNovoRs, 'quanto menor, melhor', brl, () => '', -1);
  e('Saldo ocioso acima do limite (R$, estoque)', curva.total.saldoOciosoRs, curvaCl?.total.saldoOciosoRs, curvaOt?.total.saldoOciosoRs, '0', brl, (v) => (v > 0 ? 'A' : ''));
  g('Qualidade do lote');
  e('Erros de validação', null, d.errosCl, d.errosOt, '0', f0, (v) => (v > 0 ? 'A' : ''), -1);
  e('Alertas de validação', null, d.alertasCl, d.alertasOt, 'cada um explicado', f0);
  e('UCs com tarifa implausível (corrigida no cálculo)', curva.total.ucsTarifaCorrigida, null, null, '0', f0, (v) => (v > 0 ? 'A' : ''));
  return L;
}

// ------------------------------------------------------------------ folhas
function folhaRosto(doc, d) {
  const { ka, kc, ko, p, emUso, nomeOt } = d;
  // cabeçalho grande
  doc.setFillColor(...C.cabeca);
  doc.rect(0, 0, W, 30, 'F');
  texto(doc, 'PRONTUÁRIO DO RATEIO GD', M, 12, { t: 15, b: true, cor: [255, 255, 255] });
  texto(doc, `Dossiê executivo · rateio atual × novo rateio (fórmula clássica e ${nomeOt}) · regras do rateio`, M, 18.5, { t: 7.6, cor: [205, 225, 230] });
  texto(doc, 'Nº DO PRONTUÁRIO', W - M, 10, { t: 5.8, b: true, cor: [205, 225, 230], align: 'right' });
  doc.setFont('courier', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(255, 255, 255);
  doc.text(d.numero, W - M, 15.5, { align: 'right' });
  texto(doc, `Emitido em ${dataBR(d.emissao)} às ${horaBR(d.emissao)}`, W - M, 20.5, { t: 6.6, cor: [205, 225, 230], align: 'right' });
  doc.setFillColor(...SERIE.classico);
  doc.rect(0, 30, W, 0.9, 'F');

  // 1. identificação
  let y = titulo(doc, 1, 'Identificação', 40);
  const campos = [
    ['Carteira', d.empresa === '*' ? 'Todas as empresas' : d.empresa || '—'],
    ['Competência', comp(d.res.competencia)],
    ['Origem dos dados', d.origem || '—'],
    ['Método em uso', emUso === 'otimizado' ? (d.res.params?.metodo === 'personalizado' ? 'Personalizado (ótimo por UC)' : 'Otimizado') : 'Fórmula clássica'],
    ['Usinas · UCs (atual)', `${f0(d.res.usinas.length)} · ${f0(ka.ucsAtual)}`],
    ['Contratada · injetada', `${mwh(ka.contratadaKwhMes)} · ${mwh(ka.injetadaKwhMes)} MWh/mês`],
    ['Regras do rateio', `carga ≥ ${pct0(p.cargaMinima ?? 0.9)} · perf. ≥ ${pct0(p.performanceMinima ?? 0.8)} · saldo ≤ ${p.saldoMesesMax ?? 12} m`],
    ['Horizonte da projeção', `${p.horizonteMeses ?? 6} meses${d.pjA ? ` (${d.pjA.pontos[0].mes} a ${d.pjA.pontos.at(-1).mes})` : ''}`],
  ];
  const cw = CW / 4;
  campos.forEach(([k, v], i) => {
    const cx = M + (i % 4) * cw;
    const cy = y + Math.floor(i / 4) * 11;
    caixa(doc, cx, cy, cw, 11);
    rotulo(doc, k, cx + 1.8, cy + 3.6);
    doc.setFont('Geist', 'bold');
    doc.setFontSize(7.6);
    const t = doc.getTextWidth(limpa(v)) > cw - 3.6 ? 6.4 : 7.6;
    texto(doc, v, cx + 1.8, cy + 8.3, { t, b: true, maxW: cw - 3.6 });
  });
  y += 30;

  // 2. classificação de risco
  y = titulo(doc, 2, 'Classificação de risco', y, 'cores de triagem por usina, pela perda evitável e pelas regras do rateio');
  const total = d.itens.length || 1;
  let bx = M;
  for (const t of TRIAGEM) {
    const n = d.porTriagem[t.k];
    if (!n) continue;
    const bw = (n / total) * CW;
    doc.setFillColor(...t.cor);
    doc.rect(bx, y, bw, 6, 'F');
    if (bw > 7) texto(doc, String(n), bx + bw / 2, y + 4.2, { t: 7, b: true, cor: t.texto, align: 'center' });
    bx += bw;
    doc.setFillColor(255, 255, 255);
    doc.rect(bx - 0.2, y, 0.4, 6, 'F');
  }
  y += 9.5;
  TRIAGEM.forEach((t, i) => {
    const cx = M + i * (CW / 5);
    quadrado(doc, cx, y - 2.6, 3, t.cor);
    texto(doc, `${t.nome} · ${t.prazo}`, cx + 4.2, y, { t: 6.8, b: true });
    texto(doc, `${d.porTriagem[t.k]} usina${d.porTriagem[t.k] === 1 ? '' : 's'}`, cx + 4.2, y + 3.4, { t: 6.4, cor: C.mudo });
  });
  y += 6.5;
  y = paragrafo(doc, 'Vermelho: classe A da perda evitável e fora da regra de performance ou de carga. Laranja: classe A ou performance abaixo do mínimo. Amarelo: classe B, carga abaixo do mínimo ou saldo acima do limite. Verde: alguma ação pendente. Azul: dentro das regras.', M, y, CW, { t: 6.4, cor: C.mudo }) + 3;

  // 3. sinais vitais
  y = titulo(doc, 3, 'Sinais vitais', y, 'novo rateio no método em uso; atual e outro método abaixo');
  const kn = emUso === 'otimizado' ? ko : kc, abrevOt = ABREV[nomeOt];
  const vitais = [
    ['Carga dos contratos', pct(kn?.cargaNova), `atual ${pct(ka.cargaAtual)} · ref. ≥ ${pct(p.cargaMinima ?? 0.9)}`, `cláss. ${pct(kc?.cargaNova)} · ${abrevOt} ${pct(ko?.cargaNova)}`],
    ['Eficiência do crédito', pct(kn?.eficienciaNova), `atual ${pct(ka.eficienciaAtual)}`, `cláss. ${pct(kc?.eficienciaNova)} · ${abrevOt} ${pct(ko?.eficienciaNova)}`],
    [`Saldo em ${p.horizonteMeses ?? 6} meses`, `${mwh(kn?.saldoFimUniversoNovoKwh)} MWh`, `atual ${mwh(ka.saldoFimUniversoAtualKwh)} MWh`, `cláss. ${mwh(kc?.saldoFimUniversoNovoKwh)} · ${abrevOt} ${mwh(ko?.saldoFimUniversoNovoKwh)}`],
    ['Performance da carteira', pct(d.performance), `ref. ≥ ${pct(p.performanceMinima ?? 0.8)}`, `${d.perfBaixa} usina(s) abaixo`],
  ];
  const vw = (CW - 3 * 2.5) / 4;
  vitais.forEach(([k, v, s1, s2], i) => {
    const cx = M + i * (vw + 2.5);
    caixa(doc, cx, y, vw, 22, { fundo: C.fundo, borda: C.linha });
    doc.setFillColor(...C.cabeca);
    doc.rect(cx, y, vw, 0.8, 'F');
    rotulo(doc, k, cx + 2.4, y + 5);
    texto(doc, v, cx + 2.4, y + 12.6, { t: 13, b: true, cor: C.cabeca, maxW: vw - 4 });
    texto(doc, s1, cx + 2.4, y + 16.8, { t: 6, cor: C.mudo, maxW: vw - 4 });
    texto(doc, s2, cx + 2.4, y + 19.9, { t: 6, cor: C.mudo, maxW: vw - 4 });
  });
  y += 27;

  // 4. impressão clínica (dossiê executivo)
  y = titulo(doc, 4, 'Impressão clínica · resumo executivo', y);
  for (const s of resumoExecutivo(d)) {
    doc.setFillColor(...C.cabeca);
    doc.circle(M + 1.2, y - 1.1, 0.6, 'F');
    y = paragrafo(doc, s, M + 3.5, y, CW - 3.5, { t: 7.6 }) + 1.2;
  }
  y += 1.5;

  // 5. conduta prioritária
  y = titulo(doc, 5, 'Conduta prioritária', y, 'usinas em vermelho e laranja, da maior perda para a menor');
  const progn = prognostico(d);
  const reserva = 14 + progn.length * 7.5;
  const prior = d.itens.filter((x) => x.triagem === 'vermelho' || x.triagem === 'laranja').slice(0, Math.max(2, Math.floor((BASE - y - reserva) / 8.4)));
  for (const it of prior) {
    if (y > BASE - reserva) break;
    const t = TRI[it.triagem];
    quadrado(doc, M, y - 2.7, 3, t.cor);
    texto(doc, it.nome, M + 4.6, y, { t: 7.4, b: true, maxW: 92 });
    texto(doc, `${t.nome} · perda evitável ${brl(it.perdaAtualRs)}/mês → ${brl(it.perdaNovoRs)}`, W - M, y, { t: 6.8, cor: C.mudo, align: 'right' });
    y = paragrafo(doc, it.acoes[0]?.texto || 'Acompanhar.', M + 4.6, y + 3.4, CW - 4.6, { t: 6.6, cor: C.mudo }) + 1.6;
  }
  if (!prior.length) {
    texto(doc, 'Nenhuma usina em vermelho ou laranja nesta competência.', M, y, { t: 7.4, cor: C.mudo });
    y += 5;
  }
  const resto = d.itens.filter((x) => x.triagem === 'vermelho' || x.triagem === 'laranja').length - prior.length;
  if (resto > 0) {
    texto(doc, `+ ${resto} usina(s) em vermelho ou laranja no Anexo I.`, M + 4.6, y, { t: 6.6, cor: C.mudo });
    y += 4;
  }
  y += 2;

  // prognóstico
  y = titulo(doc, 0, `Prognóstico · ${d.p.horizonteMeses ?? 6} meses`, y, d.pjA ? `${d.pjA.pontos[0].mes} a ${d.pjA.pontos.at(-1).mes}` : '');
  for (const { k, s } of progn) {
    if (k) marcaSerie(doc, k, M, y + 0.4);
    else {
      doc.setFillColor(...C.cabeca);
      doc.circle(M + 2, y - 1.1, 0.8, 'F');
    }
    y = paragrafo(doc, s, M + 6, y, CW - 6, { t: 7.2 }) + 1.4;
  }
}

/** Uma frase por cenário e o método recomendado (fatos da projeção do motor). */
export function prognostico(d) {
  const { ka, kc, ko, pjA, pjCl, pjOt } = d;
  const fim = (pj, campo) => pj?.pontos?.at(-1)?.[campo];
  const out = [];
  if (pjA) out.push({ k: 'atual', s: `Mantido o rateio atual: o saldo vai de ${mwh(pjA.aberturaAtualKwh)} para ${mwh(fim(pjA, 'saldoAtualKwh'))} MWh; ${mwh(ka.sobraAtualKwh)} MWh de crédito sobram e ${mwh(ka.descobertoAtualKwh)} MWh de consumo ficam sem crédito no período.` });
  if (pjCl && kc) out.push({ k: 'classico', s: `Novo rateio pela fórmula clássica: saldo de ${mwh(pjCl.aberturaNovoKwh)} para ${mwh(fim(pjCl, 'saldoNovoKwh'))} MWh; sobra ${mwh(kc.sobraNovoKwh)} MWh e consumo sem crédito ${mwh(kc.descobertoNovoKwh)} MWh; eficiência ${pct(kc.eficienciaNova)}.` });
  if (pjOt && ko) out.push({ k: 'otimizado', s: `Novo rateio ${d.nomeOt}: saldo de ${mwh(pjOt.aberturaNovoKwh)} para ${mwh(fim(pjOt, 'saldoNovoKwh'))} MWh; sobra ${mwh(ko.sobraNovoKwh)} MWh e consumo sem crédito ${mwh(ko.descobertoNovoKwh)} MWh; eficiência ${pct(ko.eficienciaNova)}.` });
  if (kc && ko) {
    // mesmo critério da tela: o que a empresa paga à distribuidora. A eficiência não serve: usar o saldo parado economiza e a reduz
    const ganho = d.curvaCl.total.semCreditoNovoRs - d.curvaOt.total.semCreditoNovoRs, aMenos = (a, b, de) => (a - b >= 500 ? `; ${mwh(a - b)} MWh a menos de ${de}` : '');
    const rec = Math.abs(ganho) < 1
      ? 'Os dois métodos deixam o mesmo valor a pagar: a fórmula clássica, a da planilha de rateio, basta.'
      : ganho > 0
        ? `Recomendado: método ${d.nomeOt}, ${brl(ganho)}/mês a menos pagos à distribuidora do que na fórmula clássica, com as mesmas UCs, ações e regras do rateio${aMenos(kc.descobertoNovoKwh, ko.descobertoNovoKwh, 'consumo sem crédito')}${aMenos(kc.saldoFimUniversoNovoKwh, ko.saldoFimUniversoNovoKwh, 'saldo parado')}.`
        : `Recomendado: fórmula clássica, ${brl(-ganho)}/mês a menos pagos à distribuidora do que no método ${d.nomeOt}.`;
    out.push({ k: null, s: rec });
  }
  return out;
}

/** Frases do resumo executivo (só fatos do cálculo, sem promessa). */
export function resumoExecutivo(d) {
  const { ka, kc, ko, p, curva, emUso, nomeOt } = d;
  const hz = p.horizonteMeses ?? 6;
  const out = [];
  out.push(`Carteira com ${plural(d.res.usinas.length, 'usina')} e ${plural(ka.ucsAtual, 'UC')} no rateio atual: ${mwh(ka.contratadaKwhMes)} MWh/mês contratados e ${mwh(ka.injetadaKwhMes)} MWh/mês injetados (performance ${pct(d.performance)}; ${d.perfBaixa} usina(s) abaixo de ${pct(p.performanceMinima ?? 0.8)}).`);
  out.push(`Carga dos contratos: ${pct(ka.cargaAtual)} no rateio atual, ${pct(kc?.cargaNova)} na fórmula clássica e ${pct(ko?.cargaNova)} no ${nomeOt}. Usinas abaixo do mínimo de ${pct(p.cargaMinima ?? 0.9)}: ${f0(d.abaixoAtual)} hoje e ${f0(emUso === 'otimizado' ? d.abaixoOt : d.abaixoCl)} no novo rateio.`);
  if (kc && ko) {
    const melhor = ko.eficienciaNova > kc.eficienciaNova + 1e-4 ? 'otimizado' : kc.eficienciaNova > ko.eficienciaNova + 1e-4 ? 'classico' : null;
    out.push(`Eficiência do crédito: ${pct(ka.eficienciaAtual)} hoje, ${pct(kc.eficienciaNova)} na fórmula clássica e ${pct(ko.eficienciaNova)} no ${nomeOt}${melhor ? `; o ${melhor === 'otimizado' ? nomeOt : 'método clássico'} aproveita mais o crédito gerado` : '; os dois métodos empatam'}.`);
  }
  const kn = emUso === 'otimizado' ? ko : kc;
  if (kn) out.push(`Saldo em ${hz} meses no mesmo universo de UCs: ${mwh(ka.saldoFimUniversoAtualKwh)} MWh mantendo o rateio atual e ${mwh(kn.saldoFimUniversoNovoKwh)} MWh com o novo (${kn.saldoFimUniversoNovoKwh <= ka.saldoFimUniversoAtualKwh ? `${mwh(ka.saldoFimUniversoAtualKwh - kn.saldoFimUniversoNovoKwh)} MWh de crédito parado a menos` : `${mwh(kn.saldoFimUniversoNovoKwh - ka.saldoFimUniversoAtualKwh)} MWh a mais`}).`);
  if (kn) out.push(`Movimentação de UCs: incluir ${f0(kn.incluidas)}, zerar ${f0(kn.zeradas)} e transferir ${f0(kn.realocadas)}; ${f0(kn.ucsNovo)} UCs ficam no rateio.`);
  const { curvaCl, curvaOt } = d;
  out.push(`Consumo pago à distribuidora sem crédito: ${brl(curva.total.semCreditoAtualRs)}/mês hoje${curvaCl ? `, ${brl(curvaCl.total.semCreditoNovoRs)} na fórmula clássica` : ''}${curvaOt ? ` e ${brl(curvaOt.total.semCreditoNovoRs)} no ${nomeOt}` : ''}; economia estimada do novo rateio de ${brl(curvaCl?.total.recuperavelRs)}/mês (clássico) e ${brl(curvaOt?.total.recuperavelRs)}/mês (${nomeOt}), média dos ${hz} meses projetados; boa parte vem do saldo acumulado sendo usado, que diminui com o tempo.`);
  out.push(`Perda evitável (consumo pago enquanto sobra crédito na mesma usina): ${brl(curva.total.perdaAtualRs)}/mês hoje e ${brl(curva.total.perdaNovoRs)}/mês com o novo rateio; ${curva.concentracao.usinasA} usina(s) somam ${pct(curva.concentracao.fracaoPerda)} dela. Falta de geração de ${mwh(curva.total.faltaGeracaoAtualKwh)} MWh/mês não é resolvida pelo rateio.`);
  const erros = emUso === 'otimizado' ? d.errosOt : d.errosCl;
  const ressalvas = resumoDasRessalvas(d.res.validacoes);
  out.push(erros ? `Validação: ${plural(erros, 'erro')} a corrigir antes do envio à distribuidora.`
    : ressalvas ? `Validação: nenhum erro, mas confira antes do envio à distribuidora: ${ressalvas} (detalhe na seção de validação).` : 'Validação: nenhum erro; lote apto para envio à distribuidora.');
  return out;
}

function folhaExames(doc, autoTable, d) {
  let y = titulo(doc, 6, 'Exames · indicadores do rateio', TOPO + 4, 'A = acima e B = abaixo da referência; negrito = melhor dos dois métodos');
  const L = exames(d);
  const corpo = L.map((l) => (l.grupo ? [{ content: l.grupo.toUpperCase(), colSpan: 5, styles: { fillColor: C.cabecaClaro, textColor: C.cabeca, fontStyle: 'bold', fontSize: 6.2 } }] : [l.nome, ...l.v.map((v) => (v == null ? '—' : `${l.fmt(v)}${typeof v === 'number' && l.fora(v) ? `  ${l.fora(v)}` : ''}`)), l.ref]));
  const meta = L.map((l) => {
    if (l.grupo || !l.melhor) return null;
    const [, c, o] = l.v;
    if (!ok(c) || !ok(o) || Math.abs(c - o) < 1e-9) return null;
    return (o - c) * l.melhor > 0 ? 3 : 2;
  });
  y = tabela(doc, autoTable, {
    startY: y,
    head: [['Exame', 'Rateio atual', 'Novo · clássico', NOME_SERIE.otimizado, 'Referência']],
    body: corpo,
    columnStyles: { 0: { cellWidth: 69 }, 1: { halign: 'right', cellWidth: 26 }, 2: { halign: 'right', cellWidth: 26 }, 3: { halign: 'right', cellWidth: 29 }, 4: { textColor: C.mudo, fontSize: 6.4 } },
    didParseCell: (h) => {
      if (h.section !== 'body') return;
      const l = L[h.row.index];
      if (!l || l.grupo) return;
      const ci = h.column.index;
      if (ci >= 1 && ci <= 3) {
        const v = l.v[ci - 1];
        if (typeof v === 'number' && l.fora(v)) h.cell.styles.textColor = C.alto;
        if (meta[h.row.index] === ci) h.cell.styles.fontStyle = 'bold';
      }
    },
    didDrawCell: (h) => {
      if (h.section !== 'head' || h.column.index < 1 || h.column.index > 3) return;
      const k = ['atual', 'classico', 'otimizado'][h.column.index - 1];
      doc.setFillColor(...SERIE[k]);
      doc.rect(h.cell.x, h.cell.y + h.cell.height - 0.8, h.cell.width, 0.8, 'F');
    },
  });
  y += 6;
  if (y < BASE - 40) folhaConcessoes(doc, autoTable, d, y);
  else {
    doc.addPage();
    folhaConcessoes(doc, autoTable, d, TOPO + 4);
  }
}

function folhaConcessoes(doc, autoTable, d, y0) {
  const cl = new Map((d.cl?.concessoes || []).map((c) => [c.distribuidora, c]));
  const ot = new Map((d.ot?.concessoes || []).map((c) => [c.distribuidora, c]));
  const base = d.res.concessoes || [];
  const y = titulo(doc, 7, 'Exame por concessão', y0, 'UC em duas usinas conta uma vez');
  tabela(doc, autoTable, {
    startY: y,
    head: [['Concessão', 'Usinas', 'Contratada', 'Injetada', 'Carga atual', 'Carga cláss.', `Carga ${ABREV[d.nomeOt]}`, 'Saldo hoje', 'Abertura novo', 'Novas alocadas']],
    body: base.map((c) => [c.distribuidora || '—', f0(c.usinas), mwh(c.contratadaKwhMes), mwh(c.injetadaKwhMes), pct(c.cargaAtual), pct(cl.get(c.distribuidora)?.cargaNova), pct(ot.get(c.distribuidora)?.cargaNova), mwh(c.saldoAtualKwh), mwh(c.saldoAberturaNovoKwh), f0(c.novasAlocadas)]),
    columnStyles: { 0: { cellWidth: 38 }, ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => [i, { halign: 'right' }])) },
    didParseCell: (h) => {
      if (h.section !== 'body' || h.column.index < 4 || h.column.index > 6) return;
      const c = base[h.row.index];
      const v = h.column.index === 4 ? c.cargaAtual : h.column.index === 5 ? cl.get(c.distribuidora)?.cargaNova : ot.get(c.distribuidora)?.cargaNova;
      if (ok(v) && v < (d.p.cargaMinima ?? 0.9) - TOL_CARGA) h.cell.styles.textColor = C.alto;
    },
  });
  texto(doc, 'MWh e MWh/mês. Carga em vermelho: abaixo do mínimo.', M, doc.lastAutoTable.finalY + 4, { t: 6.2, cor: C.mudo });
}

function folhaImagens1(doc, d) {
  let y = titulo(doc, 8, 'Exames de imagem · evolução do saldo e do crédito', TOPO + 4);
  const meses = (d.pjA?.pontos || []).map((x) => x.mes);
  const tem = (k) => (k === 'classico' ? d.pjCl : k === 'otimizado' ? d.pjOt : d.pjA);
  const ks = ['atual', 'classico', 'otimizado'].filter((k) => tem(k));
  const serie = (k, campoAtual, campoNovo) => ({ k, valores: (tem(k)?.pontos || []).map((x) => (k === 'atual' ? x[campoAtual] : x[campoNovo])) });
  if (!meses.length) return;
  texto(doc, 'Saldo de créditos projetado (MWh)', M, y, { t: 8, b: true });
  legendaDireita(doc, ks, y);
  grafLinhas(doc, { x: M, y: y + 2, w: CW, h: 62, meses, series: ks.map((k) => serie(k, 'saldoAtualKwh', 'saldoNovoKwh')), fmtFim: (v) => `${mwh(v)} MWh` });
  y += 70;
  texto(doc, 'Consumo sem crédito por mês (MWh)', M, y, { t: 8, b: true });
  texto(doc, 'pago à distribuidora por falta de crédito', W - M, y, { t: 6.4, cor: C.mudo, align: 'right' });
  grafBarras(doc, { x: M, y: y + 2, w: CW, h: 50, meses, series: ks.map((k) => serie(k, 'descobertoAtualKwh', 'descobertoNovoKwh')) });
  y += 57;
  texto(doc, 'Crédito que sobra e vira saldo por mês (MWh)', M, y, { t: 8, b: true });
  texto(doc, 'crédito gerado sem consumo para compensar no mês', W - M, y, { t: 6.4, cor: C.mudo, align: 'right' });
  grafBarras(doc, { x: M, y: y + 2, w: CW, h: 50, meses, series: ks.map((k) => serie(k, 'sobraAtualKwh', 'sobraNovoKwh')) });
  y += 56;
  legenda(doc, ks, M, y);
  y += 4;
  // tabela de leitura (valores do traçado)
  const linhasTab = [];
  for (const k of ks) {
    const pj = tem(k);
    linhasTab.push([NOME_SERIE[k], ...pj.pontos.map((x) => mwh(k === 'atual' ? x.saldoAtualKwh : x.saldoNovoKwh))]);
  }
  return { meses, linhasTab, y };
}

function folhaImagens2(doc, d) {
  const p = d.p;
  let y = titulo(doc, 9, 'Exames de imagem · carga e performance por usina', TOPO + 4);
  const ordem = [...d.itens].sort((a, b) => b.cargaAtual - a.cargaAtual);
  const ks = ['atual', 'classico', 'otimizado'].filter((k) => k === 'atual' || (k === 'classico' ? d.cl : d.ot));
  const valores = { atual: ordem.map((x) => x.cargaAtual), classico: ordem.map((x) => x.cargaCl), otimizado: ordem.map((x) => x.cargaOt) };
  const todos = ks.flatMap((k) => valores[k]).filter(ok).sort((a, b) => a - b);
  const p95 = todos.length ? todos[Math.min(todos.length - 1, Math.floor(todos.length * 0.95))] : 1;
  const eixo = percentual(Math.min(3, Math.max(1, p95 * 1.05)));
  texto(doc, 'Carga do contrato por usina (compensável das UCs ÷ contratada)', M, y, { t: 8, b: true });
  legendaDireita(doc, ks, y);
  grafFaixa(doc, { x: M, y: y + 2, w: CW, h: 70, eixo, ref: p.cargaMinima ?? 0.9, refRot: `mínimo ${pct(p.cargaMinima ?? 0.9)}`, series: ks.map((k, i) => ({ k, valores: valores[k], ordem: i === 0 ? 'maior para a menor carga atual' : '' })) });
  y += 75;
  // distribuição (tabela de leitura do gráfico)
  const min = p.cargaMinima ?? 0.9;
  const faixas = [['abaixo de ' + pct(min), (v) => v < min - TOL_CARGA], [`${pct(min)} a 100%`, (v) => v >= min - TOL_CARGA && v <= 1.005], ['acima de 100%', (v) => v > 1.005]];
  const dist = ks.map((k) => [NOME_SERIE[k], ...faixas.map(([, f]) => f0(valores[k].filter((v) => ok(v) && f(v)).length))]);
  texto(doc, `Usinas por faixa de carga · ▲ no topo = carga acima de ${eixo.fmt(eixo.max)}`, M, y + 2, { t: 6.6, cor: C.mudo });
  y += 4;
  const xs = [M, M + 60, M + 100, M + 140];
  [['Cenário', ...faixas.map((f) => f[0])], ...dist].forEach((row, i) => {
    row.forEach((c, j) => texto(doc, c, xs[j] + (j ? 34 : 0), y + 3.6 + i * 3.8, { t: 6.8, b: i === 0, cor: i === 0 ? C.mudo : C.tinta, align: j ? 'right' : 'left' }));
  });
  y += 24;
  const perf = [...d.itens].filter((x) => x.contratadaKwh > 0).sort((a, b) => b.performance - a.performance);
  texto(doc, 'Performance por usina (injetada ÷ contratada)', M, y, { t: 8, b: true });
  texto(doc, `${d.perfBaixa} usina(s) abaixo de ${pct(p.performanceMinima ?? 0.8)}: carga limitada e cobrança da geradora`, W - M, y, { t: 6.4, cor: C.mudo, align: 'right' });
  grafBarrasFinas(doc, { x: M, y: y + 2, w: CW, h: 62, valores: perf.map((x) => Math.min(x.performance, 1.6)), eixo: percentual(Math.min(1.6, Math.max(1, ...perf.map((x) => x.performance)))), ref: p.performanceMinima ?? 0.8, refRot: `mínimo ${pct(p.performanceMinima ?? 0.8)}`, cor: C.cabeca, rotX: `usinas, da maior para a menor performance (${perf.length})` });
  y += 68;
  paragrafo(doc, `Energia contratada e não entregue: ${mwh(d.curva.total.aCobrarKwh)} MWh/mês nas usinas abaixo de ${pct(p.performanceMinima ?? 0.8)} (base para a cobrança da geradora); ${mwh(d.curva.total.naoEntregueKwh)} MWh/mês somando todas.`, M, y + 2, CW, { t: 7, cor: C.mudo });
}

function folhaImagens3(doc, autoTable, d) {
  let y = titulo(doc, 10, 'Exames de imagem · curva ABC e previsão', TOPO + 4);
  texto(doc, 'Curva ABC da perda evitável (acumulado)', M, y, { t: 8, b: true });
  texto(doc, `${d.curva.concentracao.usinasA} usina(s) = ${pct(d.curva.concentracao.fracaoPerda)} da perda`, W - M, y, { t: 6.4, cor: C.mudo, align: 'right' });
  grafAbc(doc, { x: M, y: y + 2, w: CW, h: 58, itens: d.itens });
  y += 64;
  const top = d.itens.filter((x) => x.perdaAtualRs > 0).slice(0, 10);
  y = tabela(doc, autoTable, {
    startY: y,
    head: [['#', 'Usina (10 maiores perdas evitáveis)', 'Risco', 'Perda hoje', 'Clássico', maiuscula(d.nomeOt), 'Tarifa R$/kWh']],
    body: top.map((it, i) => [String(i + 1), it.nome, TRI[it.triagem].nome, brl(it.perdaAtualRs), brl(d.curvaCl?.itens.find((x) => x.id === it.id)?.perdaNovoRs), brl(d.curvaOt?.itens.find((x) => x.id === it.id)?.perdaNovoRs), `${N2.format(it.tarifa)}${it.ucsTarifaCorrigida ? ' †' : ''}`]),
    columnStyles: { 0: { cellWidth: 7, halign: 'right' }, 1: { cellWidth: 70 }, 2: { cellWidth: 17 }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
    didParseCell: (h) => {
      if (h.section === 'body' && h.column.index === 2) {
        const t = TRI[top[h.row.index].triagem];
        h.cell.styles.fillColor = t.cor;
        h.cell.styles.textColor = t.texto;
        h.cell.styles.fontStyle = 'bold';
      }
    },
  });
  y += 3;
  y = paragrafo(doc, `R$/mês. † tarifa implausível na ${d.onde}: no cálculo vale a mediana da distribuidora. Perda evitável = consumo pago à distribuidora no mês em que sobrou crédito na mesma usina (o menor dos dois) × tarifa das UCs. O consumo sem crédito acima da sobra é falta de geração e o crédito que sobra vira saldo da empresa: nenhum dos dois entra na perda.`, M, y + 1, CW, { t: 6.2, cor: C.mudo }) + 4;
  const lista = d.previsao;
  if (!lista.length) {
    paragrafo(doc, d.importada ? 'Previsão de injeção: vale a injetada prevista da planilha; sem ela, a média em todos os meses.' : 'Previsão de injeção: aparece quando houver histórico de injeção da base guardado (dados fictícios usam a média em todos os meses).', M, y, CW, { t: 7, cor: C.mudo });
    return;
  }
  if (y > BASE - 62) {
    doc.addPage();
    y = TOPO + 4;
  }
  const meses = lista[0].meses.map((m) => comp(m.competencia));
  const tot = (campo) => lista[0].meses.map((_, k) => soma(lista, (u) => u.meses[k]?.[campo]));
  texto(doc, 'Previsão de injeção · todas as usinas (MWh)', M, y, { t: 8, b: true });
  texto(doc, 'barra = previsão; traço = faixa de 80% (p10–p90)', W - M, y, { t: 6.4, cor: C.mudo, align: 'right' });
  grafPrevisao(doc, { x: M, y: y + 2, w: CW, h: 52, meses, prev: tot('previstaKwh'), p10: tot('p10Kwh'), p90: tot('p90Kwh') });
}

function folhaDiagnostico(doc, autoTable, d) {
  let y = titulo(doc, 11, 'Hipóteses diagnósticas', TOPO + 4, 'códigos próprios do rateio GD');
  y = tabela(doc, autoTable, {
    startY: y,
    head: [['Código', 'Problema', 'Critério', 'Casos', 'Risco', 'Conduta']],
    body: d.problemas.map((x) => [x.cod, x.nome, x.criterio, `${f0(x.n)} ${x.un}`, TRI[x.n ? x.triagem : 'azul'].nome, x.conduta]),
    columnStyles: { 0: { cellWidth: 13, font: 'courier', fontStyle: 'bold' }, 1: { cellWidth: 36, fontStyle: 'bold' }, 2: { cellWidth: 34, textColor: C.mudo, fontSize: 6.4 }, 3: { cellWidth: 17, halign: 'right' }, 4: { cellWidth: 17 }, 5: { fontSize: 6.6 } },
    didParseCell: (h) => {
      if (h.section === 'body' && h.column.index === 4) {
        const x = d.problemas[h.row.index];
        const t = TRI[x.n ? x.triagem : 'azul'];
        h.cell.styles.fillColor = t.cor;
        h.cell.styles.textColor = t.texto;
        h.cell.styles.fontStyle = 'bold';
      }
    },
  });
  y += 7;
  y = titulo(doc, 12, 'Prescrição · movimentação de UCs', y, 'iguais nos dois métodos: muda só o percentual');
  const [inc, man, zer] = d.acoes;
  const presc = [
    ['Incluir', inc, `UCs novas da ${d.novasDe}, sem saldo, e reincluídas`],
    ['Manter', man, 'permanecem na usina com o novo percentual'],
    ['Zerar', zer, 'rateio 0 pelos motivos abaixo'],
  ];
  y = tabela(doc, autoTable, {
    startY: y,
    head: [['', 'Ação', 'UCs', 'Compensável (MWh/mês)', 'Saldo (MWh)', 'Observação']],
    body: [
      ...presc.map(([a, x, obs]) => ['', a, f0(x.ucs), mwh(x.compensavelKwh), mwh(x.saldoKwh), obs]),
      ...d.motivosZerar.map((m) => ['', `   Zerar · ${m.texto}`, f0(m.ucs), mwh(m.compensavelKwh), mwh(m.saldoKwh), '']),
    ],
    columnStyles: { 0: { cellWidth: 7 }, 1: { cellWidth: 62, fontStyle: 'bold' }, 2: { halign: 'right', cellWidth: 16 }, 3: { halign: 'right', cellWidth: 30 }, 4: { halign: 'right', cellWidth: 22 }, 5: { textColor: C.mudo, fontSize: 6.4 } },
    didParseCell: (h) => {
      if (h.section === 'body' && h.row.index >= 3) {
        h.cell.styles.fontStyle = 'normal';
        h.cell.styles.textColor = C.mudo;
      }
    },
    didDrawCell: (h) => {
      if (h.section !== 'body' || h.column.index !== 0 || h.row.index >= 3) return;
      // caixa de checagem da prescrição
      doc.setDrawColor(...C.tinta);
      doc.setLineWidth(0.25);
      doc.rect(h.cell.x + 2, h.cell.y + h.cell.height / 2 - 1.5, 3, 3, 'S');
    },
  });
  y += 7;
  if (y > BASE - 40) {
    doc.addPage();
    y = TOPO + 4;
  }
  y = titulo(doc, 13, 'Validação do lote', y, 'critério de pronto: 0 erro; cada alerta explicado');
  const v = d.res.validacoes || [];
  tabela(doc, autoTable, {
    startY: y,
    head: [['Código', 'Verificação', 'Resultado', 'Detalhe']],
    body: v.map((x) => [x.codigo, limpa(x.descricao), { ok: 'OK', erro: 'ERRO', alerta: 'ALERTA', info: 'INFO' }[x.severidade] || String(x.severidade).toUpperCase(), (() => { const t = limpa(x.detalhe); return t.length > 280 ? `${t.slice(0, 277)}…` : t; })()]),
    columnStyles: { 0: { cellWidth: 13, font: 'courier' }, 1: { cellWidth: 62 }, 2: { cellWidth: 17, fontStyle: 'bold' }, 3: { fontSize: 6.3, textColor: C.mudo } },
    didParseCell: (h) => {
      if (h.section === 'body' && h.column.index === 2) {
        const s = v[h.row.index].severidade;
        h.cell.styles.textColor = s === 'erro' ? C.alto : s === 'alerta' ? [180, 83, 9] : s === 'info' ? C.mudo : [21, 128, 61];
      }
    },
  });
  // avisos dos dados (foto da base, base de faturas, correções do cálculo): todos, gerais primeiro
  const av = [...d.avisos.filter((a) => !a.usina), ...d.avisos.filter((a) => a.usina)];
  if (av.length) {
    y = doc.lastAutoTable.finalY + 7;
    if (y > BASE - 30) {
      doc.addPage();
      y = TOPO + 4;
    }
    y = titulo(doc, 14, 'Avisos dos dados', y, `${N0.format(av.length)} aviso(s): conferir na base; nada foi alterado lá`);
    tabela(doc, autoTable, {
      startY: y,
      head: [['Usina', 'Aviso']],
      body: av.map((a) => [a.usina ? limpa(a.usina) : 'Geral', limpa(a.texto)]),
      columnStyles: { 0: { cellWidth: 48, fontStyle: 'bold' }, 1: { fontSize: 6.5 } },
    });
  }
}

function folhaEvolucao(doc, d) {
  // pequenos múltiplos: saldo projetado das 12 usinas prioritárias nos 3 cenários
  const alvo = d.itens.filter((x) => x.perdaAtualRs > 0).slice(0, 12);
  if (!alvo.length) return;
  doc.addPage();
  let y = titulo(doc, 14, 'Evolução · saldo projetado das usinas prioritárias', TOPO + 4, 'MWh; mesma escala em cada quadro não é garantida');
  const ks = ['atual', 'classico', 'otimizado'].filter((k) => k === 'atual' || (k === 'classico' ? d.cl : d.ot));
  legenda(doc, ks, M, y);
  y += 4;
  const pj = (r, id) => r?.projecoes?.find((x) => x.escopo === id);
  const cols = 3;
  const gw = (CW - (cols - 1) * 4) / cols;
  const gh = 56;
  alvo.forEach((it, i) => {
    const cx = M + (i % cols) * (gw + 4);
    const cy = y + Math.floor(i / cols) * (gh + 6);
    const t = TRI[it.triagem];
    quadrado(doc, cx, cy - 0.4, 2.6, t.cor);
    texto(doc, it.nome, cx + 3.6, cy + 1.8, { t: 6.6, b: true, maxW: gw - 4 });
    texto(doc, `${t.nome} · carga ${pct(it.cargaAtual)} → ${pct(d.emUso === 'otimizado' ? it.cargaOt : it.cargaCl)}`, cx + 3.6, cy + 4.8, { t: 5.8, cor: C.mudo, maxW: gw - 4 });
    const pa = pj(d.res, it.id);
    if (!pa) return;
    const series = ks.map((k) => {
      const r = k === 'classico' ? d.cl : k === 'otimizado' ? d.ot : d.res;
      const q = pj(r, it.id);
      return { k, valores: (q?.pontos || []).map((x) => (k === 'atual' ? x.saldoAtualKwh : x.saldoNovoKwh)) };
    });
    grafLinhas(doc, { x: cx - 2, y: cy + 6, w: gw + 2, h: gh - 6, meses: pa.pontos.map((x) => x.mes.slice(0, 3)), series, fmtFim: (v) => mwh(v), fimW: 13, tx: 5.2 });
  });
}

function folhaAnexo(doc, autoTable, d) {
  doc.addPage();
  const y = titulo(doc, 15, 'Anexo I · ficha de triagem por usina', TOPO + 4, 'ordem: maior perda primeiro');
  const itens = d.itens;
  tabela(doc, autoTable, {
    startY: y,
    head: [['#', 'Risco', 'Usina', 'Distribuidora', 'Perf.', 'Carga atual', 'Cláss.', maiuscula(ABREV[d.nomeOt]), 'Saldo hoje (MWh)', 'Perda evit. R$/mês', 'Conduta principal']],
    body: itens.map((it, i) => [String(i + 1), TRI[it.triagem].nome, it.nome, it.distribuidora || '—', pct(it.performance), pct(it.cargaAtual), pct(it.cargaCl), pct(it.cargaOt), mwh(d.res.usinas.find((u) => u.id === it.id)?.saldoAtualKwh), brl(it.perdaAtualRs), it.acoes[0]?.texto || 'Dentro das regras.']),
    styles: { font: 'Geist', fontSize: 5.9, cellPadding: 0.9, textColor: C.tinta, lineColor: C.linha, lineWidth: 0.12, overflow: 'linebreak', valign: 'middle' },
    headStyles: { fillColor: C.cabeca, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 5.8 },
    columnStyles: { 0: { cellWidth: 6, halign: 'right' }, 1: { cellWidth: 13 }, 2: { cellWidth: 38, fontStyle: 'bold' }, 3: { cellWidth: 19 }, 4: { cellWidth: 10, halign: 'right' }, 5: { cellWidth: 11, halign: 'right' }, 6: { cellWidth: 10, halign: 'right' }, 7: { cellWidth: 10, halign: 'right' }, 8: { cellWidth: 13, halign: 'right' }, 9: { cellWidth: 16, halign: 'right' }, 10: { fontSize: 5.4, textColor: C.mudo } },
    didParseCell: (h) => {
      if (h.section !== 'body') return;
      const it = itens[h.row.index];
      if (h.column.index === 1) {
        const t = TRI[it.triagem];
        h.cell.styles.fillColor = t.cor;
        h.cell.styles.textColor = t.texto;
        h.cell.styles.fontStyle = 'bold';
      }
      if (h.column.index === 4 && it.contratadaKwh > 0 && it.performance < (d.p.performanceMinima ?? 0.8)) h.cell.styles.textColor = C.alto;
      if (h.column.index >= 5 && h.column.index <= 7) {
        const v = [it.cargaAtual, it.cargaCl, it.cargaOt][h.column.index - 5];
        if (ok(v) && it.contratadaKwh > 0 && v < (d.p.cargaMinima ?? 0.9) - TOL_CARGA) h.cell.styles.textColor = C.alto;
      }
    },
  });
}

function folhaTermo(doc, d) {
  let y = doc.lastAutoTable.finalY + 10;
  if (y > BASE - 70) {
    doc.addPage();
    y = TOPO + 4;
  }
  y = titulo(doc, 16, 'Método, fontes e responsabilidade', y);
  const notas = [
    d.importada ? 'Fontes: foto do rateio, saldos, consumo compensável, tarifa, contratada e injetada lidos da planilha importada, só na memória do computador (nada foi gravado nem enviado). Dado pessoal reconhecido foi descartado na leitura e titular pessoa física ficou fora do cálculo (LGPD).'
      : 'Fontes: foto do rateio, saldos, consumo compensável e tarifa por UC lidos da base em modo somente leitura (nenhum dado foi alterado na base); contratada pela tabela do contrato; injetada pela média mensal da base, com o período informado em cada usina.',
    `Rateio novo: fórmula clássica da planilha da empresa (L = 30% do saldo quando há sobra; M = demanda de crédito novo; N = M ÷ ΣM) e método ${d.nomeOt} (${d.nomeOt === 'personalizado' ? 'o percentual de cada UC que deixa o menor valor pago à distribuidora' : 'distribuição por necessidade'}; mesmas UCs, ações e regras). Rateio arredondado em 2 casas, soma 100%, mínimo 0,01% para quem fica.`,
    `Regras do rateio aplicadas: carga mínima de 90% do contrato; performance abaixo de 80% limita a carga a 90%; saldo acima de 12 meses de consumo zera a UC; UC em duas usinas fica em uma só; saldo negativo da ${d.onde} é crédito e vale sem o sinal; UCs novas só da ${d.novasDe} e só sem saldo.`,
    'Projeção mês a mês por UC: crédito novo = rateio × injetada; se o consumo compensável passa do crédito, usa o saldo; senão a sobra vira saldo. Os créditos novos são os mesmos nos três cenários.',
    'Financeiro: consumo sem crédito × tarifa é o que a empresa paga à distribuidora; economia do novo rateio = consumo sem crédito a menos; perda evitável = parte paga enquanto sobrava crédito na mesma usina. Valores em R$ e projeções são estimativas, não garantia de resultado. Tarifa por UC fora da faixa plausível usa a mediana da distribuidora (só no cálculo).',
  ];
  for (const s of notas) y = paragrafo(doc, s, M, y, CW, { t: 6.8, cor: C.mudo }) + 1.6;
  y += 14;
  const assin = ['Responsável técnico pelo rateio', 'Aprovação do gestor do contrato', 'Data'];
  const aw = (CW - 2 * 8) / 3;
  assin.forEach((s, i) => {
    const cx = M + i * (aw + 8);
    doc.setDrawColor(...C.tinta);
    doc.setLineWidth(0.25);
    doc.line(cx, y, cx + aw, y);
    texto(doc, i === 2 ? '____ / ____ / ________' : s, cx + aw / 2, i === 2 ? y - 1.5 : y + 3.6, { t: 6.8, cor: C.mudo, align: 'center' });
    if (i === 2) texto(doc, s, cx + aw / 2, y + 3.6, { t: 6.8, cor: C.mudo, align: 'center' });
  });
}

/** Cabeçalho e rodapé de todas as folhas (com o total de folhas). */
function moldura(doc, d) {
  const total = doc.getNumberOfPages();
  for (let pg = 1; pg <= total; pg++) {
    doc.setPage(pg);
    if (pg > 1) {
      doc.setFillColor(...C.cabeca);
      doc.rect(0, 0, W, 12, 'F');
      texto(doc, 'PRONTUÁRIO DO RATEIO GD', M, 7.6, { t: 8, b: true, cor: [255, 255, 255] });
      texto(doc, `${d.empresa === '*' ? 'Todas as empresas' : d.empresa} · competência ${comp(d.res.competencia)}`, M + 46, 7.6, { t: 7, cor: [205, 225, 230] });
      doc.setFont('courier', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      doc.text(d.numero, W - M, 7.6, { align: 'right' });
      doc.setFillColor(...SERIE.classico);
      doc.rect(0, 12, W, 0.6, 'F');
    }
    doc.setDrawColor(...C.linha);
    doc.setLineWidth(0.2);
    doc.line(M, H - 10, W - M, H - 10);
    texto(doc, `Prontuário ${d.numero} · emitido em ${dataBR(d.emissao)} · estimativas, não garantia de resultado · ${d.importada ? 'dados da planilha importada' : 'dados da base em somente leitura'}`, M, H - 6, { t: 5.8, cor: C.mudo });
    texto(doc, `Folha ${pg} de ${total}`, W - M, H - 6, { t: 6.4, b: true, cor: C.tinta, align: 'right' });
  }
}

/**
 * Monta o dossiê.
 * @param lib { jsPDF, autoTable, fontes: { regular, negrito } (base64 dos TTF) }
 * @param entrada { res, alt, empresa, origem, importada, previsao, emissao }
 * @returns o documento jsPDF (doc.save / doc.output)
 */
export function montarDossie(lib, entrada) {
  const { jsPDF, autoTable, fontes } = lib;
  const d = dadosDoDossie(entrada);
  secao = 0;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  doc.addFileToVFS('Geist-Regular.ttf', fontes.regular);
  doc.addFont('Geist-Regular.ttf', 'Geist', 'normal');
  doc.addFileToVFS('Geist-SemiBold.ttf', fontes.negrito);
  doc.addFont('Geist-SemiBold.ttf', 'Geist', 'bold');
  doc.setFont('Geist', 'normal');
  doc.setProperties({ title: `Prontuário do rateio GD ${d.numero}`, subject: `Dossiê executivo do rateio · competência ${comp(d.res.competencia)}`, creator: 'Rateio Inteligente GD', keywords: 'rateio, GD, prontuário' });

  folhaRosto(doc, d);
  doc.addPage();
  folhaExames(doc, autoTable, d);
  doc.addPage();
  const img = folhaImagens1(doc, d);
  if (img?.linhasTab?.length) {
    tabela(doc, autoTable, {
      startY: img.y + 1,
      head: [['Saldo projetado (MWh)', ...img.meses]],
      body: img.linhasTab,
      columnStyles: { 0: { cellWidth: 44, fontStyle: 'bold' }, ...Object.fromEntries(img.meses.map((_, i) => [i + 1, { halign: 'right' }])) },
    });
  }
  doc.addPage();
  folhaImagens2(doc, d);
  doc.addPage();
  folhaImagens3(doc, autoTable, d);
  doc.addPage();
  folhaDiagnostico(doc, autoTable, d);
  folhaEvolucao(doc, d);
  folhaAnexo(doc, autoTable, d);
  folhaTermo(doc, d);
  moldura(doc, d);
  return doc;
}

export const nomeArquivoDossie = (empresa, competencia) => `prontuario_rateio_${empresa === '*' ? 'todas' : String(empresa || 'gd').replace(/[^a-z0-9]+/gi, '_').toLowerCase()}_${competencia}.pdf`;
