// Planilha de cada usina no modelo da equipe (Resumo do rateio, Análise do Rateio e Notas), com as fórmulas vivas, e o .zip com
// todas. Tudo na memória. Na Análise, as posições são as do modelo: G saldo, H compensável, L, M, N novo rateio, R ação, S motivo.
import { criarAba, montarLivro } from './livro.js';
import { MOTIVO, chaveUc, nomeMetodo, plural, semAcento } from './texto.js';
import { nomeDeArquivo, zipar } from './zip.js';

const RESUMO = 'Resumo do rateio', ANALISE = 'Análise do Rateio', NOTAS = 'Notas';
/** Primeira linha de UC na Análise. */
const INICIO = 17;

// ---------------------------------------------------------------- estilos
const KWH = '#,##0;-#,##0;"–"', MWH = '#,##0.0;-#,##0.0;"–"', PCT = '0.00%;-0.00%;"–"', MESES = '0.0;-0.0;"–"', PP = '+0.00;-0.00;"–"';
const ESCURO = '0F4C5C', TEXTO = '22282D', CINZA = '595F65', borda = 'D9DEE2';
const letra = { tam: 10, cor: TEXTO, v: 'center' }, celula = { ...letra, borda }, numero = { ...celula, h: 'right' };
const E = {
  titulo: { tam: 14, negrito: true, cor: 'FFFFFF', fundo: ESCURO, v: 'center', recuo: 1, h: 'left' },
  sub: { tam: 10, cor: CINZA, v: 'center', recuo: 1, h: 'left' },
  coluna: { tam: 10, negrito: true, cor: 'FFFFFF', fundo: ESCURO, borda, h: 'center', v: 'center', quebra: true },
  // laranja da marca com letra escura: branco sobre laranja não tem contraste
  destaque: { tam: 10, negrito: true, cor: TEXTO, fundo: 'E87722', borda, h: 'center', v: 'center', quebra: true },
  bloco: { tam: 10, negrito: true, cor: ESCURO, fundo: 'DCE9EC', borda, v: 'center', recuo: 1, h: 'left' },
  rotulo: { ...celula, recuo: 1, h: 'left' },
  leitura: { ...celula, cor: CINZA, quebra: true, recuo: 1, h: 'left' },
  nota: { tam: 9, italico: true, cor: CINZA, v: 'center' },
  texto: { ...celula, recuo: 1, h: 'left' }, meio: { ...celula, h: 'center' }, motivo: { ...celula, quebra: true, recuo: 1, h: 'left' },
  kwh: { ...numero, fmt: KWH }, mwh: { ...numero, fmt: MWH }, pct: { ...numero, fmt: PCT }, pct1: { ...numero, fmt: '0.0%' }, meses: { ...numero, fmt: MESES },
  novo: { ...numero, fmt: PCT, negrito: true, fundo: 'E2EFDA' },
  // amarelo: o que a pessoa pode mudar
  muda: { ...numero, fmt: '#,##0', fundo: 'FFF7D6' }, mudaPct: { ...numero, fmt: '0%', fundo: 'FFF7D6' }, mudaPp: { ...numero, fmt: PP, fundo: 'FFF7D6' }, inteiroPct: { ...numero, fmt: '0%' },
  totalTexto: { ...celula, negrito: true, fundo: 'FCE4D6', recuo: 1, h: 'left' }, totalMeio: { ...celula, negrito: true, fundo: 'FCE4D6', h: 'center' }, totalKwh: { ...numero, negrito: true, fundo: 'FCE4D6', fmt: KWH },
  totalPct: { ...numero, negrito: true, fundo: 'FCE4D6', fmt: PCT }, totalMeses: { ...numero, negrito: true, fundo: 'FCE4D6', fmt: MESES },
};

// ---------------------------------------------------------------- contas
const inteiro = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }), comSinal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0, signDisplay: 'exceptZero' });
const kwh = (x) => `${inteiro.format(x)} kWh`, porCento = (x) => `${inteiro.format(x * 100)}%`;
const soma = (lista, f) => lista.reduce((s, x) => s + f(x), 0);
/** ARRED do Excel: conta 15 algarismos, então 0,00015 em 4 casas é 0,0002 (na conta binária seria 0,0001). */
const arred = (x, casas) => Math.round(Number((x * 10 ** casas).toPrecision(15))) / 10 ** casas;
const ou = (cond, x) => (cond ? x : '–');
const competencia = (c) => c.split('-').reverse().join('/');
/** Largura da coluna para o maior texto, entre um mínimo e um máximo. */
const largura = (textos, minimo, maximo) => Math.min(maximo, Math.max(minimo, ...textos.map((x) => String(x || '').length + 1)));
/** Altura da linha para um texto que quebra (letra 10): sem ela, o texto sai cortado e o que vem depois muda de lugar. */
const alturaDoTexto = (texto, larg) => { const n = Math.ceil(String(texto || '').length / (larg * 1.1)); return n > 1 ? 2 + 13 * n : 0; };
const mesmaConcessao = (a, b) => semAcento(a.distribuidora) === semAcento(b.distribuidora);

/** Tudo o que a planilha de uma usina usa: as linhas dela, as UCs em 0% que o cálculo deixou de fora e a concessão. */
function dados(res, entrada, id) {
  const u = res.usinas.find((x) => x.id === id), ls = res.linhas.filter((l) => l.usinaId === id);
  const irmas = res.usinas.filter((x) => mesmaConcessao(x, u)), ids = new Set(irmas.map((x) => x.id)), daConcessao = res.linhas.filter((l) => ids.has(l.usinaId));
  const nestas = new Set(ls.map((l) => chaveUc(l.instalacao))), noRateio = new Map(res.linhas.filter((l) => l.pctNovo > 0).map((l) => [chaveUc(l.instalacao), l.usinaId]));
  const base = entrada.ucs.filter((x) => x.usinaId === id), subgrupo = new Map(entrada.ucs.map((x) => [chaveUc(x.instalacao), x.subgrupo || '']));
  const fora = [];
  for (const x of base) {
    const k = chaveUc(x.instalacao);
    if (nestas.has(k)) continue;
    nestas.add(k);
    const outra = res.usinas.find((y) => y.id === noRateio.get(k));
    fora.push({ ...x, saldoKwh: Math.abs(x.saldoKwh || 0), compensavelKwhMes: Math.max(0, x.compensavelKwhMes || 0), motivoTexto: outra ? `Atendida pela usina ${outra.nome}` : 'Já estava em 0%' });
  }
  fora.sort((a, b) => b.saldoKwh - a.saldoKwh || b.compensavelKwhMes - a.compensavelKwhMes);
  /** Conta cada UC da concessão uma vez, mesmo se ela está em duas usinas. */
  const distintas = (f) => new Set(daConcessao.filter(f).map((l) => chaveUc(l.instalacao)));
  const antes = distintas((l) => l.pctAtual > 0), depois = distintas((l) => l.pctNovo > 0);
  const pontos = (escopo) => (res.projecoes.find((p) => p.escopo === escopo) || res.projecoes.find((p) => semAcento(p.escopo) === semAcento(escopo)))?.pontos || [];
  return {
    u, ls, fora, p: res.params, subgrupoDe: (l) => subgrupo.get(chaveUc(l.instalacao)) || '', competencia: res.competencia,
    concessao: {
      ...res.concessoes.find((c) => mesmaConcessao(c, u)), geradaKwhMes: soma(irmas, (x) => x.geradaMediaKwh), pontos: pontos(u.distribuidora),
      ucsAtual: antes.size, ucsNovo: depois.size, entram: [...depois].filter((k) => !antes.has(k)).length, saem: [...antes].filter((k) => !depois.has(k)).length,
    },
    pontos: pontos(id),
  };
}
const subtitulo = (d, aviso) => [d.u.distribuidora, `competência ${competencia(d.competencia)}`, `método ${nomeMetodo(d.p.metodo)}`, aviso].filter(Boolean).join(' · ');

// ---------------------------------------------------------------- Análise do Rateio
/** UC que estava em 0% e volta com saldo: o motor gasta o saldo dela em poucos meses, em vez dos 30% ao mês. */
const voltaComSaldo = (l) => l.motivo === 'reativada' && l.saldoKwh > 0;
/** As colunas calculadas de cada UC com o resultado já guardado: quem abre sem recalcular vê o mesmo que o Excel calcula. */
function colunasCalculadas(d) {
  const { ls, p, u } = d, inj = u.injetadaMediaKwh, consumo = (acao) => soma(ls.filter((l) => l.acao === acao), (l) => l.compensavelKwhMes);
  const ficam = consumo('Manter'), novas = consumo('Incluir'), sobraConsumo = ficam + novas > inj;
  const cs = ls.map((l) => {
    const G = l.saldoKwh, H = l.compensavelKwhMes, L = voltaComSaldo(l) ? Math.min(H * (1 - p.pisoDemanda), G / p.reincluirSaldoMeses) : G > 0 && sobraConsumo ? G * p.usoSaldoMensal : 0;
    return { I: H > 0 ? G / H : 0, J: (l.pctAtual / 100) * inj, L, M: l.acao === 'Zerar' || G > p.saldoMesesMax * H ? 0 : L > H ? H * p.pisoDemanda : H - L };
  });
  const somaM = soma(cs, (c) => c.M);
  ls.forEach((l, i) => {
    const c = cs[i], formula = somaM > 0 ? arred(c.M / somaM, 4) : 0;
    c.T = l.acao === 'Zerar' ? 0 : +(l.pctNovo - formula * 100).toFixed(2) || 0;
    c.N = l.acao === 'Zerar' ? 0 : formula + c.T / 100;
    c.O = c.N * inj;
    c.P = l.saldoKwh > 0 ? l.compensavelKwhMes - c.O : 0;
    c.Q = c.O + c.P;
  });
  return { cs, ficam, novas };
}

const COLUNAS = {
  A: ['Nome da Usina', 24], B: ['Nº', 5], C: ['N° de Instalação', 18], D: ['Apelido da Unidade', 17], E: ['Subgrupo', 11], F: ['% do Rateio', 10], G: ['Saldo kWh', 11], H: ['Consumo Compensável kWh', 13],
  I: ['Zerar Saldo (meses)', 11], J: ['Crédito atual kWh', 12], K: ['', 13], L: ['Saldo a Compensar utilizado', 12], M: ['Máximo Compensável para Rateio', 13], N: ['Novo Rateio Sugerido', 11],
  O: ['Injeção projetada', 11], P: ['Máximo Créditos Utilizados', 12], Q: ['Compensação Total', 13], R: ['Ação', 9], S: ['Motivo', 58], T: ['Ajuste (p.p.)', 9],
};
function abaAnalise(d, aviso) {
  const { u, ls, p } = d, { cs, ficam, novas } = colunasCalculadas(d), fim = INICIO + Math.max(1, ls.length) - 1, de = (c) => `${c}${INICIO}:${c}${fim}`;
  const a = criarAba(ANALISE, {
    colunas: Object.entries({ ...COLUNAS, A: ['', largura([u.nome], 18, 40)], D: ['', largura(ls.map((l) => l.apelido), 17, 34)] }).map(([, [, w]]) => w), zoom: 90, congelar: `E${INICIO}`, filtro: `A16:T${fim}`, semBotao: ['K'], repetir: '15:16', rodape: `${u.nome} · ${ANALISE}`, textoNumerico: de('C'),
    opcoes: [{ faixa: de('R'), lista: ['Incluir', 'Manter', 'Zerar'] }],
    regras: [
      { faixa: `A${INICIO}:T${fim}`, formula: `$R${INICIO}="Zerar"`, estilo: { cor: '8A5A44' } },
      { faixa: de('R'), formula: `$R${INICIO}="Incluir"`, estilo: { cor: '1E6B34', negrito: true } },
    ],
  });
  a.faixa('A1:T1', ANALISE, E.titulo).altura(1, 24).faixa('A2:T2', subtitulo(d, aviso), E.sub);
  a.faixa('A3:D3', u.nome, E.bloco).por('E3', 'Média mês', { ...E.bloco, h: 'right' }).faixa('F3:J3', null, E.bloco).faixa('K3:M3', 'Parâmetros', E.bloco);
  a.faixa('N3:T3', 'Amarelo e coluna Ação podem mudar: a conta refaz. Para fechar 100%, use o Ajuste.', E.nota);
  const contrato = u.contratadaKwhMes, inj = u.injetadaMediaKwh, atual = soma(ls.filter((l) => l.pctAtual > 0), (l) => l.compensavelKwhMes), G15 = soma(ls, (l) => l.saldoKwh);
  /** Linha do cabeçalho: rótulo, valor, relação e o que ela é. */
  const cabeca = (n, rotulo, valor, estilo, relacao, oQue = '') => a.faixa(`A${n}:D${n}`, rotulo, E.rotulo).por(`E${n}`, valor, estilo).por(`F${n}`, relacao, E.pct1).faixa(`G${n}:J${n}`, oQue, E.leitura);
  cabeca(4, 'Período da média', u.periodoMedia || '–', { ...celula, h: 'right' });
  cabeca(5, 'Competência', competencia(d.competencia), { ...celula, h: 'right' });
  cabeca(6, 'Energia contratada (kWh/mês)', contrato, E.muda);
  cabeca(7, 'Energia gerada (kWh/mês)', u.geradaMediaKwh, E.muda, { f: 'IF(E6>0,E7/E6,"–")', v: ou(contrato > 0, u.geradaMediaKwh / contrato) }, 'Gerada ÷ contratada');
  cabeca(8, 'Energia injetada (kWh/mês)', inj, E.muda, { f: 'IF(E6>0,E8/E6,"–")', v: ou(contrato > 0, inj / contrato) }, 'Injetada ÷ contratada');
  cabeca(9, 'Consumo compensável, rateio atual (kWh/mês)', { f: `SUMIF(${de('F')},">0",${de('H')})`, v: atual }, E.kwh, { f: 'IF(E6>0,E9/E6,"–")', v: ou(contrato > 0, atual / contrato) }, 'Carga do contrato, atual');
  cabeca(10, 'Consumo compensável das UCs que ficam (kWh/mês)', { f: `SUMIF(${de('R')},"Manter",${de('H')})`, v: ficam }, E.kwh, { f: 'IF(E8>0,(E10+E13)/E8,"–")', v: ou(inj > 0, (ficam + novas) / inj) }, 'Compensável, com as novas ÷ injetada');
  cabeca(11, 'Saldo de créditos (kWh)', { f: 'G15', v: G15 }, E.kwh);
  cabeca(12, 'Quantidade ideal de consumo a agregar (kWh/mês)', { f: 'MAX(0,E6*M6-E10)', v: Math.max(0, contrato * p.cargaMinima - ficam) }, E.kwh, null, 'Até a carga mínima do contrato');
  cabeca(13, 'Quantidade efetivamente agregada (kWh/mês)', { f: `SUMIF(${de('R')},"Incluir",${de('H')})`, v: novas }, E.kwh, { f: 'IF(E6>0,(E10+E13)/E6,"–")', v: ou(contrato > 0, (ficam + novas) / contrato) }, 'Carga do contrato, nova');
  [['Uso mensal do saldo', p.usoSaldoMensal, E.mudaPct], ['Limite de saldo (meses)', p.saldoMesesMax, E.muda], ['Carga mínima do contrato', p.cargaMinima, E.mudaPct], ['Performance mínima', p.performanceMinima, E.inteiroPct], ['Máximo compensável', p.pisoDemanda, E.mudaPct],
    ...(ls.some(voltaComSaldo) ? [['Saldo da reincluída (meses)', p.reincluirSaldoMeses, E.muda]] : [])]
    .forEach(([rotulo, valor, estilo], i) => a.faixa(`K${4 + i}:L${4 + i}`, rotulo, E.rotulo).por(`M${4 + i}`, valor, estilo));

  const somaN = soma(cs, (c) => c.N);
  a.faixa('A14:J14', 'Unidade Rateio GD', E.bloco).faixa('K14:M14', 'Cálculo', E.bloco);
  const fecha = Math.abs(somaN - 1) < 0.00005 ? 'fecha 100%' : 'não fecha 100%';
  a.por('N14', { f: 'IF(N15=0,"sem UC no rateio",IF(ABS(N15-1)<0.00005,"fecha 100%","não fecha 100%"))', v: somaN === 0 ? 'sem UC no rateio' : fecha }, { ...E.bloco, h: 'center', recuo: undefined });
  a.faixa('O14:Q14', null, E.bloco).faixa('R14:T14', p.metodo === 'classico' ? 'Ajuste: arredondamento para fechar 100%' : `Ajuste: o que o método ${nomeMetodo(p.metodo).toLowerCase()} muda na fórmula`, { ...E.bloco, negrito: false, italico: true, tam: 9, h: 'right' });
  const totais = { F: soma(ls, (l) => l.pctAtual / 100), G: G15, H: soma(ls, (l) => l.compensavelKwhMes), J: soma(cs, (c) => c.J), L: soma(cs, (c) => c.L), M: soma(cs, (c) => c.M), N: somaN, O: soma(cs, (c) => c.O), P: soma(cs, (c) => c.P), Q: soma(cs, (c) => c.Q) };
  for (const c of 'ABCDEFGHIJKLMNOPQRST') {
    const t = totais[c];
    a.por(`${c}15`, c === 'A' ? 'Totais' : c === 'K' ? 'Injeção Média' : c === 'I' ? { f: 'IF(H15>0,G15/H15,0)', v: totais.H > 0 ? G15 / totais.H : 0 } : t === undefined ? null : { f: `SUM(${de(c)})`, v: t }, c === 'I' ? E.totalMeses : c === 'F' || c === 'N' ? E.totalPct : c === 'K' ? E.totalMeio : t === undefined ? E.totalTexto : E.totalKwh);
    a.por(`${c}16`, c === 'K' ? { f: 'E8', v: inj } : COLUNAS[c][0], c === 'N' ? E.destaque : c === 'K' ? { ...E.coluna, fmt: KWH } : E.coluna);
  }
  a.altura(16, 42);
  ls.forEach((l, i) => {
    const n = INICIO + i, c = cs[i];
    a.por(`A${n}`, u.nome, E.texto).por(`B${n}`, i + 1, E.meio).por(`C${n}`, l.instalacao, E.texto).por(`D${n}`, l.apelido, E.texto).por(`E${n}`, d.subgrupoDe(l), E.meio);
    a.por(`F${n}`, l.pctAtual / 100, E.pct).por(`G${n}`, l.saldoKwh, E.kwh).por(`H${n}`, l.compensavelKwhMes, E.kwh);
    a.por(`I${n}`, { f: `IF(H${n}>0,G${n}/H${n},0)`, v: c.I }, E.meses).por(`J${n}`, { f: `F${n}*$K$16`, v: c.J }, E.kwh).por(`K${n}`, null, E.texto);
    a.por(`L${n}`, { f: voltaComSaldo(l) ? `MIN(H${n}*(1-$M$8),G${n}/$M$9)` : `IF(G${n}>0,IF($E$10+$E$13>$E$8,G${n}*$M$4,0),0)`, v: c.L }, E.kwh);
    a.por(`M${n}`, { f: `IF(OR(R${n}="Zerar",G${n}>$M$5*H${n}),0,IF(L${n}>H${n},H${n}*$M$8,H${n}-L${n}))`, v: c.M }, E.kwh);
    a.por(`N${n}`, { f: `IF(R${n}="Zerar",0,ROUND(IFERROR(M${n}/$M$15,0),4)+T${n}/100)`, v: c.N }, E.novo);
    a.por(`O${n}`, { f: `N${n}*$K$16`, v: c.O }, E.kwh).por(`P${n}`, { f: `IF(G${n}>0,H${n}-O${n},0)`, v: c.P }, E.kwh).por(`Q${n}`, { f: `O${n}+P${n}`, v: c.Q }, E.kwh);
    a.por(`R${n}`, l.acao, E.meio).por(`S${n}`, l.motivoTexto, E.motivo).por(`T${n}`, c.T, E.mudaPp);
    const alt = alturaDoTexto(l.motivoTexto, COLUNAS.S[1]);
    if (alt) a.altura(n, alt);
  });
  return a;
}

// ---------------------------------------------------------------- Resumo do rateio
/** Frases ao lado dos números: o que olhar em cada linha. Os alertas do cálculo entram na linha a que se referem. */
function leituras(d) {
  const { u, ls, p } = d, alerta = (r) => u.alertas.find((x) => r.test(x)) || '', entram = ls.filter((l) => l.pctNovo > 0 && !(l.pctAtual > 0)), saem = ls.filter((l) => l.acao === 'Zerar');
  const consumo = (x) => soma(x, (l) => l.compensavelKwhMes), saldo = (x) => soma(x, (l) => l.saldoKwh), comSaldo = (x) => `${kwh(consumo(x))}/mês de consumo${saldo(x) > 0 ? ` e ${kwh(saldo(x))} de saldo` : ', sem saldo'}`;
  const motivos = [...saem.reduce((m, l) => m.set(l.motivo, (m.get(l.motivo) || 0) + 1), new Map())].map(([m, n]) => [(MOTIVO[m] ?? m).toLowerCase(), n]);
  const deOutra = entram.filter((l) => l.motivo === 'realocada').length, difConsumo = u.compensavelNovoKwh - u.compensavelAtualKwh, fim = d.pontos.at(-1), difSaldo = fim ? fim.saldoNovoKwh - fim.saldoAtualKwh : 0;
  const semContrato = alerta(/^Sem energia contratada/), dentro = (minimo) => (semContrato ? '' : `Dentro do mínimo de ${porCento(minimo)}`);
  return {
    contratada: semContrato, injetada: alerta(/^Sem fatura/), performance: alerta(/^Performance/) || dentro(p.performanceMinima), consumo: Math.round(difConsumo) ? `${comSinal.format(difConsumo)} kWh/mês` : 'Sem mudança',
    carga: alerta(/^Carga/) || dentro(p.cargaMinima),
    saldo: [saldo(saem) > 0 && `${kwh(saldo(saem))} saem com as UCs retiradas`, saldo(entram) > 0 && `${kwh(saldo(entram))} entram com as UCs incluídas`].filter(Boolean).join('; ') || 'Sem mudança',
    saldoFim: [Math.round(difSaldo) ? `${kwh(Math.abs(difSaldo))} a ${difSaldo < 0 ? 'menos' : 'mais'} do que no rateio atual` : 'Igual ao do rateio atual', alerta(/^Saldo de/)].filter(Boolean).join('. '),
    ucs: alerta(/^Rateio atual/),
    entram: entram.length ? `${comSaldo(entram)}${deOutra ? `; ${plural(deOutra, 'vem', 'vêm')} de outra usina da concessão` : ''}` : '',
    saem: saem.length ? `${comSaldo(saem)}: ${motivos.map(([m, n]) => (motivos.length > 1 ? `${m} (${n})` : m)).join(', ')}` : '',
  };
}
const LEITURA = 66;
function abaResumo(d, aviso) {
  const { u, ls, concessao: c, pontos } = d, le = leituras(d), fim = INICIO + Math.max(1, ls.length) - 1;
  const ar = (ref) => `'${ANALISE}'!${ref}`, col = (x) => ar(`${x}${INICIO}:${x}${fim}`), somaSe = (se, x) => `SUMIF(${col(se)},">0",${col(x)})`, conta = (se, cond) => `COUNTIF(${col(se)},"${cond}")`;
  const MES1 = 20, mesFim = MES1 + pontos.length - 1, mesesEmMwh = pontos.flatMap((x) => [x.saldoAtualKwh, x.saldoNovoKwh]).map((x) => x / 1000);
  const a = criarAba(RESUMO, {
    colunas: [46, 14, 14, 16, 16, LEITURA], grade: false, umaPagina: true, rodape: `${u.nome} · ${RESUMO}`,
    grafico: pontos.length ? {
      de: `A${mesFim + 2}`, ate: `F${mesFim + 17}`, titulo: `Evolução do saldo de créditos em ${plural(pontos.length, 'mês', 'meses')} (${pontos[0].mes} a ${pontos.at(-1).mes}): rateio atual × novo rateio (MWh)`, fmt: Math.max(...mesesEmMwh) < 10 ? '0.0' : '#,##0',
      categorias: `A${MES1}:A${mesFim}`, series: [{ nome: 'B3', valores: `B${MES1}:B${mesFim}`, cor: '257DE0' }, { nome: 'C3', valores: `C${MES1}:C${mesFim}`, cor: 'F6811B' }],
    } : undefined,
  });
  a.faixa('A1:F1', u.nome, E.titulo).altura(1, 26).faixa('A2:F2', subtitulo(d, aviso), E.sub).altura(3, 30);
  ['', 'Atual', 'Novo rateio', 'Total concessão atual', 'Total concessão novo', 'Leitura'].forEach((t, i) => a.por(`${'ABCDEF'[i]}3`, t || null, E.coluna));
  const bloco = (n, titulo) => a.faixa(`A${n}:F${n}`, titulo, E.bloco);
  const linha = (n, rotulo, estilo, [atual, novo, totalAtual, totalNovo], leitura) => {
    a.por(`A${n}`, rotulo, E.rotulo).por(`F${n}`, leitura || null, E.leitura);
    const alt = alturaDoTexto(leitura, LEITURA);
    if (alt) a.altura(n, alt);
    [atual, novo, totalAtual, totalNovo].forEach((x, i) => a.por(`${'BCDE'[i]}${n}`, x, estilo));
  };
  const divide = (x, y, vx, vy) => ({ f: `IF(${y}>0,${x}/${y},"–")`, v: ou(vy > 0, vx / vy) });
  bloco(4, 'Geração × contrato');
  linha(5, 'Energia contratada (kWh/mês)', E.kwh, [{ f: ar('E6'), v: u.contratadaKwhMes }, null, c.contratadaKwhMes], le.contratada);
  linha(6, `Energia gerada, média${u.periodoMedia ? ` ${u.periodoMedia}` : ''} (kWh/mês)`, E.kwh, [{ f: ar('E7'), v: u.geradaMediaKwh }, null, c.geradaKwhMes]);
  linha(7, 'Energia injetada, média (kWh/mês)', E.kwh, [{ f: ar('E8'), v: u.injetadaMediaKwh }, null, c.injetadaKwhMes], le.injetada);
  linha(8, 'Performance (gerada ÷ contratada)', E.pct1, [divide('B6', 'B5', u.geradaMediaKwh, u.contratadaKwhMes), null, divide('D6', 'D5', c.geradaKwhMes, c.contratadaKwhMes)], le.performance);
  bloco(9, 'Consumo e carga');
  linha(10, 'Consumo compensável (kWh/mês)', E.kwh, [{ f: somaSe('F', 'H'), v: u.compensavelAtualKwh }, { f: somaSe('N', 'H'), v: u.compensavelNovoKwh }, c.compensavelAtualKwh, c.compensavelNovoKwh], le.consumo);
  linha(11, 'Carga do contrato (compensável ÷ contratada)', E.pct1, [divide('B10', 'B5', u.compensavelAtualKwh, u.contratadaKwhMes), divide('C10', 'B5', u.compensavelNovoKwh, u.contratadaKwhMes), divide('D10', 'D5', c.compensavelAtualKwh, c.contratadaKwhMes), divide('E10', 'D5', c.compensavelNovoKwh, c.contratadaKwhMes)], le.carga);
  bloco(12, 'Saldo de créditos');
  linha(13, 'Saldo das UCs do rateio (kWh)', E.kwh, [{ f: somaSe('F', 'G'), v: u.saldoAtualKwh }, { f: somaSe('N', 'G'), v: u.saldoNovoKwh }, c.saldoAtualKwh, c.saldoAberturaNovoKwh], le.saldo);
  linha(14, `Saldo em ${plural(pontos.length, 'mês', 'meses')} (kWh)`, E.kwh, [[pontos, 'saldoAtualKwh', 'B'], [pontos, 'saldoNovoKwh', 'C'], [c.pontos, 'saldoAtualKwh', 'D'], [c.pontos, 'saldoNovoKwh', 'E']].map(([x, k, onde]) => (pontos.length && x.length ? { f: `${onde}${mesFim}*1000`, v: x.at(-1)[k] } : null)), pontos.length ? le.saldoFim : '');
  bloco(15, 'Movimentação de UCs');
  linha(16, 'UCs no rateio', E.kwh, [{ f: conta('F', '>0'), v: u.ucsAtual }, { f: conta('N', '>0'), v: u.ucsNovo }, c.ucsAtual, c.ucsNovo], le.ucs);
  linha(17, 'Incluídas', E.kwh, [null, { f: conta('R', 'Incluir'), v: u.incluidas }, null, c.entram], le.entram);
  linha(18, 'Retiradas', E.kwh, [null, { f: conta('R', 'Zerar'), v: u.zeradas }, null, c.saem], le.saem);
  if (!pontos.length) return a;
  bloco(19, 'Saldo mês a mês (MWh)');
  pontos.forEach((x, i) => linha(MES1 + i, x.mes, E.mwh, [x.saldoAtualKwh / 1000, x.saldoNovoKwh / 1000, c.pontos[i] && c.pontos[i].saldoAtualKwh / 1000, c.pontos[i] && c.pontos[i].saldoNovoKwh / 1000]));
  return a;
}

// ---------------------------------------------------------------- Notas
function abaNotas(d) {
  const { u, ls, fora } = d, a = criarAba(NOTAS, { colunas: [largura([u.nome], 18, 40), 6, 18, largura([...ls, ...fora].map((l) => l.apelido), 17, 34), 11, 10, 11, 13, 11, 70], grade: false, rodape: `${u.nome} · ${NOTAS}` });
  const naAnalise = ls.map((l, i) => ({ ...l, n: i + 1, subgrupo: d.subgrupoDe(l) }));
  let n = 1;
  const bloco = (titulo, itens) => {
    a.faixa(`A${n}:J${n}`, titulo, E.bloco);
    n++;
    if (!itens.length) { a.por(`A${n}`, 'Nenhuma', { ...letra, cor: CINZA, recuo: 1, h: 'left' }); n += 2; return; }
    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'].forEach((c) => a.por(c + n, COLUNAS[c][0], E.coluna));
    a.por(`J${n}`, 'Motivo', E.coluna).altura(n, 42);
    const inicio = ++n;
    for (const x of itens) {
      a.por(`A${n}`, u.nome, E.texto).por(`B${n}`, x.n, E.meio).por(`C${n}`, x.instalacao, E.texto).por(`D${n}`, x.apelido, E.texto).por(`E${n}`, x.subgrupo || null, E.meio).por(`F${n}`, x.pctAtual / 100, E.pct);
      a.por(`G${n}`, x.saldoKwh, E.kwh).por(`H${n}`, x.compensavelKwhMes, E.kwh).por(`I${n}`, { f: `IF(H${n}>0,G${n}/H${n},0)`, v: x.compensavelKwhMes > 0 ? x.saldoKwh / x.compensavelKwhMes : 0 }, E.meses).por(`J${n}`, x.motivoTexto, E.motivo);
      n++;
    }
    const ate = (c) => `${c}${inicio}:${c}${n - 1}`;
    for (const c of 'ABCDEFGHIJ') a.por(c + n, null, E.totalTexto);
    a.por(`A${n}`, 'Total', E.totalTexto).por(`B${n}`, { f: `COUNTA(${ate('C')})`, v: itens.length }, E.totalMeio).por(`F${n}`, { f: `SUM(${ate('F')})`, v: soma(itens, (x) => x.pctAtual / 100) }, E.totalPct);
    a.por(`G${n}`, { f: `SUM(${ate('G')})`, v: soma(itens, (x) => x.saldoKwh) }, E.totalKwh).por(`H${n}`, { f: `SUM(${ate('H')})`, v: soma(itens, (x) => x.compensavelKwhMes) }, E.totalKwh);
    n += 2;
  };
  const semConsumo = (x) => !(x.compensavelKwhMes > 0) && x.saldoKwh > 0;
  bloco('Unidades com novo rateio zero', naAnalise.filter((l) => l.acao === 'Zerar'));
  bloco('Unidades com consumo compensável zero com saldo', [...naAnalise.filter(semConsumo), ...fora.filter(semConsumo)]);
  if (fora.length) bloco('Unidades que já estavam em 0% e continuam fora', fora);
  return a;
}

// ---------------------------------------------------------------- arquivos
/**
 * @typedef {{ res: any, entrada: any, comprimir?: (bytes: Uint8Array) => Uint8Array, quando?: Date, aviso?: string }} Pedido
 *   `res` = resultado do cálculo; `comprimir` = deflate sem cabeçalho; `aviso` = o que dizer dos dados ("dados fictícios")
 */
/** Planilha de uma usina. @param {Pedido & { id: string }} pedido */
export function planilhaDaUsina({ res, entrada, id, comprimir, quando = new Date(), aviso = '' }) {
  const d = dados(res, entrada, id);
  const partes = montarLivro({ titulo: `Rateio ${d.u.nome} ${res.competencia}`, abas: [abaResumo(d, aviso), abaAnalise(d, aviso), abaNotas(d)], quando });
  return { nome: `${nomeDeArquivo(d.u.nome, 'Usina')} - rateio ${res.competencia}.xlsx`, bytes: zipar(partes, { comprimir, quando }) };
}
/** Todas as usinas num .zip, uma pasta por concessão. @param {Pedido} pedido */
export function pacoteDePlanilhas(pedido) {
  const { res, quando = new Date() } = pedido, pastas = new Map();
  return zipar(res.usinas.map((u) => {
    const pasta = nomeDeArquivo(u.distribuidora, 'Sem distribuidora'), usados = pastas.get(pasta.toLowerCase()) || new Set();
    pastas.set(pasta.toLowerCase(), usados);
    return { nome: `Planilhas/${pasta}/${nomeDeArquivo(u.nome, 'Usina', usados)} - rateio ${res.competencia}.xlsx`, dados: planilhaDaUsina({ ...pedido, id: u.id, quando }).bytes };
  }), { quando });
}
