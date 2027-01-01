// Controle do mês: uma planilha para fechar o ciclo. As somas são fórmulas sobre a aba Ações por UC e a Validação as compara com o cálculo.
import { criarAba, montarLivro } from './livro.js';
import { E, alturaDoTexto, largura } from './planilha-usina.js';
import { MOTIVO, chaveConcessao, chaveUc, compBR, nomeMetodo } from './texto.js';
import { zipar } from './zip.js';

/** @typedef {import('./planilha-usina.js').Pedido} Pedido */
const RESUMO = 'Resumo por usina', FUNIL = 'Funil por concessão', UCS = 'Ações por UC', ACOES = 'Ações por concessão', VALIDACAO = 'Validação';
/** Primeira linha de dados das abas de tabela (título, subtítulo, espaço, cabeçalho). */
const INICIO = 5;
const PP = { ...E.pct, fmt: '+0.00;-0.00;"–"' }, DIFERENCA = { ...E.kwh, fmt: '#,##0.00;-#,##0.00;"–"' }, TOTAL_DIFERENCA = { ...E.totalKwh, fmt: DIFERENCA.fmt };
const SEVERIDADE = { ok: 'OK', alerta: 'Alerta', erro: 'Erro', info: 'Informação' };
const soma = (lista, f) => lista.reduce((s, x) => s + f(x), 0);
/** Tira o ruído da conta binária: 99,99999999 é 100. */
const limpo = (x, casas = 6) => Math.round(x * 10 ** casas) / 10 ** casas;
const daAba = (aba, faixa) => `'${aba}'!${faixa}`;

/** Linhas do controle: cada UC em cada usina, com o papel dela na concessão. */
function dados(res, entrada) {
  const concessoes = res.concessoes.map((c) => ({ c, nome: c.distribuidora || 'Sem distribuidora' }));
  const concessaoDe = (x) => concessoes.find(({ c }) => chaveConcessao(c.distribuidora) === chaveConcessao(x.distribuidora)).nome;
  // usinas de nome igual (o Excel não distingue maiúscula nas somas) ganham número
  const vistos = new Map(), usinas = concessoes.flatMap(({ nome }) => res.usinas.filter((u) => concessaoDe(u) === nome).map((u) => {
    const k = u.nome.toLowerCase(), n = (vistos.get(k) || 0) + 1;
    vistos.set(k, n);
    return { u, concessao: nome, nome: n > 1 ? `${u.nome} (${n})` : u.nome };
  }));
  const ucs = usinas.flatMap(({ u, concessao, nome }) => res.linhas.filter((l) => l.usinaId === u.id).map((l) => ({ l, concessao, usina: nome, chave: `${concessao}|${chaveUc(l.instalacao)}`, papel: 'Fora', usinas: 0 })));
  const porUc = new Map();
  ucs.forEach((x) => { if (!porUc.has(x.chave)) porUc.set(x.chave, []); porUc.get(x.chave).push(x); });
  for (const lista of porUc.values()) {
    // a UC conta uma vez na concessão: na linha em que fica ou, se sai, na primeira em que estava
    const fica = lista.filter((x) => x.l.pctNovo > 0), estava = lista.filter((x) => x.l.pctAtual > 0), conta = fica[0] || estava[0];
    lista.forEach((x) => { x.usinas = fica.length; if (x.l.pctNovo > 0 || x.l.pctAtual > 0) x.papel = x !== conta ? 'Repetida' : !fica.length ? 'Sai' : estava.length ? 'Fica' : 'Entra'; });
  }
  return { res, entrada, concessoes, usinas, ucs, ultima: INICIO + Math.max(ucs.length, 1) - 1 };
}
/** Faixa de uma coluna da aba de UCs, para as somas das outras abas. */
const coluna = (d, c) => daAba(UCS, `$${c}$${INICIO}:$${c}$${d.ultima}`);
const motivoCurto = (l) => MOTIVO[l.motivo] ?? l.motivo;

function criar(nome, titulo, d, aviso, colunas, opcoes = {}) {
  const fim = String.fromCharCode(64 + colunas.length);
  const aba = criarAba(nome, { colunas: colunas.map(([, w]) => w), congelar: `A${INICIO}`, repetir: `${INICIO - 1}:${INICIO - 1}`, rodape: `${nome} · competência ${compBR(d.res.competencia)}`, grade: false, ...opcoes })
    .faixa(`A1:${fim}1`, titulo, E.titulo).altura(1, 26)
    .faixa(`A2:${fim}2`, [`Competência ${compBR(d.res.competencia)}`, `método ${nomeMetodo(d.res.params.metodo)}`, aviso].filter(Boolean).join(' · '), E.sub);
  colunas.forEach(([texto], i) => aba.por(`${String.fromCharCode(65 + i)}${INICIO - 1}`, texto, E.coluna));
  return aba.altura(INICIO - 1, 42);
}

function abaResumo(d, aviso) {
  const fim = INICIO + d.usinas.length - 1, t = fim + 1;
  const aba = criar(RESUMO, 'Resumo por usina', d, aviso, [
    ['Concessão', largura(d.concessoes.map((c) => c.nome), 14, 24)], ['Usina', largura(d.usinas.map((u) => u.nome), 20, 42)], ['Contratada (kWh/mês)', 13], ['Período da média', 14], ['Gerada, média (kWh/mês)', 13], ['Injetada, média (kWh/mês)', 13], ['Performance', 12],
    ['UCs, atual', 9], ['UCs, novo', 9], ['Consumo atual (kWh/mês)', 13], ['Consumo novo (kWh/mês)', 13], ['Carga atual', 10], ['Carga nova', 10], ['Saldo atual (kWh)', 13], ['Saldo novo (kWh)', 13], ['Incluir', 9], ['Manter', 9], ['Zerar', 9], ['Soma do novo rateio', 11],
  ], { filtro: `A${INICIO - 1}:S${fim}`, congelar: `C${INICIO}` });
  d.usinas.forEach(({ u, concessao, nome }, i) => {
    const n = INICIO + i, ls = d.ucs.filter((x) => x.l.usinaId === u.id).map((x) => x.l), U = `${coluna(d, 'B')},$B${n}`;
    const conta = (col, f, criterio) => ({ f: `COUNTIFS(${U},${coluna(d, col)},"${criterio}")`, v: ls.filter(f).length });
    const some = (de, onde, f, valor) => ({ f: `SUMIFS(${coluna(d, de)},${U}${onde ? `,${coluna(d, onde)},">0"` : ''})`, v: limpo(soma(ls.filter(f), valor)) });
    const atual = (l) => l.pctAtual > 0, novo = (l) => l.pctNovo > 0, razao = (col, x) => ({ f: `IF(C${n}>0,${col}${n}/C${n},0)`, v: u.contratadaKwhMes > 0 ? x / u.contratadaKwhMes : 0 });
    const consumo = (f) => soma(ls.filter(f), (l) => l.compensavelKwhMes);
    aba.por(`A${n}`, concessao, E.texto).por(`B${n}`, nome, E.texto).por(`C${n}`, u.contratadaKwhMes, E.kwh).por(`D${n}`, u.periodoMedia, E.meio).por(`E${n}`, u.geradaMediaKwh, E.kwh).por(`F${n}`, u.injetadaMediaKwh, E.kwh)
      .por(`G${n}`, razao('E', u.geradaMediaKwh), E.pct1).por(`H${n}`, conta('G', atual, '>0'), E.kwh).por(`I${n}`, conta('H', novo, '>0'), E.kwh)
      .por(`J${n}`, some('F', 'G', atual, (l) => l.compensavelKwhMes), E.kwh).por(`K${n}`, some('F', 'H', novo, (l) => l.compensavelKwhMes), E.kwh).por(`L${n}`, razao('J', consumo(atual)), E.pct1).por(`M${n}`, razao('K', consumo(novo)), E.pct1)
      .por(`N${n}`, some('E', 'G', atual, (l) => l.saldoKwh), E.kwh).por(`O${n}`, some('E', 'H', novo, (l) => l.saldoKwh), E.kwh);
    ['Incluir', 'Manter', 'Zerar'].forEach((a, k) => aba.por(`${'PQR'[k]}${n}`, conta('J', (l) => l.acao === a, a), E.kwh));
    aba.por(`S${n}`, some('H', '', () => true, (l) => l.pctNovo / 100), E.novo);
  });
  aba.por(`A${t}`, 'TOTAL', E.totalTexto).por(`B${t}`, 'somas por usina', E.totalTexto);
  for (const c of 'CDEFGHIJKLMNOPQRS') {
    const semSoma = 'DGLMS'.includes(c), valor = (_, i) => aba.linhas.get(INICIO + i).get(c.charCodeAt(0) - 64).v;
    aba.por(`${c}${t}`, semSoma ? '' : { f: `SUM(${c}${INICIO}:${c}${fim})`, v: limpo(soma(d.usinas.map(valor), Number)) }, E.totalKwh);
  }
  aba.por(`A${t + 1}`, 'UC em duas usinas conta nas duas. O total sem repetição, por concessão, está no Funil.', E.nota);
  return aba;
}

/** O que muda em cada concessão, com cada UC contada uma vez. */
function abaFunil(d, aviso) {
  const aba = criar(FUNIL, 'Funil por concessão', d, aviso, [
    ['Concessão', largura(d.concessoes.map((c) => c.nome), 16, 24)], ['O quê', 32], ['Atual', 14], ['− Saem', 14], ['+ Novas', 14], ['+ Reincluídas', 14], ['= Situação futura', 15], ['No cálculo', 14], ['Diferença', 12],
  ], { umaPagina: d.concessoes.length < 12 });
  let n = INICIO;
  const somas = new Map();
  for (const { c, nome } of d.concessoes) {
    const ls = d.ucs.filter((x) => x.concessao === nome), nova = (x) => x.l.motivo === 'novaSemSaldo', distintas = (f) => new Set(ls.filter((x) => f(x.l)).map((x) => x.chave)).size;
    const blocos = [
      ['UCs', '', () => 1, distintas((l) => l.pctAtual > 0), distintas((l) => l.pctNovo > 0)],
      ['Consumo compensável (kWh/mês)', 'F', (x) => x.l.compensavelKwhMes, c.compensavelAtualKwh, c.compensavelNovoKwh],
      ['Saldo de créditos (kWh)', 'E', (x) => x.l.saldoKwh, c.saldoAtualKwh, c.saldoAberturaNovoKwh],
    ];
    for (const [oQue, col, valor, atual, futuro] of blocos) {
      const por = (papel, motivo, f) => {
        const onde = `${coluna(d, 'A')},$A${n},${coluna(d, 'M')},"${papel}"${motivo ? `,${coluna(d, 'K')},"${motivo}${MOTIVO.novaSemSaldo}"` : ''}`;
        return { f: col ? `SUMIFS(${coluna(d, col)},${onde})` : `COUNTIFS(${onde})`, v: limpo(soma(ls.filter((x) => x.papel === papel && f(x)), valor)) };
      };
      const saem = por('Sai', '', () => true), novas = por('Entra', '=', nova), voltam = por('Entra', '<>', (x) => !nova(x)), v = atual - saem.v + novas.v + voltam.v;
      aba.por(`A${n}`, nome, E.texto).por(`B${n}`, oQue, E.texto).por(`C${n}`, limpo(atual), E.kwh).por(`D${n}`, saem, E.kwh).por(`E${n}`, novas, E.kwh).por(`F${n}`, voltam, E.kwh)
        .por(`G${n}`, { f: `C${n}-D${n}+E${n}+F${n}`, v: limpo(v) }, { ...E.kwh, negrito: true, fundo: 'E2EFDA' }).por(`H${n}`, limpo(futuro), E.kwh).por(`I${n}`, { f: `ROUND(G${n}-H${n},2)`, v: limpo(v - futuro, 2) }, DIFERENCA);
      const t = somas.get(oQue) || [0, 0, 0, 0, 0, 0];
      somas.set(oQue, t.map((x, i) => x + [limpo(atual), saem.v, novas.v, voltam.v, limpo(v), limpo(futuro)][i]));
      n++;
    }
  }
  const fim = n - 1;
  for (const [oQue, valores] of somas) {
    aba.por(`A${n}`, 'TOTAL', E.totalTexto).por(`B${n}`, oQue, E.totalTexto);
    valores.forEach((v, i) => { const c = 'CDEFGH'[i]; aba.por(`${c}${n}`, { f: `SUMIFS(${c}$${INICIO}:${c}$${fim},$B$${INICIO}:$B$${fim},$B${n})`, v: limpo(v) }, E.totalKwh); });
    aba.por(`I${n}`, { f: `ROUND(G${n}-H${n},2)`, v: limpo(valores[4] - valores[5], 2) }, TOTAL_DIFERENCA);
    n++;
  }
  aba.por(`A${n}`, 'UC em duas usinas da concessão conta uma vez. Transferida de uma usina para outra da mesma concessão não sai nem entra.', E.nota);
  return Object.assign(aba, { fim });
}

function abaUcs(d, aviso) {
  const aba = criar(UCS, 'Ações por UC', d, aviso, [
    ['Concessão', largura(d.concessoes.map((c) => c.nome), 14, 24)], ['Usina', largura(d.usinas.map((u) => u.nome), 20, 42)], ['Instalação', largura(d.ucs.map((x) => x.l.instalacao), 14, 22)], ['Apelido', largura(d.ucs.map((x) => x.l.apelido), 14, 34)],
    ['Saldo (kWh)', 12], ['Consumo compensável (kWh/mês)', 14], ['Rateio atual', 10], ['Novo rateio', 10], ['Diferença (p.p.)', 11], ['Ação', 10], ['Motivo', 26], ['Detalhe', largura(d.ucs.map((x) => x.l.motivoTexto), 24, 60)], ['Na concessão', 12], ['Usinas no novo rateio', 11],
  ], { filtro: `A${INICIO - 1}:N${d.ultima}`, congelar: `D${INICIO}`, textoNumerico: `C${INICIO}:C${d.ultima}`, regras: [
    { faixa: `J${INICIO}:J${d.ultima}`, formula: `$J${INICIO}="Zerar"`, estilo: { cor: '9C2F12', fundo: 'FCE4D6' } }, { faixa: `J${INICIO}:J${d.ultima}`, formula: `$J${INICIO}="Incluir"`, estilo: { cor: '2C6B1E', fundo: 'E2EFDA' } },
  ] });
  d.ucs.forEach(({ l, concessao, usina, papel, usinas }, i) => {
    const n = INICIO + i;
    aba.por(`A${n}`, concessao, E.texto).por(`B${n}`, usina, E.texto).por(`C${n}`, String(l.instalacao), E.texto).por(`D${n}`, l.apelido, E.texto).por(`E${n}`, l.saldoKwh, E.kwh).por(`F${n}`, l.compensavelKwhMes, E.kwh)
      .por(`G${n}`, limpo(l.pctAtual / 100, 8), E.pct).por(`H${n}`, limpo(l.pctNovo / 100, 8), E.novo).por(`I${n}`, { f: `(H${n}-G${n})*100`, v: limpo(l.pctNovo - l.pctAtual) }, PP)
      .por(`J${n}`, l.acao, E.meio).por(`K${n}`, motivoCurto(l), E.texto).por(`L${n}`, l.motivoTexto, E.texto).por(`M${n}`, papel, E.meio).por(`N${n}`, usinas, E.kwh);
  });
  return aba;
}

function abaAcoes(d, aviso) {
  const grupos = new Map();
  d.ucs.forEach((x) => { const k = [x.concessao, x.l.acao, motivoCurto(x.l)], chave = k.join('|'); if (!grupos.has(chave)) grupos.set(chave, { k, ls: [] }); grupos.get(chave).ls.push(x.l); });
  const ordem = ['Incluir', 'Manter', 'Zerar'], lugar = (nome) => d.concessoes.findIndex((c) => c.nome === nome);
  const itens = [...grupos.values()].sort((a, b) => lugar(a.k[0]) - lugar(b.k[0]) || ordem.indexOf(a.k[1]) - ordem.indexOf(b.k[1]) || b.ls.length - a.ls.length), fim = INICIO + Math.max(itens.length, 1) - 1;
  const aba = criar(ACOES, 'Ações por concessão', d, aviso, [['Concessão', largura(d.concessoes.map((c) => c.nome), 16, 24)], ['Ação', 12], ['Motivo', 30], ['UCs', 10], ['Consumo compensável (kWh/mês)', 18], ['Saldo (kWh)', 16]], { filtro: `A${INICIO - 1}:F${fim}` });
  itens.forEach(({ k, ls }, i) => {
    const n = INICIO + i, onde = ['A', 'J', 'K'].map((c, j) => `${coluna(d, c)},${'ABC'[j]}${n}`).join(',');
    k.forEach((x, j) => aba.por(`${'ABC'[j]}${n}`, x, j === 1 ? E.meio : E.texto));
    aba.por(`D${n}`, { f: `COUNTIFS(${onde})`, v: ls.length }, E.kwh);
    [['E', 'F', (l) => l.compensavelKwhMes], ['F', 'E', (l) => l.saldoKwh]].forEach(([c, de, f]) => aba.por(`${c}${n}`, { f: `SUMIFS(${coluna(d, de)},${onde})`, v: limpo(soma(ls, f)) }, E.kwh));
  });
  aba.por(`A${fim + 1}`, 'TOTAL', E.totalTexto).por(`B${fim + 1}`, '', E.totalTexto).por(`C${fim + 1}`, '', E.totalTexto);
  [['D', () => 1], ['E', (l) => l.compensavelKwhMes], ['F', (l) => l.saldoKwh]].forEach(([c, f]) => aba.por(`${c}${fim + 1}`, { f: `SUM(${c}${INICIO}:${c}${fim})`, v: limpo(soma(d.ucs, (x) => f(x.l))) }, E.totalKwh));
  return aba.por(`A${fim + 2}`, 'Uma linha por UC em cada usina: a que estava em duas aparece nas duas.', E.nota);
}

function abaValidacao(d, aviso, funil) {
  const { res } = d, ls = d.ucs.map((x) => x.l), fimUsinas = INICIO + d.usinas.length - 1, fimFunil = funil.fim;
  const conta = (f) => ls.filter(f).length, uc = (...pares) => `COUNTIFS(${pares.map(([c, x]) => `${coluna(d, c)},"${x}"`).join(',')})`;
  const resumo = (c) => daAba(RESUMO, `$${c}$${INICIO}:$${c}$${fimUsinas}`), noFunil = (c) => daAba(FUNIL, `$${c}$${INICIO}:$${c}$${fimFunil}`);
  const porUsina = (f) => d.usinas.filter(({ u }) => f(u, ls.filter((l) => l.usinaId === u.id))).length;
  const diferentes = (oQue) => [...funil.linhas].filter(([n, l]) => n >= INICIO && n <= fimFunil && l.get(2).v === oQue && l.get(9).v !== 0).length;
  const contratada = soma(res.concessoes, (c) => c.contratadaKwhMes) - soma(res.usinas, (u) => u.contratadaKwhMes);
  // cada verificação conta problemas: o esperado é zero
  const itens = [
    ['Novo rateio soma 100% em cada usina', 'usinas fora de 100%', { f: `SUMPRODUCT((${resumo('I')}>0)*(ROUND(${resumo('S')},4)<>1))`, v: porUsina((_, x) => x.some((l) => l.pctNovo > 0) && limpo(soma(x, (l) => l.pctNovo), 2) !== 100) }],
    ['Ação coerente com o rateio', 'UCs com ação e rateio que não combinam', { f: [uc(['J', 'Zerar'], ['H', '>0']), uc(['J', 'Manter'], ['H', '0']), uc(['J', 'Incluir'], ['H', '0']), uc(['J', 'Incluir'], ['G', '>0'])].join('+'), v: conta((l) => l.acao === 'Zerar' && l.pctNovo > 0) + conta((l) => l.acao !== 'Zerar' && !(l.pctNovo > 0)) + conta((l) => l.acao === 'Incluir' && l.pctAtual > 0) }],
    ['UC nova entra sem saldo', 'UCs novas com saldo', { f: uc(['K', `=${MOTIVO.novaSemSaldo}`], ['E', '>0']), v: conta((l) => l.motivo === 'novaSemSaldo' && l.saldoKwh > 0) }],
    ['Nenhuma UC com rateio em duas usinas', 'linhas de UC repetida no novo rateio', { f: uc(['N', '>1'], ['H', '>0']), v: d.ucs.filter((x) => x.usinas > 1 && x.l.pctNovo > 0).length }],
    ['Quem fica tem pelo menos 0,01%', 'UCs abaixo do mínimo', { f: uc(['H', '>0'], ['H', '<0.00009999']), v: conta((l) => l.pctNovo > 0 && l.pctNovo < 0.009999) }],
    ['Funil de UCs fecha em cada concessão', 'concessões com diferença', { f: `COUNTIFS(${noFunil('B')},"UCs",${noFunil('I')},"<>0")`, v: diferentes('UCs') }],
    ['Consumo fecha em cada concessão', 'concessões com diferença', { f: `COUNTIFS(${noFunil('B')},"Consumo*",${noFunil('I')},"<>0")`, v: diferentes('Consumo compensável (kWh/mês)') }],
    ['Ponte do saldo fecha em cada concessão', 'concessões com diferença (atual − saem + entram = abertura)', { f: `COUNTIFS(${noFunil('B')},"Saldo*",${noFunil('I')},"<>0")`, v: diferentes('Saldo de créditos (kWh)') }],
    ['Contratada das concessões = soma das usinas', 'kWh/mês de diferença', { f: `ROUND(${limpo(soma(res.concessoes, (c) => c.contratadaKwhMes))}-SUM(${resumo('C')}),2)`, v: limpo(contratada, 2) }],
    ['Nenhuma fórmula com erro', 'células com erro', { f: `SUMPRODUCT(--ISERROR(${daAba(RESUMO, `$A$${INICIO}:$S$${fimUsinas + 1}`)}))+SUMPRODUCT(--ISERROR(${daAba(FUNIL, `$C$${INICIO}:$I$${fimFunil + 3}`)}))`, v: 0 }],
  ];
  const aba = criar(VALIDACAO, 'Validação', d, aviso, [['Verificação', 46], ['O que conta', 52], ['Encontrado', 13], ['Resultado', 13], ['Detalhe', 90]], { umaPagina: false, regras: [
    { faixa: 'D5:D200', formula: 'OR($D5="Conferir",$D5="Erro")', estilo: { cor: '9C2F12', fundo: 'FCE4D6', negrito: true } }, { faixa: 'D5:D200', formula: '$D5="OK"', estilo: { cor: '2C6B1E', fundo: 'E2EFDA' } }, { faixa: 'D5:D200', formula: '$D5="Alerta"', estilo: { cor: '7A4B00', fundo: 'FFF2CC' } },
  ] });
  itens.forEach(([oQue, oQueConta, valor], i) => {
    const n = INICIO + i;
    aba.por(`A${n}`, oQue, E.texto).por(`B${n}`, oQueConta, E.texto).por(`C${n}`, valor, { ...E.kwh, fmt: '#,##0.##' }).por(`D${n}`, { f: `IF(C${n}=0,"OK","Conferir")`, v: valor.v === 0 ? 'OK' : 'Conferir' }, E.meio).por(`E${n}`, 'Refeita aqui por fórmula. Esperado: 0', E.leitura);
  });
  const t = INICIO + itens.length + 1;
  aba.faixa(`A${t}:E${t}`, 'Verificações do cálculo, com fundamento e código', E.bloco);
  res.validacoes.forEach((v, i) => {
    const n = t + 1 + i, alt = Math.max(alturaDoTexto(v.detalhe, 90), alturaDoTexto(v.descricao, 46), alturaDoTexto(v.fonte, 52));
    aba.por(`A${n}`, v.descricao, E.motivo).por(`B${n}`, v.fonte, E.leitura).por(`C${n}`, v.codigo, E.meio).por(`D${n}`, SEVERIDADE[v.severidade] || v.severidade, E.meio).por(`E${n}`, v.detalhe, E.motivo);
    if (alt) aba.altura(n, alt);
  });
  return aba;
}

/** Controle do mês. @param {Pedido} pedido @returns {{ nome: string, bytes: Uint8Array }} */
export function controleDoMes({ res, entrada, comprimir, quando = new Date(), aviso = '' }) {
  const d = dados(res, entrada), funil = abaFunil(d, aviso);
  const abas = [abaResumo(d, aviso), funil, abaUcs(d, aviso), abaAcoes(d, aviso), abaValidacao(d, aviso, funil)];
  return { nome: `Controle do rateio ${res.competencia}.xlsx`, bytes: zipar(montarLivro({ titulo: `Controle do rateio GD ${compBR(res.competencia)}`, abas, quando }), { comprimir, quando }) };
}
