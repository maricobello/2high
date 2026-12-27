// Leitura da planilha importada (abas Usinas e UCs) ou do JSON → entrada do motor.
// Módulo puro, sem tela: os testes rodam em cima das mesmas regras que o app usa.
// Entra só o que o cálculo usa, e sem dado pessoal: cada titular e cada texto passa pelo auditor LGPD (lgpd.js).
import { colunaPessoal, dadosPessoais, documento, mostravel, titularPessoa, tituloSeparado } from './lgpd.js';
import { semAcento } from './texto.js';

/** Mês corrido de "AAAA-MM" e o "MM/AAAA" que fica k meses depois de `base`. */
export const mesIdx = (c) => { const [a, m] = c.split('-').map(Number); return a * 12 + m - 1; };
export const mesBR = (base, k) => { const t = mesIdx(base) + k; return `${String((t % 12) + 1).padStart(2, '0')}/${Math.floor(t / 12)}`; };

const texto = (v) => String(v ?? '').trim();

/** Número de célula de planilha: número já pronto ou texto em pt-BR ("145.100", "1.234,56", "12,5%", "R$ 0,66/kWh")
 *  ou en-US ("1,234.56"). Com vírgula e ponto, o último é o decimal; só pontos em grupos de 3 depois de um dígito
 *  não zero = milhar ("145.100" → 145100; "0.661" e "12.5" seguem decimais). Vazio e traço = 0.
 *  null = não é número (erro do Excel, texto, MWh): quem chama avisa, em vez de calcular com zero calado. */
export function lerNumero(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = texto(v);
  if (/^[-–—]?$/.test(t)) return 0;
  let s = t.replace(/R\$|\/?\s*kWh|\/\s*m[eê]s|[%\s]/gi, '');
  if (!/^[-+]?[\d.,]*\d$/.test(s)) return null;
  const virg = s.lastIndexOf(','), ponto = s.lastIndexOf('.');
  if (virg >= 0 && ponto >= 0) s = virg > ponto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (/^[-+]?\d{1,3}(,\d{3}){2,}$/.test(s)) s = s.replace(/,/g, '');
  else if (virg >= 0) s = s.replace(',', '.');
  else if (/^[-+]?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return Number.isFinite(+s) ? +s : null;
}

/** Títulos aceitos por campo (comparados sem acento, maiúscula nem símbolo); o primeiro é o do modelo Excel. */
const COLUNAS_USINA = {
  id: ['id', 'id usina', 'usina id', 'código'], nome: ['nome', 'usina', 'nome usina'], distribuidora: ['distribuidora', 'concessão', 'área de concessão'],
  contratadaKwhMes: ['contratada', 'energia contratada', 'contratada kWh/mês', 'contratada kWh'], geradaMediaKwh: ['gerada média', 'gerada', 'geração média', 'gerada média kWh', 'geração'],
  injetadaMediaKwh: ['injetada média', 'injetada', 'injeção média', 'injetada média kWh'], periodoMedia: ['período da média', 'período', 'período média'],
  potenciaKw: ['potência kW', 'potência'], modalidade: ['modalidade'], titularCnpjRaiz: ['CNPJ raiz', 'CNPJ', 'CNPJ da usina'], cliente: ['cliente', 'empresa'],
  faturaMeses: ['fatura meses'], faturaPeriodo: ['fatura período'],
};
const COLUNAS_UC = {
  instalacao: ['instalação', 'nº instalação', 'número instalação', 'nr instalação', 'UC'], apelido: ['apelido', 'nome'], usinaId: ['usina', 'id usina', 'usina id'],
  pctAtual: ['rateio atual', 'rateio', 'percentual', 'pct', 'pct rateio'], saldoKwh: ['saldo', 'saldo kWh', 'saldo de créditos'],
  compensavelKwhMes: ['consumo compensável', 'compensável', 'consumo compensável kWh/mês', 'compensável kWh/mês'], distribuidora: ['distribuidora'],
  ativa: ['ativa', 'status'], temFatura: ['tem fatura', 'fatura'], subgrupo: ['subgrupo'], tarifaRsKwh: ['tarifa', 'tarifa R$/kWh', 'tarifa RS/kWh'],
  fixaZero: ['fixa zero', 'travada'], titularCnpjRaiz: ['CNPJ raiz', 'CNPJ', 'CNPJ da UC'],
};
/** Colunas que dizem de quem é a UC ou a usina. Só servem para conferir se é empresa: da célula fica, no máximo, a raiz do CNPJ. */
const DO_TITULAR = /\b(cpf|cnpj)\b|^(nome d[eo] |nome |documento d[eo] )?(titular|consumidor|cliente)$|^razao social$/;
const DE_OUTRO = /\b(responsavel|contato|locador|locadora|locatari[oa]|proprietari[oa]|representante|gestor|usuario|cadastro|socio|procurador|sindic[oa]|fiador|inquilin[oa]|morador|distribuidora|concessionaria|fornecedor|usina|geradora?|consorcio)\b/;
/** Sem estas o rateio sai errado sem ninguém notar (saldo que falta viraria "UC sem saldo"). Lista = basta uma. */
const ESSENCIAIS_USINA = [['nome', 'id'], ['distribuidora'], ['contratadaKwhMes'], ['geradaMediaKwh']];
const ESSENCIAIS_UC = [['instalacao'], ['usinaId'], ['pctAtual'], ['saldoKwh'], ['compensavelKwhMes']];

/** Planilha recusada: faltam colunas essenciais. `semUso` = colunas da planilha que o app não reconheceu. */
export class ErroPlanilha extends Error {
  /**
   * @param {{ aba: string, coluna: string, aceitos: string[] }[]} faltas
   * @param {{ aba: string, coluna: string }[]} semUso
   */
  constructor(faltas, semUso) {
    super(`faltam colunas: ${faltas.map((f) => `${f.coluna} (aba ${f.aba})`).join(', ')}`);
    this.name = 'ErroPlanilha';
    this.faltas = faltas;
    this.semUso = semUso;
  }
}

const ehTotal = (v) => /^(sub ?)?total( geral)?$/.test(semAcento(v));

const letra = (i) => (i > 25 ? letra(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
/** Destino de cada coluna: campo do cálculo (`pos`), mês a mês, titular ou nenhum. Duas colunas para o mesmo campo: vale
 *  o título que vem antes na lista de aceitos ("Apelido", e não "Nome"). Título com dado pessoal (arquivo sem linha de
 *  títulos) aparece como "coluna C". `alvo(título)` = { campo, ordem } ou nada. */
function separarColunas(aba, titulos, alvo, mes) {
  const pos = {}, ordem = {}, meses = [], titulares = [], pessoais = [], semUso = [];
  for (const [i, t] of titulos) {
    const a = alvo(t);
    if (a && a.campo !== 'titularCnpjRaiz' && !(ordem[a.campo] <= a.ordem)) { pos[a.campo] = i; ordem[a.campo] = a.ordem; }
  }
  titulos.forEach(([i, t], k) => {
    const titulo = tituloSeparado(t), campo = alvo(t)?.campo, m = titulo.match(mes);
    if (!titulo || (campo && pos[campo] === i)) return;
    if (campo === 'titularCnpjRaiz') { titulares.push(i); return; }
    if (m) { meses.push({ i, t: +m[2] * 12 + +m[1] - 1 }); return; }
    const coluna = mostravel(t) ? texto(t) : `coluna ${letra(k)}`;
    const doTitular = !campo && DO_TITULAR.test(titulo) && !DE_OUTRO.test(titulo);
    if (doTitular) titulares.push(i);
    if (colunaPessoal(t)) pessoais.push(doTitular && titulo.includes('cnpj') ? `${coluna} (fica só a raiz do CNPJ)` : coluna);
    else if (!doTitular) semUso.push({ aba, coluna });
  });
  return { aba, pos, meses, titulares, pessoais, semUso };
}
/** Aba aberta: acha a linha dos títulos (a que reconhece mais colunas entre as 30 primeiras: relatório costuma
 *  ter cabeçalho em cima) e o destino de cada coluna, com as colunas mês a mês "<prefixo> MM/AAAA". */
function abrirAba(aba, matriz, colunas, prefixoMes) {
  const campoDe = new Map(Object.entries(colunas).flatMap(([campo, nomes]) => nomes.map((n, ordem) => [semAcento(n), { campo, ordem }])));
  const alvo = (t) => campoDe.get(semAcento(t));
  let l0 = 0, melhor = 0;
  matriz.slice(0, 30).forEach((l, i) => {
    const n = l.filter(alvo).length;
    if (n > melhor) { melhor = n; l0 = i; }
  });
  const a = separarColunas(aba, (matriz[l0] || []).map((t, i) => [i, t]), alvo, new RegExp(`^${prefixoMes} (\\d{1,2}) (\\d{4})$`));
  return {
    ...a, titulo: (i) => texto(matriz[l0][i]), minimo: 2,
    linhas: matriz.slice(l0 + 1).map((cel, i) => ({ n: l0 + i + 2, cel, v: (campo) => (campo in a.pos ? cel[a.pos[campo]] ?? '' : '') })),
    faltas: (essenciais) => essenciais.filter((g) => !g.some((c) => c in a.pos)).map(([c]) => ({ aba, coluna: colunas[c][0], aceitos: colunas[c] })),
  };
}
/** Lista do JSON com a mesma cara da aba aberta: cada chave é uma coluna e cada item é uma linha. */
function abrirLista(aba, itens, colunas, outras) {
  const chaves = [...new Set(itens.flatMap((x) => Object.keys(x ?? {})))].filter((k) => !outras.includes(k));
  const a = separarColunas(aba, chaves.map((k) => [k, k]), (k) => (Object.hasOwn(colunas, k) ? { campo: k, ordem: 0 } : null), /^$/);
  return { ...a, titulo: (k) => k, minimo: 1, linhas: itens.map((x, i) => ({ n: i + 1, cel: x ?? {}, v: (campo) => x?.[campo] ?? '' })) };
}

/** O que o arquivo trouxe com ressalva, no formato das validações do motor: entra na mesma lista (tela, Excel e PDF).
 *  L = auditoria LGPD; P = leitura da planilha. */
const PESSOA = 'LGPD (Lei 13.709/2018), art. 5º, I: dado pessoal é o de pessoa natural';
const NECESSARIO = 'LGPD (Lei 13.709/2018), art. 6º, III: só o necessário ao cálculo';
const RESSALVAS = {
  L01: ['erro', 'Titular pessoa física: fica fora do cálculo', PESSOA],
  L02: ['info', 'Coluna com dado pessoal: descartada na leitura', NECESSARIO],
  L03: ['alerta', 'Dado pessoal em texto: apagado na leitura', NECESSARIO],
  L04: ['info', 'Titular não conferido: não dá para dizer se é empresa', PESSOA],
  P01: ['erro', 'Valor da planilha que não é número, contado como zero'],
  P02: ['erro', 'Usina repetida na planilha: vale a primeira linha'],
  P03: ['alerta', 'Linha da planilha sem instalação ou sem dados: ficou de fora'],
  P04: ['alerta', 'Coluna opcional da planilha com valor que não é número'],
  P05: ['alerta', 'Situação da planilha que o app não conhece, contada como sim'],
  P06: ['alerta', 'Coluna da planilha sem nenhum valor preenchido'],
  P07: ['info', 'Coluna da planilha que o cálculo não usa'],
};
const SEM_RESSALVA = { L: ['L00', 'Nenhum dado pessoal nos campos usados', PESSOA], P: ['P00', 'Planilha importada lida por inteiro', ''] };
const lista = (v, max) => v.slice(0, max).join(', ') + (v.length > max ? ` e mais ${v.length - max}` : '');
/** Junta o que foi apontado por código e lugar. `anteriores` = ressalvas de um JSON que o app exportou: continuam valendo. */
function novaConferencia([linha, linhas], anteriores = []) {
  const notas = new Map(), antes = new Map();
  for (const { codigo, detalhe } of anteriores) {
    if (!Object.hasOwn(RESSALVAS, codigo) || codigo === 'L04') continue; // o L04 fala das UCs que ficaram: é refeito
    const semExemplo = texto(detalhe).replace(/ \(([^)]*)\)/g, (t, exemplo) => (mostravel(exemplo) ? t : ''));
    antes.set(codigo, semExemplo.split(' · ').filter((x) => !dadosPessoais(x, { nome: true }).length).join(' · '));
  }
  const detalhe = ([onde, n]) => {
    const exemplos = [...n.exemplos];
    if (!n.linhas.length) return exemplos.length ? `${onde} ${lista(exemplos, 12)}` : onde.replace(/:$/, '');
    return `${onde} ${n.linhas.length > 1 ? linhas : linha} ${lista(n.linhas, 6)}${exemplos.length ? ` (${lista(exemplos, 3)})` : ''}`;
  };
  return {
    anotar(codigo, onde, n, exemplo) {
      const porLugar = notas.get(codigo) || notas.set(codigo, new Map()).get(codigo);
      const nota = porLugar.get(onde) || porLugar.set(onde, { linhas: [], exemplos: new Set() }).get(onde);
      if (n) nota.linhas.push(n);
      if (exemplo && mostravel(exemplo)) nota.exemplos.add(exemplo);
    },
    /** @param {{ L: string, P: string }} resumo o que dizer quando a auditoria (L) ou a leitura (P) não teve ressalva */
    itens(resumo) {
      const r = Object.entries(RESSALVAS).filter(([c]) => notas.has(c) || antes.has(c)).map(([codigo, [severidade, descricao, fonte = '']]) => ({
        codigo, descricao, severidade, detalhe: [antes.get(codigo), ...[...(notas.get(codigo) || [])].map(detalhe)].filter(Boolean).join(' · '), fonte,
      }));
      const ok = Object.entries(SEM_RESSALVA).filter(([tipo]) => !r.some((x) => x.codigo[0] === tipo && x.severidade !== 'info'));
      return [...ok.map(([tipo, [codigo, descricao, fonte]]) => ({ codigo, descricao, severidade: 'ok', detalhe: resumo[tipo], fonte })), ...r];
    },
  };
}

// vale a primeira palavra: "Inativa - sem consumo" é não, "Ativa com débito" é sim
const SIM = /^(s|sim|true|verdadeiro|1|x|ok|ativ[ao]|normal|regular|ligad[ao]|em operacao)\b/;
const NAO = /^(n|nao|false|falso|0|inativ[ao]|desativad[ao]|cancelad[ao]|encerrad[ao]|desligad[ao]|cortad[ao]|suspens[ao]|baixad[ao])\b/;
/** Id, nome ou instalação; erro do Excel e fórmula sem valor não identificam nada. */
const identificador = (v) => (/^[#=]/.test(texto(v)) ? '' : texto(v));
/** Id da planilha que serve de id no app: código curto. Ele aparece no endereço da página, que fica no histórico do navegador; nome, não. */
const CODIGO = /^(?=.*\d)[\w./-]{1,20}$/;
/** No lugar do id de uma usina de pessoa física: as UCs que apontam para ela também saem. */
const FISICA = 'pessoa física';

/**
 * Usinas (U) e UCs (C) abertas de um arquivo → entrada do motor, conferida e sem dado pessoal. O que entrou com ressalva
 * volta em `conferencia`, com a coluna e a linha; `auditoria` é a parte LGPD em números.
 * `doArquivo` = o que muda entre planilha e JSON: séries mês a mês, faturas da usina e rateio em fração.
 */
function montar(U, C, conf, doArquivo) {
  const lugar = (aba, i) => `${aba.aba}, ${aba.titulo(i)}:`;
  const essenciais = new Set([...ESSENCIAIS_USINA, ...ESSENCIAIS_UC].flat());
  const numero = (aba, l, campo) => {
    const v = l.v(campo), x = lerNumero(v);
    if (x === null) conf.anotar(essenciais.has(campo) ? 'P01' : 'P04', lugar(aba, aba.pos[campo]), l.n, texto(v));
    return x ?? 0;
  };
  const simNao = (l, campo, padrao) => {
    const v = semAcento(l.v(campo));
    if (v === '' || SIM.test(v) || NAO.test(v)) return v === '' ? padrao : SIM.test(v);
    conf.anotar('P05', lugar(C, C.pos[campo]), l.n, texto(l.v(campo)));
    return true;
  };
  /** Linhas de usina ou UC. Em branco e total saem caladas; sem identificação, ou só com ela (nota de rodapé), são apontadas. */
  const identificadas = (aba, id) => aba.linhas.filter((l) => {
    const cheias = Object.values(l.cel).filter((x) => texto(x) !== ''), v = id(l);
    if (v && !ehTotal(v) && cheias.length >= aba.minimo) return true;
    if (cheias.length && !cheias.some(ehTotal)) conf.anotar('P03', `${aba.aba}:`, l.n);
    return false;
  });
  const linhasUsina = identificadas(U, (l) => identificador(l.v('id')) || identificador(l.v('nome')));
  const linhasUc = identificadas(C, (l) => { const v = identificador(l.v('instalacao')); return /\d/.test(v) ? v : ''; });

  // ---- auditor LGPD: titular pessoa física sai do cálculo e dado pessoal em texto é apagado
  let ocultos = 0, fisicas = 0;
  /** De quem é a linha: a raiz do CNPJ ou, sem CNPJ, por que parece ser de pessoa física. */
  const titular = (aba, l) => {
    const celulas = aba.titulares.map((i) => l.cel[i]), docs = celulas.map(documento).filter(Boolean);
    const cnpj = docs.find((d) => d.tipo === 'cnpj');
    return { raiz: cnpj?.raiz ?? '', fisica: cnpj ? '' : docs.length ? 'CPF' : celulas.some(titularPessoa) ? 'nome no titular' : '' };
  };
  const deFora = (aba, l, porque) => { conf.anotar('L01', `${aba.aba}:`, l.n, porque); fisicas++; };
  const apontar = (aba, l, campo, achados) => { if (achados.length) ocultos++; achados.forEach((tipo) => conf.anotar('L03', lugar(aba, aba.pos[campo]), l.n, tipo)); return achados.length > 0; };
  /** Colunas em que muita célula parece nome de pessoa: saem inteiras, porque os nomes que o auditor não conhece passariam. */
  const inteiras = new Set();
  for (const [aba, linhas, campo] of [[U, linhasUsina, 'nome'], [U, linhasUsina, 'cliente'], [C, linhasUc, 'apelido']]) {
    const cheias = linhas.map((l) => texto(l.v(campo))).filter(Boolean), nomes = cheias.filter((t) => dadosPessoais(t, { nome: true }).includes('nome')).length;
    if (nomes < 3 || nomes < cheias.length * 0.2) continue;
    inteiras.add(`${aba.aba} ${campo}`);
    ocultos += cheias.length;
    conf.anotar('L03', `${lugar(aba, aba.pos[campo])} coluna inteira (${nomes} de ${cheias.length} parecem nome de pessoa)`);
  }
  /** Texto que o cálculo ou a tela usam, sem dado pessoal: o que o auditor acha vira vazio. */
  const limpo = (aba, l, campo) => {
    const t = texto(l.v(campo));
    return inteiras.has(`${aba.aba} ${campo}`) || apontar(aba, l, campo, dadosPessoais(t, { nome: true })) ? '' : t;
  };
  /** Da instalação com nome ou contato junto fica só o número (onze dígitos aqui são instalação, não CPF). */
  const instalacao = (l) => {
    const t = texto(l.v('instalacao'));
    return apontar(C, l, 'instalacao', dadosPessoais(t, { nome: true }).filter((x) => x !== 'CPF')) ? t.match(/\d[\d./-]*/)[0] : t;
  };

  const usinas = [], porId = new Map(), porNome = new Map(); // id e nome no arquivo → id no app
  const usados = new Set(linhasUsina.map((l) => identificador(l.v('id'))));
  const idNeutro = () => { let k = usinas.length + 1; while (usados.has(`usina-${k}`)) k++; usados.add(`usina-${k}`); return `usina-${k}`; };
  for (const l of linhasUsina) {
    const codigo = identificador(l.v('id')), nome = identificador(l.v('nome')), chave = semAcento(nome || codigo);
    const anterior = codigo ? porId.get(codigo) : porNome.get(chave), dono = titular(U, l);
    if (dono.fisica || anterior === FISICA) {
      deFora(U, l, dono.fisica || 'mesma usina');
      if (codigo) porId.set(codigo, FISICA);
      porNome.set(chave, FISICA);
      continue;
    }
    if (anterior) { conf.anotar('P02', `${usinas.find((u) => u.id === anterior).nome}:`, l.n); continue; }
    const codigoLimpo = !nome || CODIGO.test(codigo) ? limpo(U, l, 'id') : '';
    const id = CODIGO.test(codigoLimpo) ? codigoLimpo : idNeutro();
    if (codigo) porId.set(codigo, id);
    porNome.set(chave, id);
    const previsao = doArquivo.previsao(l), faturaUsina = doArquivo.fatura(l, numero);
    usinas.push({
      id, nome: (nome ? limpo(U, l, 'nome') : codigoLimpo) || `Usina ${usinas.length + 1}`, distribuidora: limpo(U, l, 'distribuidora'), cliente: limpo(U, l, 'cliente'),
      contratadaKwhMes: numero(U, l, 'contratadaKwhMes'), geradaMediaKwh: numero(U, l, 'geradaMediaKwh'), injetadaMediaKwh: numero(U, l, 'injetadaMediaKwh'),
      periodoMedia: limpo(U, l, 'periodoMedia'), potenciaKw: numero(U, l, 'potenciaKw'), modalidade: limpo(U, l, 'modalidade'), titularCnpjRaiz: dono.raiz,
      ...(previsao ? { injetadaPrevistaKwh: previsao } : {}), ...(faturaUsina ? { faturaUsina } : {}),
    });
  }

  const lidas = linhasUc.map((l) => {
    const ref = texto(l.v('usinaId')), usina = porId.get(ref) ?? porNome.get(semAcento(ref)), dono = titular(C, l), pctAtual = numero(C, l, 'pctAtual');
    if (dono.fisica || usina === FISICA) { deFora(C, l, dono.fisica || 'usina de pessoa física'); return { fora: true, usinaId: usina, pctAtual }; }
    const historico = doArquivo.historico(l);
    return {
      instalacao: instalacao(l), apelido: limpo(C, l, 'apelido'), usinaId: !ref ? null : usina ?? (limpo(C, l, 'usinaId') || 'usina sem cadastro'),
      pctAtual, saldoKwh: numero(C, l, 'saldoKwh'), compensavelKwhMes: numero(C, l, 'compensavelKwhMes'), distribuidora: limpo(C, l, 'distribuidora'),
      ativa: simNao(l, 'ativa', true), temFatura: simNao(l, 'temFatura', true), subgrupo: limpo(C, l, 'subgrupo'), tarifaRsKwh: numero(C, l, 'tarifaRsKwh'),
      fixaZero: simNao(l, 'fixaZero', false), titularCnpjRaiz: dono.raiz, ...(historico ? { historicoCompensavelKwh: historico } : {}),
    };
  });
  // rateio em fração (0 a 1) → percentual, usina por usina, ainda com as UCs que ficam de fora
  for (const { id } of doArquivo.fracao ? usinas : []) {
    const g = lidas.filter((l) => l.usinaId === id);
    const soma = g.reduce((a, l) => a + l.pctAtual, 0);
    if (soma > 0 && soma <= 1.0001) g.forEach((l) => (l.pctAtual *= 100));
  }
  const ucs = lidas.filter((l) => !l.fora);
  if (!usinas.length || !ucs.length) {
    const [aba, uma] = usinas.length ? ['UCs', 'UC'] : ['Usinas', 'usina'];
    throw new Error(fisicas ? `nenhuma ${uma} de empresa na aba "${aba}": titular pessoa física fica fora do cálculo (LGPD)` : `a aba "${aba}" não tem nenhuma ${uma} preenchida`);
  }

  for (const [aba, linhas, exigidas] of [[U, linhasUsina, ESSENCIAIS_USINA], [C, linhasUc, ESSENCIAIS_UC]]) {
    // grupo com alternativa (nome ou id) fica de fora: basta um dos dois preenchido
    for (const [campo, alternativa] of exigidas) if (!alternativa && campo in aba.pos && linhas.every((l) => texto(l.v(campo)) === '')) conf.anotar('P06', lugar(aba, aba.pos[campo]));
    aba.pessoais.forEach((coluna) => conf.anotar('L02', `${aba.aba}:`, null, coluna));
    aba.semUso.forEach((x) => conf.anotar('P07', `${x.aba}:`, null, x.coluna));
  }
  const total = ucs.length, comCnpj = ucs.filter((u) => u.titularCnpjRaiz).length;
  if (comCnpj < total) conf.anotar('L04', comCnpj ? `${total - comCnpj} de ${total} UCs sem CPF nem CNPJ` : 'a planilha não traz CPF nem CNPJ das UCs');
  return {
    usinas, ucs,
    conferencia: conf.itens({ L: comCnpj === total ? `CNPJ nas ${total} UCs` : `${usinas.length} usinas e ${total} UCs conferidas`, P: `${usinas.length} usinas e ${total} UCs` }),
    auditoria: { colunas: U.pessoais.length + C.pessoais.length, ocultos, fisicas, titularConferido: comCnpj, ucs: total },
  };
}

/**
 * Abas "Usinas" e "UCs" como matriz de células (linha i = linha i + 1 do Excel) → usinas e UCs da entrada do motor.
 * Sem coluna essencial lança ErroPlanilha: melhor não importar do que calcular com zero.
 * @param {{ usinas: any[][], ucs: any[][] }} abas
 * @param {string} competencia AAAA-MM
 * @returns {{ usinas: any[], ucs: any[], conferencia: any[], auditoria: Record<string, number> }}
 */
export function lerPlanilha({ usinas: matrizUsinas, ucs: matrizUcs }, competencia) {
  const U = abrirAba('Usinas', matrizUsinas, COLUNAS_USINA, 'injetada prevista');
  const C = abrirAba('UCs', matrizUcs, COLUNAS_UC, 'consumo');
  const faltas = [...U.faltas(ESSENCIAIS_USINA), ...C.faltas(ESSENCIAIS_UC)];
  if (faltas.length) throw new ErroPlanilha(faltas, [...U.semUso, ...C.semUso]);
  const mes0 = mesIdx(competencia), conf = novaConferencia(['linha', 'linhas']);
  /** Coluna mês a mês: null = mês vazio (ou que não é número, apontado). */
  const doMes = (aba, l, { i }) => {
    const v = l.cel[i], x = texto(v) === '' ? null : lerNumero(v);
    if (x === null && texto(v) !== '') conf.anotar('P04', `${aba.aba}, ${aba.titulo(i)}:`, l.n, texto(v));
    return x;
  };
  const mesesHist = C.meses.filter((x) => x.t <= mes0).sort((x, y) => x.t - y.t);
  return montar(U, C, conf, {
    /** Do mês seguinte à competência em diante, até o primeiro mês vazio. */
    previsao(l) {
      const v = [];
      for (let k = 1; ; k++) {
        const c = U.meses.find((x) => x.t === mes0 + k), x = c ? doMes(U, l, c) : null;
        if (x === null) return v;
        v.push(x);
      }
    },
    /** Do mês mais antigo ao mais recente, até a competência; vazio = mês sem fatura. */
    historico(l) {
      const v = mesesHist.map((c) => doMes(C, l, c));
      return v.some((x) => x != null) ? v : null;
    },
    fatura: (l, numero) => (texto(l.v('faturaMeses')) === '' ? null : { meses: numero(U, l, 'faturaMeses'), periodo: numero(U, l, 'faturaPeriodo' in U.pos ? 'faturaPeriodo' : 'faturaMeses') }),
    fracao: true,
  });
}

/** Excel → abas Usinas e UCs como matriz de células, linha i = linha i + 1 do Excel. Erro (#N/A) e fórmula sem valor
 *  guardado (planilha gerada por script e nunca aberta no Excel) chegam como texto: a biblioteca os daria como vazio. */
export function abrirExcel(XLSX, bytes) {
  let wb;
  try { wb = XLSX.read(bytes, { sheetStubs: true }); } catch (e) {
    throw new Error(/password|encrypt/i.test(e.message) ? 'o arquivo está protegido (senha ou rótulo de confidencialidade): abra no Excel e salve uma cópia sem proteção' : 'o arquivo não abre como Excel: salve de novo como .xlsx');
  }
  const aba = (nome, prefixo) => wb.SheetNames.find((n) => semAcento(n) === nome) ?? wb.SheetNames.find((n) => semAcento(n).startsWith(prefixo));
  const nomes = { usinas: aba('usinas', 'usina'), ucs: aba('ucs', 'uc') };
  if (nomes.usinas === undefined || nomes.ucs === undefined) throw new Error('o Excel precisa das abas "Usinas" e "UCs"');
  const matriz = (nome) => {
    const ws = wb.Sheets[nome];
    for (const [ref, c] of Object.entries(ws)) {
      if (ref[0] === '!') continue;
      if (c.t === 'e') ws[ref] = { t: 's', v: c.w || '#ERRO' };
      else if (c.t === 'z' && c.f) ws[ref] = { t: 's', v: `=${c.f}` };
    }
    return ws['!ref'] ? XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: true, range: 0 }) : [];
  };
  return { usinas: matriz(nomes.usinas), ucs: matriz(nomes.ucs) };
}

/** JSON de entrada (usinas, ucs, params) ou o que o app exporta (resultado com a `entrada` dentro). Passa pela mesma
 *  auditoria da planilha: entram os campos do cálculo e o que a auditoria anterior já tinha apontado, mais nada.
 *  @returns {{ competencia?: string, usinas: any[], ucs: any[], params: Record<string, unknown>, conferencia: any[], auditoria: Record<string, number> }} */
export function lerJson(conteudo) {
  let j;
  try { j = JSON.parse(conteudo); } catch { throw new Error('o arquivo não é um JSON válido'); }
  const e = j?.entrada ?? j;
  const itens = (v) => (Array.isArray(v) ? v : []);
  if (!itens(e?.usinas).length || !itens(e?.ucs).length) throw new Error('o JSON não traz as usinas e UCs de entrada: exporte de novo em Exportar › JSON');
  const serie = (v) => (Array.isArray(v) ? v.map((x) => (x === null ? null : lerNumero(x) ?? 0)) : null);
  const lida = montar(
    abrirLista('Usinas', e.usinas, COLUNAS_USINA, ['injetadaPrevistaKwh', 'faturaUsina']),
    abrirLista('UCs', e.ucs, COLUNAS_UC, ['historicoCompensavelKwh']),
    novaConferencia(['item', 'itens'], itens(e.conferencia).filter((x) => x && typeof x === 'object')),
    {
      previsao: (l) => serie(l.cel.injetadaPrevistaKwh),
      historico: (l) => serie(l.cel.historicoCompensavelKwh),
      fatura: (l) => (l.cel.faturaUsina ? { meses: lerNumero(l.cel.faturaUsina.meses) ?? 0, periodo: lerNumero(l.cel.faturaUsina.periodo) ?? 0 } : null),
      fracao: false,
    },
  );
  for (const k of ['colunas', 'ocultos', 'fisicas']) lida.auditoria[k] += Math.max(0, Math.trunc(Number(e.auditoria?.[k])) || 0);
  return {
    ...(/^\d{4}-(0[1-9]|1[0-2])$/.test(e.competencia) ? { competencia: e.competencia } : {}), ...lida,
    params: Object.fromEntries(Object.entries(e.params ?? {}).filter(([k, v]) => typeof v === 'number' || typeof v === 'boolean' || (k === 'metodo' && /^[a-z]+$/.test(v)))),
  };
}
