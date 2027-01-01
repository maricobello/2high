// Leitura do arquivo importado (export da base, planilha modelo ou JSON) → entrada do motor.
// Módulo puro, sem tela: os testes rodam em cima das mesmas regras que o app usa.
// Entra só o que o cálculo usa, e sem dado pessoal: cada titular e cada texto passa pelo auditor LGPD (lgpd.js).
import { TARIFA_MAX, TARIFA_MIN, TARIFA_PADRAO } from './agressoras.js';
import { distribuidoraCanonica, distribuidoraDoNome } from './distribuidora.js';
import { anexarMeses, compensavelMedio, faturasPorUc } from './faturas.js';
import { colunaPessoal, dadosPessoais, documento, mostravel, nomeSeguro, titularPessoa, tituloSeparado } from './lgpd.js';
import { fotoVigente } from './foto.js';
import { chaveUc, plural, semAcento } from './texto.js';

/** Mês corrido de "AAAA-MM" e o "MM/AAAA" que fica k meses depois de `base`. */
export const mesIdx = (c) => { const [a, m] = c.split('-').map(Number); return a * 12 + m - 1; };
const mesDoIndice = (t) => `${String((t % 12) + 1).padStart(2, '0')}/${Math.floor(t / 12)}`;
export const mesBR = (base, k) => mesDoIndice(mesIdx(base) + k);

const texto = (v) => String(v ?? '').trim();
/** Cópia sem ligação com o arquivo: no navegador, um pedaço de texto segura na memória o texto inteiro de onde saiu, com o
 *  dado pessoal que a leitura descartou. */
const solta = (x) => JSON.parse(JSON.stringify(x));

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
/** Percentual em texto: um ponto só é decimal ("33.333" → 33,333), porque rateio não chega a mil. */
const lerPercentual = (v) => (/^\d{1,3}\.\d{3}\s*%?$/.test(texto(v)) ? parseFloat(texto(v)) : lerNumero(v));

/** Unidade de energia no fim do título: "k" em "Saldo (kWh)", "m" em "Contratada MWh/mês". Em "R$/kWh" não: é tarifa. */
const UNIDADE = /(?<!\br) ([km])wh( mes)?$/;
const unidade = (t) => semAcento(t).match(UNIDADE)?.[1];
/** Campos em kWh. Só eles aceitam a unidade no título ("Rateio (kWh)" não é o percentual); em MWh, são convertidos. */
const ENERGIA = new Set(['contratadaKwhMes', 'geradaMediaKwh', 'injetadaMediaKwh', 'faturaPeriodo', 'saldoKwh', 'compensavelKwhMes', 'consumoKwh', 'minimoKwh']);
/** Título para comparar: sem acento, maiúscula, símbolo, "de/da/do" nem a unidade no fim ("% do Rateio" → "rateio",
 *  "Saldo (kWh)" → "saldo"). */
const chaveTitulo = (t) => semAcento(t).replace(/\bd[aeo]s? /g, '').replace(UNIDADE, '');
const TARIFA = ['tarifa', 'tarifa R$/kWh', 'R$/kWh', 'tarifa RS/kWh'];
/** Títulos aceitos por campo; o primeiro é o do modelo Excel. */
const COLUNAS_USINA = {
  id: ['id', 'id da usina', 'usina id', 'código'], nome: ['nome', 'usina', 'nome da usina'], distribuidora: ['distribuidora', 'concessionária', 'concessão', 'área de concessão'],
  contratadaKwhMes: ['contratada', 'energia contratada'], geradaMediaKwh: ['gerada média', 'gerada', 'energia gerada', 'geração média', 'geração'],
  injetadaMediaKwh: ['injetada média', 'injetada', 'energia injetada', 'injeção média', 'injeção'], periodoMedia: ['período da média', 'período', 'período média'],
  potenciaKw: ['potência kW', 'potência'], modalidade: ['modalidade'], titularCnpjRaiz: ['CNPJ raiz', 'CNPJ', 'CNPJ da usina'], cliente: ['cliente', 'empresa'],
  faturaMeses: ['fatura meses'], faturaPeriodo: ['fatura período'], tarifaRsKwh: TARIFA,
};
const COLUNAS_UC = {
  instalacao: ['instalação', 'nº da instalação', 'número da instalação', 'nr instalação', 'UC', 'número da UC', 'código da UC', 'unidade consumidora'],
  apelido: ['apelido', 'apelido da unidade', 'nome da unidade', 'nome'], usinaId: ['usina', 'nome da usina', 'id da usina', 'usina id', 'usina GD', 'unidade geradora'],
  pctAtual: ['rateio atual', 'rateio', 'percentual', 'percentual do rateio', 'pct', 'pct rateio'], saldoKwh: ['saldo', 'saldo de créditos'],
  compensavelKwhMes: ['consumo compensável', 'compensável'], distribuidora: ['distribuidora', 'concessionária'],
  ativa: ['ativa', 'status', 'situação', 'status da UC', 'situação da UC', 'status da unidade', 'situação da unidade'], temFatura: ['tem fatura', 'fatura'], subgrupo: ['subgrupo'], tarifaRsKwh: TARIFA,
  fixaZero: ['fixa zero', 'travada'], titularCnpjRaiz: ['CNPJ raiz', 'CNPJ', 'CNPJ da UC'],
};
/** Base de faturas: uma linha por fatura. É de onde saem as UCs novas. */
const COLUNAS_FATURA = {
  consumoKwh: ['kWh total', 'kWh', 'consumo total', 'consumo', 'consumo faturado', 'consumo medido', 'consumo do mês', 'energia consumida', 'média', 'consumo médio', 'média de consumo'],
  instalacao: COLUNAS_UC.instalacao, apelido: ['endereço ID', ...COLUNAS_UC.apelido], usinaId: COLUNAS_UC.usinaId, distribuidora: COLUNAS_UC.distribuidora,
  mes: ['mês de referência', 'mês referência', 'referência', 'mês', 'competência'], ativa: COLUNAS_UC.ativa, mercado: ['mercado'],
  ligacao: ['classe tarifária', 'tipo de ligação', 'ligação', 'fases'], tensao: ['tipo de tensão', 'tipo tensão', 'tensão', 'subgrupo', 'grupo'],
  minimoKwh: ['consumo mínimo', 'cons. mín.', 'custo de disponibilidade'], compensavelKwhMes: COLUNAS_UC.compensavelKwhMes, saldoKwh: COLUNAS_UC.saldoKwh,
  tarifaRsKwh: TARIFA, titularCnpjRaiz: COLUNAS_UC.titularCnpjRaiz,
};
/** Colunas que dizem de quem é a UC ou a usina. Só servem para conferir se é empresa: da célula fica, no máximo, a raiz do CNPJ. */
const DO_TITULAR = /\b(cpf|cnpj)\b|^(nome d[eo] |nome |documento d[eo] )?(titular|consumidor|cliente)$|^razao social$/;
const DE_OUTRO = /\b(responsavel|contato|locador|locadora|locatari[oa]|proprietari[oa]|representante|gestor|usuario|cadastro|socio|procurador|sindic[oa]|fiador|inquilin[oa]|morador|distribuidora|concessionaria|fornecedor|usina|geradora?|consorcio)\b/;
/** Os tipos de tabela. `essenciais`: sem elas o rateio sai errado sem ninguém notar (saldo que falta viraria "UC sem
 *  saldo"); lista = basta uma. `mes`: começo do título das colunas mês a mês. */
const TIPOS = {
  Usinas: { colunas: COLUNAS_USINA, essenciais: [['nome', 'id'], ['contratadaKwhMes'], ['geradaMediaKwh']], mes: 'injetada prevista' },
  UCs: { colunas: COLUNAS_UC, essenciais: [['instalacao'], ['usinaId'], ['pctAtual'], ['saldoKwh'], ['compensavelKwhMes']], mes: 'consumo' },
  Faturas: { colunas: COLUNAS_FATURA, essenciais: [['instalacao'], ['consumoKwh', 'compensavelKwhMes']], mes: 'consumo' },
};
const ESSENCIAIS = new Set(Object.values(TIPOS).flatMap((t) => t.essenciais.flat()));

/** Planilha recusada: faltam colunas essenciais. `faltas[].opcoes` = colunas livres que podem ser cada uma: a pessoa escolhe e
 *  lerPlanilha recebe a escolha. `semUso` = as que o app não reconheceu. `falta` = a metade incompleta, quando a outra está
 *  inteira, nos arquivos de índice `completos`. */
export class ErroPlanilha extends Error {
  /**
   * @param {{ aba: string, tipo: string, campo: string, coluna: string, aceitos: string[], opcoes: { titulo: string, rotulo: string, exemplo: string }[] }[]} faltas
   * @param {{ aba: string, coluna: string }[]} semUso
   * @param {string} [falta] @param {number[]} [completos]
   */
  constructor(faltas, semUso, falta, completos = []) {
    super(`faltam colunas: ${faltas.map((f) => `${f.coluna} (aba ${f.aba})`).join(', ')}`);
    this.name = 'ErroPlanilha';
    this.faltas = faltas;
    this.semUso = semUso;
    this.falta = falta;
    this.completos = completos;
  }
}
/** Só vieram as UCs (o export da base não traz contrato nem geração): `usinas` = as que elas citam, para pedir os dados;
 *  `semNome` = quantas ficaram sem o nome, por parecer de pessoa. `falta` = a metade que não veio (a outra é "UCs"). */
export class ErroSemUsinas extends Error {
  /** @param {{ nome: string, distribuidora: string, ucs: number }[]} citadas */
  constructor(citadas) {
    super('faltam os dados das usinas: energia contratada e gerada média');
    this.name = 'ErroSemUsinas';
    this.falta = 'Usinas';
    this.usinas = citadas.filter((u) => identificador(u.nome));
    this.semNome = citadas.filter((u) => !u.nome).length;
  }
}

const ehTotal = (v) => /^(sub ?)?tota(l|is)( gera(l|is))?$/.test(semAcento(v));

const letra = (i) => (i > 25 ? letra(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
/** Destino de cada coluna: campo do cálculo (`pos`), mês a mês, titular ou nenhum. Duas colunas para o mesmo campo: vale
 *  o título que vem antes na lista de aceitos ("Apelido", e não "Nome"). Título com dado pessoal (arquivo sem linha de
 *  títulos) aparece como "coluna C". `alvo(título)` = { campo, ordem } ou nada. */
function separarColunas(titulos, alvo, mes) {
  const pos = {}, ordem = {}, meses = [], titulares = [], pessoais = [], semUso = [], livres = [];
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
    else if (!doTitular) {
      semUso.push(coluna);
      if (mostravel(t)) livres.push(i);
    }
  });
  return { pos, meses: meses.sort((x, y) => x.t - y.t), titulares, pessoais, semUso, livres };
}
/** Colunas livres da aba que podem ser o campo que falta: com número onde é número, com dígito onde é instalação, e sem kWh no
 *  título onde não é energia. `titulo` identifica a coluna na escolha. O exemplo é só de número: texto pode ser nome de pessoa. */
function opcoesDe(campo, { livres, titulo, linhas }) {
  const ehNumero = (v) => texto(v) !== '' && lerNumero(v) !== null, energia = ENERGIA.has(campo), vistos = new Set();
  const serve = energia || campo === 'pctAtual' ? ehNumero : (v) => (campo === 'instalacao' ? /\d/ : /./).test(texto(v));
  return livres.flatMap((i) => {
    const chave = semAcento(titulo(i)), valores = linhas.map((l) => l.cel[i]);
    if (vistos.has(chave) || (unidade(titulo(i)) && !energia) || !valores.some(serve)) return [];
    vistos.add(chave);
    const exemplo = valores.find((v) => ehNumero(v) && mostravel(v));
    return [{ titulo: chave, rotulo: titulo(i), exemplo: typeof exemplo === 'number' ? exemplo.toLocaleString('pt-BR') : texto(exemplo) }];
  });
}
/** Aba aberta como tabela de usinas ou de UCs: acha a linha dos títulos (a que reconhece mais colunas entre as 30 primeiras:
 *  relatório costuma ter cabeçalho em cima) e o destino de cada coluna, com as colunas mês a mês "<prefixo> MM/AAAA".
 *  `escolhas` = { campo: título } que a pessoa escolheu: valem mais que os títulos aceitos. */
function abrirAba(tipo, matriz, escolhas = {}) {
  const { colunas, essenciais, mes } = TIPOS[tipo];
  const campoDe = new Map(Object.entries(colunas).flatMap(([campo, nomes]) => nomes.map((n, ordem) => [chaveTitulo(n), { campo, ordem }])));
  const escolhida = new Map(Object.entries(escolhas).map(([campo, titulo]) => [titulo, { campo, ordem: -1 }]));
  const alvo = (t) => {
    if (escolhida.has(semAcento(t))) return escolhida.get(semAcento(t));
    const a = campoDe.get(chaveTitulo(t)), u = unidade(t);
    return !u || ENERGIA.has(a?.campo) || (u === 'k' && a?.campo === 'tarifaRsKwh') ? a : undefined;
  };
  let l0 = 0, melhor = 0;
  matriz.slice(0, 30).forEach((l, i) => {
    const n = l.filter(alvo).length;
    if (n > melhor) { melhor = n; l0 = i; }
  });
  const tabela = { tipo, ...separarColunas((matriz[l0] || []).map((t, i) => [i, t]), alvo, new RegExp(`^${mes} (\\d{1,2}) (\\d{4})$`)), titulo: (i) => texto(matriz[l0][i]), minimo: 2 };
  const { pos } = tabela;
  tabela.emMwh = Object.keys(pos).filter((campo) => unidade(tabela.titulo(pos[campo])) === 'm');
  tabela.escolhidas = Object.keys(pos).filter((campo) => escolhida.get(semAcento(tabela.titulo(pos[campo])))?.campo === campo);
  tabela.linhas = matriz.slice(l0 + 1).map((cel, i) => ({ aba: tabela, n: l0 + i + 2, cel, v: (campo) => (campo in pos ? cel[pos[campo]] ?? '' : '') }));
  tabela.faltas = essenciais.filter((g) => !g.some((c) => c in pos)).map(([c]) => ({ tipo, campo: c, coluna: colunas[c][0], aceitos: colunas[c] }));
  const achadas = essenciais.length - tabela.faltas.length;
  // o que identifica a linha e mais uma essencial: é tabela desse tipo, mesmo faltando coluna
  tabela.parecida = !tabela.faltas.some((f) => f.campo === essenciais[0][0]) && achadas > 1;
  // sem o que identifica, só se tiver a maioria das essenciais
  tabela.completavel = tabela.parecida || achadas > essenciais.length / 2;
  return tabela;
}
/** Lista do JSON com a mesma cara da aba aberta: cada chave é uma coluna e cada item é uma linha. */
function abrirLista(tipo, itens, outras) {
  const chaves = [...new Set(itens.flatMap((x) => Object.keys(x ?? {})))].filter((k) => !outras.includes(k));
  const colunas = separarColunas(chaves.map((k) => [k, k]), (k) => (Object.hasOwn(TIPOS[tipo].colunas, k) ? { campo: k, ordem: 0 } : null), /^$/);
  const tabela = { tipo, rotulo: tipo, ...colunas, emMwh: [], escolhidas: [], titulo: (k) => k, minimo: 1 };
  tabela.linhas = itens.map((x, i) => ({ aba: tabela, n: i + 1, cel: x ?? {}, v: (campo) => x?.[campo] ?? '' }));
  return tabela;
}
/**
 * Abas dos arquivos → tabelas de usinas e de UCs, pelas colunas: o nome da aba não importa. Só quando uma aba completa se
 * chama "Usinas" ou "UCs" é que as parecidas do mesmo arquivo ficam de fora. Lança o que falta quando não há UCs, ou quando
 * a tabela que há está incompleta. Volta também o que não entrou: `fora` (faz falta) e `semUso` (não faz).
 */
function separarAbas(arquivos, escolhas) {
  const tabelaDe = (chamada, matriz) => {
    const abrir = (tipo) => abrirAba(tipo, matriz, escolhas[tipo]), ucs = abrir('UCs'), tem = (campo) => campo in ucs.pos;
    if (chamada === 'UCs' || (!chamada && tem('instalacao') && tem('pctAtual'))) return ucs;
    if (chamada || !tem('instalacao')) {
      const usinas = abrir('Usinas');
      return !chamada && ucs.completavel && !usinas.completavel ? ucs : usinas;
    }
    // UCs sem o rateio: é a base de faturas, com certeza se também não tem saldo nem compensável
    const faturas = abrir('Faturas'), deFatura = ['consumoKwh', 'mes', 'mercado', 'ligacao'].some((c) => c in faturas.pos);
    return deFatura && !tem('saldoKwh') && !tem('compensavelKwhMes') ? faturas : Object.assign(ucs, { comoFaturas: faturas });
  };
  const abertas = arquivos.flatMap((arquivo) => arquivo.abas.filter(({ matriz }) => matriz.some((l) => l.some((c) => texto(c)))).map(({ nome, matriz }, i, cheias) => {
    const chamada = { usinas: 'Usinas', ucs: 'UCs' }[semAcento(nome)], tabela = tabelaDe(chamada, matriz);
    const aba = nome && !mostravel(nome) ? `aba ${i + 1}` : nome, partes = arquivos.length > 1 ? [nomeSeguro(arquivo.nome), cheias.length > 1 && aba] : [aba || nomeSeguro(arquivo.nome)];
    return Object.assign(tabela, { arquivo, chamada: Boolean(chamada), onde: partes.filter(Boolean).join(', ') });
  }));
  // na dúvida, só é base de faturas se houver outra tabela com o rateio
  const temRateio = abertas.some((t) => t.tipo === 'UCs' && !t.faltas.length);
  const tabelas = abertas.map((t) => (temRateio && t.comoFaturas && !t.comoFaturas.faltas.length ? Object.assign(t.comoFaturas, { arquivo: t.arquivo, chamada: false, onde: t.onde }) : t));
  const certa = (t) => t.chamada && !t.faltas.length;
  const trocada = (t) => !certa(t) && tabelas.some((x) => certa(x) && x.tipo === t.tipo && x.arquivo === t.arquivo);
  const usadas = tabelas.filter((t) => !t.faltas.length && !trocada(t)), sobras = tabelas.filter((t) => !usadas.includes(t));
  const doTipo = (tipo) => usadas.filter((t) => t.tipo === tipo);
  // "UCs" basta quando é a única e se chama assim; senão, o rótulo diz de que aba ou arquivo é
  for (const t of tabelas) t.rotulo = t.onde && (!t.chamada || doTipo(t.tipo).length > 1) ? `${t.tipo} (${t.onde})` : t.tipo;

  // sem nenhuma completa: o que falta na de nome certo ou na mais parecida
  const quase = Object.keys(TIPOS).filter((tipo) => !doTipo(tipo).length).flatMap((tipo) => sobras.filter((t) => t.tipo === tipo && (t.chamada || t.completavel || tipo === 'Faturas'))
    .sort((x, y) => y.chamada - x.chamada || x.faltas.length - y.faltas.length).slice(0, 1));
  if (quase.length) {
    const inteiros = arquivos.flatMap((a, i) => (usadas.some((t) => t.arquivo === a) ? [i] : []));
    throw new ErroPlanilha(quase.flatMap((t) => t.faltas.map((f) => ({ aba: t.rotulo, ...f, opcoes: opcoesDe(f.campo, t) }))), quase.flatMap((t) => t.semUso.map((coluna) => ({ aba: t.rotulo, coluna }))), inteiros.length ? quase[0].tipo : undefined, inteiros);
  }
  if (!doTipo('UCs').length) {
    const precisa = 'a tabela precisa de instalação, usina, rateio, saldo e consumo compensável';
    if (doTipo('Faturas').length && !doTipo('Usinas').length) throw Object.assign(new Error('a base de faturas só traz as UCs novas: importe junto o export das UCs e os dados das usinas'), { falta: 'UCs e usinas' });
    throw doTipo('Usinas').length ? Object.assign(new Error(`faltam as UCs: ${precisa}`), { falta: 'UCs' }) : new Error(`não há UCs nem usinas no arquivo: ${precisa}`);
  }

  const parecidas = sobras.filter((t) => t.parecida && !trocada(t)), perdidos = arquivos.filter((a) => ![...usadas, ...parecidas].some((t) => t.arquivo === a));
  return {
    usinas: doTipo('Usinas'), ucs: doTipo('UCs'), faturas: doTipo('Faturas'),
    fora: [...parecidas.map((t) => `${t.onde}: falta ${t.faltas.map((f) => f.coluna).join(', ')}`), ...perdidos.map((a) => `${nomeSeguro(a.nome)}: sem UCs nem usinas`)],
    semUso: sobras.filter((t) => !parecidas.includes(t) && !perdidos.includes(t.arquivo)).map((t) => t.onde),
  };
}

/** O que o arquivo trouxe com ressalva, no formato das validações do motor: entra na mesma lista (tela, Excel e PDF).
 *  L = auditoria LGPD; P = leitura da planilha. */
const PESSOA = 'LGPD (Lei 13.709/2018), art. 5º, I: dado pessoal é o de pessoa natural';
const NECESSARIO = 'LGPD (Lei 13.709/2018), art. 6º, III: só o necessário ao cálculo';
export const RESSALVAS = {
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
  P08: ['info', 'Distribuidora que a planilha não traz'],
  P09: ['alerta', 'Aba ou arquivo que ficou de fora'],
  P10: ['info', 'Aba que o cálculo não usa'],
  P11: ['erro', 'Usina das UCs sem os dados dela: UCs fora do cálculo'],
  P12: ['alerta', 'Planilha sem tarifa: valor em R$ é estimado'],
  P13: ['info', 'Instalação escrita de jeitos diferentes: é uma UC só'],
  P14: ['alerta', 'UC nova repetida, ou que já está em uma usina: contada uma vez'],
  P15: ['alerta', 'UC nova sem distribuidora: ficou de fora, não dá para saber a concessão'],
  P16: ['alerta', 'Linhas não somam o total da planilha: confira se o arquivo está inteiro'],
  P17: ['info', 'Coluna em MWh: convertida para kWh'],
  P18: ['erro', 'Valores em escalas muito diferentes: confira se alguma coluna está em MWh'],
  P19: ['info', 'Coluna escolhida na importação'],
  P20: ['info', 'UCs novas tiradas da base de faturas'],
  P21: ['alerta', 'UC de usina desativada na base de faturas: sai do rateio'],
  P22: ['alerta', 'UC de usina no mercado livre, que não pode receber crédito de GD: confira'],
  P23: ['alerta', 'UC de usina sem fatura recente na base: confira se continua no rateio'],
  P24: ['info', 'Consumo mês a mês tirado da base de faturas'],
};
/** Falam das usinas e UCs que ficaram: na volta de um JSON são refeitas. */
const REFEITAS = ['L04', 'P12', 'P18'];
const SEM_RESSALVA = { L: ['L00', 'Nenhum dado pessoal nos campos usados', PESSOA], P: ['P00', 'Planilha importada lida por inteiro', ''] };
const inteiro = (v) => Math.round(v).toLocaleString('pt-BR');
const reais = (v) => `R$ ${v.toFixed(2).replace('.', ',')}`;
const lista = (v, max) => v.slice(0, max).join(', ') + (v.length > max ? ` e mais ${v.length - max}` : '');
/** Junta o que foi apontado por código e lugar. `anteriores` = ressalvas de um JSON que o app exportou: continuam valendo. */
function novaConferencia([linha, linhas], anteriores = []) {
  const notas = new Map(), antes = new Map();
  for (const { codigo, detalhe } of anteriores) {
    if (!Object.hasOwn(RESSALVAS, codigo) || REFEITAS.includes(codigo)) continue;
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
/** Modalidade nos nomes que o motor compara; a que o app não conhece fica como está, e o motor diz que não deu para conferir. */
const MODALIDADES = [[/remoto/, 'autoconsumo_remoto'], [/compartilhada|consorcio|cooperativa/, 'compartilhada'], [/emuc|multiplas/, 'emuc']];
const modalidadeDe = (t) => MODALIDADES.find(([re]) => re.test(semAcento(t)))?.[1] ?? t;
const identificador = (v) => (/^(=|#(n\/[ad]|[\p{L}\d/_]+[!?]|erro|getting_data)$)/iu.test(texto(v)) ? '' : texto(v));
/** Nome de usina sem o número que a base põe na frente ("#12 - ALFA … UFV CEDRO"). */
const semNumero = (nome) => nome.replace(/^#\s*\d+\s*[-–—]\s*/, '');
/** A usina que a linha de UC cita. Só traço ou ponto é campo vazio: a UC é nova. */
const citada = (l) => { const t = texto(l.v('usinaId')); return /[\p{L}\d]/u.test(t) ? t : ''; };
/** Por que uma UC da base de faturas não pode entrar como nova, na ordem em que a contagem aparece. */
const NAO_ENTRA = {
  emUsina: 'já em usina', naLista: 'já na lista de UCs novas', concessao: 'de outra concessão', semDistribuidora: 'sem distribuidora', titular: 'de outro titular', livre: 'do mercado livre',
  desativada: ['desativada', 'desativadas'], parada: 'sem fatura nos 3 últimos meses', semConsumo: 'sem consumo acima do mínimo', pessoa: 'de pessoa física',
};
const noMercadoLivre = (l) => /\blivre\b/.test(semAcento(`${texto(l.v('mercado'))} ${texto(l.v('tensao'))}`));
/** O que a própria fatura diz: já recebe crédito, compra no mercado livre (não pode ter GD) ou está desligada. */
function foraPelaFatura(l) {
  const [tensao, situacao] = ['tensao', 'ativa'].map((campo) => semAcento(l.v(campo)));
  if (citada(l) || /\bgeracao distribuida\b/.test(tensao)) return 'emUsina';
  return noMercadoLivre(l) ? 'livre' : NAO.test(situacao) ? 'desativada' : '';
}
/** Só o que fala da UC: "baixada", "cancelada" e "suspensa" podem ser da fatura, e zerar uma UC ativa é pior que não avisar. */
const UC_DESLIGADA = /^(inativ|desativad|desligad|encerrad)[ao]\b/;
/** O que a base de faturas diz das UCs que já estão nas usinas. Desativada está escrito na base: sai do rateio. Mercado livre e
 *  falta de fatura viram aviso, porque a base pode ter erro ou ter sido filtrada: a pessoa decide. */
function conferirPelasFaturas(ucs, usinas, faturaDe, conf) {
  const usinaDe = new Map(usinas.map((u) => [u.id, u])), deUsina = ucs.filter((u) => usinaDe.has(u.usinaId)), avisos = new Map();
  const concessao = (u) => usinaDe.get(u.usinaId).distribuidora, comFatura = (u) => faturaDe.get(chaveUc(u.instalacao))?.parada === false;
  // só dá para dizer que falta fatura onde a base traz a maioria das UCs da concessão
  const contas = new Map();
  for (const u of deUsina) { const c = contas.get(concessao(u)) ?? [0, 0]; contas.set(concessao(u), [c[0] + +comFatura(u), c[1] + 1]); }
  const inteira = (u) => { const [com, todas] = contas.get(concessao(u)); return com > todas / 2; };
  for (const u of deUsina) {
    const l = faturaDe.get(chaveUc(u.instalacao))?.linha, motivo = l && (UC_DESLIGADA.test(semAcento(l.v('ativa'))) ? 'desativada' : noMercadoLivre(l) ? 'livre' : '');
    const codigo = { desativada: 'P21', livre: 'P22' }[motivo] ?? (!comFatura(u) && inteira(u) ? 'P23' : '');
    if (!codigo) continue;
    if (codigo === 'P21') u.ativa = false;
    const k = `${codigo} ${u.usinaId}`;
    if (!avisos.has(k)) avisos.set(k, { codigo, nome: usinaDe.get(u.usinaId).nome, instalacoes: [] });
    avisos.get(k).instalacoes.push(u.instalacao);
  }
  for (const { codigo, nome, instalacoes } of avisos.values()) instalacoes.forEach((i) => conf.anotar(codigo, `${plural(instalacoes.length, 'UC')} de ${nome}:`, null, i));
}
/** Chave da usina citada que não está na tabela das usinas. O "?" não existe em id do app: as duas não se confundem. */
const chaveCitada = (ref) => `?${semAcento(semNumero(ref))}`;
/** Usinas que as linhas de UC citam, com quantas UCs (chave → usina). Nome que parece de pessoa volta vazio. */
function citadas(linhas) {
  const r = new Map();
  for (const l of linhas) {
    const ref = citada(l), nome = semNumero(ref), chave = chaveCitada(ref);
    if (!nome) continue;
    if (!r.has(chave)) r.set(chave, { nome: dadosPessoais(nome, { nome: true }).length ? '' : nome, distribuidora: distribuidoraDoNome(nome), ucs: 0 });
    r.get(chave).ucs++;
  }
  return r;
}
/** Como aparece a usina que as UCs citam com nome que parece de pessoa. */
const SEM_NOME = 'usina com nome de pessoa';
/** Id da planilha que serve de id no app: código curto. Ele aparece no endereço da página, que fica no histórico do navegador; nome, não. */
const CODIGO = /^(?=.*\d)[\w./-]{1,20}$/;
/** No lugar do id de uma usina de pessoa física: as UCs que apontam para ela também saem. */
const FISICA = 'pessoa física';
/** Instalação da linha. Vazia na de total, mesmo com a contagem de UCs no lugar dela. */
const instalacaoDaLinha = (l) => { const v = identificador(l.v('instalacao')); return /\d/.test(v) && !ehTotal(l.v('usinaId')) ? v : ''; };
/** O export termina com o total: linhas que não somam isso são arquivo cortado (uma página só, linha apagada). Volta as
 *  colunas que não batem. Subtotal não conta; com vários totais, vale o "geral". */
function totalQueNaoBate(aba) {
  const diz = (l, palavra) => Object.values(l.cel).some((v) => ehTotal(v) && palavra.test(semAcento(v)));
  const linhas = [], totais = [];
  for (const l of aba.linhas) {
    if (instalacaoDaLinha(l) || !diz(l, /tota/)) linhas.push(l);
    else if (!diz(l, /^sub/)) totais.push(l);
  }
  const total = totais.length > 1 ? totais.find((l) => diz(l, /gera/)) : totais[0];
  const folga = 1 + 2 * Math.sqrt(linhas.length); // células arredondadas
  return ['saldoKwh', 'compensavelKwhMes'].flatMap((campo) => {
    const escrito = total && lerNumero(total.v(campo));
    if (!escrito) return [];
    const valores = linhas.map((l) => lerNumero(l.v(campo)) ?? 0), soma = (f) => Math.abs(valores.reduce((s, v) => s + f(v), 0));
    const bate = [Number, Math.abs].some((sinal) => Math.abs(soma(sinal) - Math.abs(escrito)) <= folga); // a base tira o sinal do saldo
    return bate ? [] : [{ linha: total, campo, soma: soma(Math.abs), total: escrito }];
  });
}

/** Coluna em MWh sem dizer no título: as somas ficam mil vezes uma da outra. Em kWh, 50 vezes já não acontece, a não ser em
 *  usina quase sem UC: por isso, UCs baixas demais só contam se nenhuma chega a 100. */
function escalasTrocadas(usinas, ucs) {
  const soma = (v, f) => v.reduce((s, x) => s + f(x), 0), energia = (u) => u.contratadaKwhMes || u.geradaMediaKwh, consumo = (u) => u.compensavelKwhMes;
  const completas = usinas.filter((u) => u.contratadaKwhMes > 0 && u.geradaMediaKwh > 0), contratada = soma(completas, (u) => u.contratadaKwhMes), gerada = soma(completas, (u) => u.geradaMediaKwh);
  const comEnergia = new Set(usinas.filter(energia).map((u) => u.id)), oferta = soma(usinas, energia), delas = soma(ucs.filter((u) => comEnergia.has(u.usinaId)), consumo), todas = soma(ucs, consumo);
  return [
    (contratada > 50 * gerada || gerada > 50 * contratada) && `contratada soma ${inteiro(contratada)} e gerada média, ${inteiro(gerada)} por mês`,
    delas > 50 * oferta && `usinas somam ${inteiro(oferta)} e as UCs delas, ${inteiro(delas)} por mês`,
    todas > 0 && oferta > 50 * todas && ucs.every((u) => consumo(u) < 100) && `usinas somam ${inteiro(oferta)} e as UCs, ${inteiro(todas)} por mês`,
  ].filter(Boolean);
}

/**
 * Tabelas de usinas e de UCs → entrada do motor, conferida e sem dado pessoal. O que entrou com ressalva volta em
 * `conferencia`, com a coluna e a linha; `auditoria` é a parte LGPD em números.
 * `doArquivo` = o que muda entre planilha e JSON: séries mês a mês, faturas da usina e rateio em fração.
 */
function montar(tabUsinas, tabUcs, conf, doArquivo, tabFaturas = []) {
  const lugar = ({ aba }, campo) => `${aba.rotulo}, ${aba.titulo(aba.pos[campo])}:`;
  const numero = (l, campo) => {
    const v = l.v(campo), x = campo === 'pctAtual' ? lerPercentual(v) : lerNumero(v);
    if (x === null) conf.anotar(ESSENCIAIS.has(campo) && l.aba.tipo !== 'Faturas' ? 'P01' : 'P04', lugar(l, campo), l.n, texto(v));
    return l.aba.emMwh.includes(campo) ? +((x ?? 0) * 1000).toFixed(3) : x ?? 0;
  };
  const simNao = (l, campo, padrao) => {
    const v = semAcento(l.v(campo));
    if (v === '' || SIM.test(v) || NAO.test(v)) return v === '' ? padrao : SIM.test(v);
    conf.anotar('P05', lugar(l, campo), l.n, texto(l.v(campo)));
    return true;
  };
  /** Linhas de usina ou UC. Em branco e total saem caladas; sem identificação, ou só com ela (nota de rodapé), são apontadas. */
  const identificadas = (tabelas, id) => tabelas.flatMap((aba) => (aba.linhas = aba.linhas.filter((l) => {
    const cheias = Object.values(l.cel).filter((x) => texto(x) !== ''), v = id(l);
    if (v && !ehTotal(v) && cheias.length >= aba.minimo) return true;
    if (cheias.length && !cheias.some(ehTotal)) conf.anotar('P03', `${aba.rotulo}:`, l.n);
    return false;
  })));
  for (const x of tabUcs.flatMap(totalQueNaoBate)) conf.anotar('P16', lugar(x.linha, x.campo), 0, `soma ${inteiro(x.soma)}, total ${inteiro(x.total)}`);
  const linhasUsina = identificadas(tabUsinas, (l) => identificador(l.v('id')) || identificador(l.v('nome')));
  const linhasUc = identificadas(tabUcs, instalacaoDaLinha), linhasFatura = identificadas(tabFaturas, instalacaoDaLinha);
  if (!linhasUc.length) throw new Error(`nenhuma UC preenchida em ${tabUcs[0].rotulo}`);
  if (!tabUsinas.length) throw new ErroSemUsinas([...citadas(linhasUc).values()]);

  // ---- auditor LGPD: titular pessoa física sai do cálculo e dado pessoal em texto é apagado
  let ocultos = 0, fisicas = 0;
  /** De quem é a linha: a raiz do CNPJ ou, sem CNPJ, por que parece ser de pessoa física. */
  const titular = (l) => {
    const celulas = l.aba.titulares.map((i) => l.cel[i]), docs = celulas.map(documento).filter(Boolean);
    const cnpj = docs.find((d) => d.tipo === 'cnpj');
    return { raiz: cnpj?.raiz ?? '', fisica: cnpj ? '' : docs.length ? 'CPF' : celulas.some(titularPessoa) ? 'nome no titular' : '' };
  };
  const deFora = (l, porque) => { conf.anotar('L01', `${l.aba.rotulo}:`, l.n, porque); fisicas++; };
  const apontar = (l, campo, achados) => { if (achados.length) ocultos++; achados.forEach((tipo) => conf.anotar('L03', lugar(l, campo), l.n, tipo)); return achados.length > 0; };
  /** Colunas em que muita célula parece nome de pessoa: saem inteiras, porque os nomes que o auditor não conhece passariam. */
  const inteiras = new Map();
  const abas = [...tabUsinas, ...tabUcs, ...tabFaturas];
  for (const aba of abas) for (const campo of aba.tipo === 'Usinas' ? ['nome', 'cliente'] : ['apelido']) {
    const cheias = aba.linhas.map((l) => texto(l.v(campo))).filter(Boolean), nomes = cheias.filter((t) => dadosPessoais(t, { nome: true }).includes('nome')).length;
    if (nomes < 3 || nomes < cheias.length * 0.2) continue;
    inteiras.set(aba, [...(inteiras.get(aba) ?? []), campo]);
    ocultos += cheias.length;
    conf.anotar('L03', `${lugar({ aba }, campo)} coluna inteira (${nomes} de ${cheias.length} parecem nome de pessoa)`);
  }
  /** Texto que o cálculo ou a tela usam, sem dado pessoal: o que o auditor acha vira vazio. */
  const limpo = (l, campo) => {
    const t = texto(l.v(campo));
    return inteiras.get(l.aba)?.includes(campo) || apontar(l, campo, dadosPessoais(t, { nome: true })) ? '' : t;
  };
  /** Da instalação com nome ou contato junto fica só o número. Só número é instalação, mesmo com cara de CPF ou telefone. */
  const instalacao = (l) => {
    const t = texto(l.v('instalacao'));
    if (/^[\d\s()./-]+$/.test(t)) return t;
    return apontar(l, 'instalacao', dadosPessoais(t, { nome: true }).filter((x) => x !== 'CPF')) ? t.match(/\d[\d./-]*/)[0] : t;
  };

  const usinas = [], porId = new Map(), porNome = new Map(), concessao = new Map(), tarifas = new Map(); // id e nome no arquivo → id no app → distribuidora e tarifa
  const usados = new Set(linhasUsina.map((l) => identificador(l.v('id'))));
  const idNeutro = () => { let k = usinas.length + 1; while (usados.has(`usina-${k}`)) k++; usados.add(`usina-${k}`); return `usina-${k}`; };
  for (const l of linhasUsina) {
    const codigo = identificador(l.v('id')), nome = semNumero(identificador(l.v('nome'))), chave = semAcento(nome || codigo);
    const anterior = codigo ? porId.get(codigo) : porNome.get(chave), dono = titular(l);
    if (dono.fisica || anterior === FISICA) {
      deFora(l, dono.fisica || 'mesma usina');
      if (codigo) porId.set(codigo, FISICA);
      porNome.set(chave, FISICA);
      continue;
    }
    if (anterior) { conf.anotar('P02', `${usinas.find((u) => u.id === anterior).nome}:`, l.n); continue; }
    const codigoLimpo = !nome || CODIGO.test(codigo) ? limpo(l, 'id') : '';
    const id = CODIGO.test(codigoLimpo) ? codigoLimpo : idNeutro();
    if (codigo) porId.set(codigo, id);
    porNome.set(chave, id);
    let distribuidora = distribuidoraCanonica(limpo(l, 'distribuidora'));
    if (!distribuidora && (distribuidora = distribuidoraDoNome(nome))) conf.anotar('P08', `${l.aba.rotulo}, tirada do nome:`, l.n, distribuidora);
    concessao.set(id, distribuidora);
    tarifas.set(id, numero(l, 'tarifaRsKwh'));
    const previsao = doArquivo.previsao(l), faturaUsina = doArquivo.fatura(l, numero);
    usinas.push({
      id, nome: (nome ? semNumero(limpo(l, 'nome')) : codigoLimpo) || `Usina ${usinas.length + 1}`, distribuidora, cliente: limpo(l, 'cliente'),
      contratadaKwhMes: numero(l, 'contratadaKwhMes'), geradaMediaKwh: numero(l, 'geradaMediaKwh'), injetadaMediaKwh: numero(l, 'injetadaMediaKwh'),
      periodoMedia: limpo(l, 'periodoMedia'), potenciaKw: numero(l, 'potenciaKw'), modalidade: modalidadeDe(limpo(l, 'modalidade')), titularCnpjRaiz: dono.raiz,
      ...(previsao ? { injetadaPrevistaKwh: previsao } : {}), ...(faturaUsina ? { faturaUsina } : {}),
    });
  }

  /** Distribuidora da UC. Em branco na planilha, é a da usina, porque a UC só recebe crédito na mesma concessão; na UC nova, é a
   *  das usinas, se for uma só. */
  const concessoes = [...new Set(concessao.values())].filter(Boolean);
  const distribuidoraDaUc = (l, usina) => {
    const escrita = distribuidoraCanonica(limpo(l, 'distribuidora'));
    if (escrita) return escrita;
    if (usina) { if (concessao.get(usina)) conf.anotar('P08', 'UCs: a da própria usina'); return concessao.get(usina) ?? ''; }
    if (concessoes.length !== 1) return '';
    conf.anotar('P08', 'UCs novas, a única das usinas:', l.n, concessoes[0]);
    return concessoes[0];
  };
  /** A mesma UC em mais de uma linha: uma grafia só, a primeira, para o motor não dar rateio a ela em duas usinas. */
  const grafias = new Map();
  const umaGrafia = (l) => {
    const escrita = instalacao(l), k = chaveUc(escrita) || escrita;
    if (!grafias.has(k)) grafias.set(k, escrita);
    if (grafias.get(k) !== escrita) conf.anotar('P13', lugar(l, 'instalacao'), l.n);
    return grafias.get(k);
  };
  // UC nova (sem usina) entra uma vez, e só se não estiver em nenhuma usina, com ou sem os dados dela
  const chave = (l) => chaveUc(texto(l.v('instalacao'))), nova = (l) => !citada(l);
  const emUsina = new Set(linhasUc.filter((l) => !nova(l)).map(chave)), vistas = new Set(emUsina);
  const semRepetir = linhasUc.filter((l) => {
    if (!nova(l)) return true;
    if (vistas.has(chave(l))) { conf.anotar('P14', `${l.aba.rotulo}:`, l.n); return false; }
    return vistas.add(chave(l));
  });
  // o titular é da UC, não da linha: se uma mostra que é pessoa física, as outras saem também, a não ser com CNPJ
  const todas = [...linhasUc, ...linhasFatura], donos = new Map(todas.map((l) => [l, titular(l)])), pessoas = new Set(todas.filter((l) => donos.get(l).fisica).map(chave));
  const semDados = []; // UCs de usina que não está na tabela das usinas
  const lidas = semRepetir.map((l) => {
    const ref = citada(l), usina = porId.get(ref) ?? porNome.get(semAcento(semNumero(ref))), dono = donos.get(l), pctAtual = numero(l, 'pctAtual');
    const fisica = dono.fisica || (!dono.raiz && pessoas.has(chave(l)) ? 'mesma UC' : usina === FISICA ? 'usina de pessoa física' : '');
    const fora = { fora: true, usinaId: usina ?? (ref ? chaveCitada(ref) : null), pctAtual };
    if (fisica) { deFora(l, fisica); return { ...fora, soPercentual: true }; }
    if (ref && !usina) { semDados.push(l); return { ...fora, instalacao: texto(l.v('instalacao')), saldoKwh: numero(l, 'saldoKwh'), compensavelKwhMes: numero(l, 'compensavelKwhMes') }; }
    const distribuidora = distribuidoraDaUc(l, usina), historico = doArquivo.historico(l);
    if (!usina && !distribuidora && concessoes.length) { conf.anotar('P15', `${l.aba.rotulo}:`, l.n); return fora; }
    return {
      instalacao: umaGrafia(l), apelido: limpo(l, 'apelido'), usinaId: usina ?? null,
      pctAtual, saldoKwh: numero(l, 'saldoKwh'), compensavelKwhMes: numero(l, 'compensavelKwhMes'), distribuidora,
      ativa: simNao(l, 'ativa', true), temFatura: simNao(l, 'temFatura', true), subgrupo: limpo(l, 'subgrupo'), tarifaRsKwh: numero(l, 'tarifaRsKwh') || tarifas.get(usina) || 0,
      fixaZero: simNao(l, 'fixaZero', false), titularCnpjRaiz: dono.raiz, ...(historico ? { historicoCompensavelKwh: historico } : {}),
    };
  });
  // rateio em fração (0 a 1) → percentual, usina por usina, ainda com as UCs que ficam de fora
  const soma = new Map();
  for (const l of lidas) soma.set(l.usinaId, (soma.get(l.usinaId) ?? 0) + l.pctAtual);
  if (doArquivo.fracao) for (const l of lidas) if (l.usinaId != null && soma.get(l.usinaId) <= 1.0001) l.pctAtual *= 100;
  const ucs = lidas.filter((l) => !l.fora), orfas = [...citadas(semDados)].map(([id, u]) => ({ ...u, id, nome: u.nome || SEM_NOME, semDados: true }));
  const foto = fotoVigente([...usinas, ...orfas], lidas);
  if (orfas.length) conf.anotar('P11', lista(orfas.map((u) => `${u.nome}: ${u.ucs} UC${u.ucs > 1 ? 's' : ''}`), 12));
  const soFisicas = (uma, [aba]) => new Error(`nenhuma ${uma} de empresa em ${aba.rotulo}: titular pessoa física fica fora do cálculo (LGPD)`);
  if (fisicas && !usinas.length) throw soFisicas('usina', tabUsinas);
  if (!usinas.some((u) => u.contratadaKwhMes > 0 || u.geradaMediaKwh > 0)) throw new Error(`nenhuma usina com energia contratada ou gerada média em ${tabUsinas[0].rotulo}`);
  if (orfas.length && !ucs.length) throw new Error(`nenhuma usina das UCs está na planilha das usinas, que precisa do mesmo nome: nas UCs é "${orfas[0].nome}" e nela é "${usinas[0].nome}"`);
  if (!ucs.length) throw fisicas ? soFisicas('UC', tabUcs) : new Error(`em ${tabUcs[0].rotulo}, as linhas estão sem usina e sem distribuidora: preencha uma das duas`);

  // base de faturas: entram as UCs que podem receber crédito das usinas e ainda não recebem; o motor escolhe entre elas
  const ficaram = new Map(), daBase = faturasPorUc(linhasFatura, chave, (doArquivo.mes0 ?? Infinity) + 1);
  /** Alguma usina da concessão pode atender, pela regra do motor: mesmo CNPJ, um dos dois sem CNPJ ou, na compartilhada, quem
   *  as usinas da mesma dona já atendem. */
  const donaDe = new Map(usinas.map((u) => [u.id, u.titularCnpjRaiz])), socios = new Map();
  for (const { usinaId, titularCnpjRaiz: raiz } of ucs) if (raiz) socios.set(donaDe.get(usinaId), (socios.get(donaDe.get(usinaId)) ?? new Set()).add(raiz));
  const compartilha = ({ modalidade, titularCnpjRaiz: dona }, raiz) => ['compartilhada', 'emuc'].includes(modalidade) && (socios.get(dona)?.has(raiz) ?? true);
  const atende = (distribuidora, raiz) => usinas.some((u) => u.distribuidora === distribuidora && (!raiz || !u.titularCnpjRaiz || u.titularCnpjRaiz === raiz || compartilha(u, raiz)));
  const novas = daBase.flatMap(({ linha: l, faturas, parada }) => {
    const k = chave(l), { raiz } = donos.get(l), escrita = distribuidoraCanonica(texto(l.v('distribuidora')));
    const cadastro = !raiz && pessoas.has(k) ? 'pessoa' : emUsina.has(k) ? 'emUsina' : vistas.has(k) ? 'naLista' : escrita && !concessoes.includes(escrita) ? 'concessao' : foraPelaFatura(l) || (parada ? 'parada' : '');
    const distribuidora = cadastro ? '' : escrita || distribuidoraDaUc(l);
    const impedida = cadastro || (!distribuidora ? 'semDistribuidora' : atende(distribuidora, raiz) ? '' : 'titular');
    const compensavelKwhMes = impedida ? 0 : compensavelMedio(faturas, numero), porque = impedida || (compensavelKwhMes > 0 ? '' : 'semConsumo');
    if (porque) { ficaram.set(porque, (ficaram.get(porque) ?? 0) + 1); return []; }
    return [{
      instalacao: umaGrafia(l), apelido: limpo(l, 'apelido'), usinaId: null, pctAtual: 0, saldoKwh: numero(l, 'saldoKwh'), compensavelKwhMes, distribuidora,
      ativa: true, temFatura: true, subgrupo: '', tarifaRsKwh: numero(l, 'tarifaRsKwh'), fixaZero: false, titularCnpjRaiz: raiz,
    }];
  });
  if (daBase.length) {
    const fora = Object.entries(NAO_ENTRA).filter(([k]) => ficaram.has(k)).sort(([a], [b]) => ficaram.get(b) - ficaram.get(a))
      .map(([k, nome]) => `${inteiro(ficaram.get(k))} ${Array.isArray(nome) ? nome[+(ficaram.get(k) > 1)] : nome}`);
    conf.anotar('P20', `${lista(tabFaturas.map((aba) => aba.rotulo), 3)}: ${novas.length ? inteiro(novas.length) : 'nenhuma'} de ${plural(daBase.length, 'UC')} ${novas.length > 1 ? 'podem' : 'pode'} entrar${fora.length ? `; fora, ${fora.join(', ')}` : ''}`);
    conferirPelasFaturas(ucs, usinas, new Map(daBase.map((uc) => [chave(uc.linha), uc])), conf);
    ucs.push(...novas);
    const porMes = new Map(daBase.map((uc) => [chave(uc.linha), uc.porMes])), serie = anexarMeses(ucs, (u) => porMes.get(chaveUc(u.instalacao)), doArquivo.mes0 + 1, numero);
    if (serie) conf.anotar('P24', `${inteiro(serie.ucs)} de ${plural(ucs.length, 'UC')}, de ${mesDoIndice(serie.inicio - 1)} a ${mesDoIndice(doArquivo.mes0)}`);
  }

  escalasTrocadas(usinas, ucs).forEach((x) => conf.anotar('P18', x));
  // sem nenhuma tarifa possível, melhor a padrão do motor do que uma em outra unidade (centavos, R$/MWh)
  if (!ucs.some((u) => u.tarifaRsKwh >= TARIFA_MIN && u.tarifaRsKwh <= TARIFA_MAX)) {
    const outra = ucs.some((u) => u.tarifaRsKwh > 0) ? `: a da planilha está fora de ${reais(TARIFA_MIN)} a ${reais(TARIFA_MAX)}/kWh` : '';
    conf.anotar('P12', `${reais(TARIFA_PADRAO)}/kWh em todas as UCs${outra}`);
    ucs.forEach((u) => (u.tarifaRsKwh = 0));
  }
  for (const aba of abas) {
    // grupo com alternativa (nome ou id) fica de fora: basta um dos dois preenchido
    for (const [campo, alternativa] of TIPOS[aba.tipo].essenciais) if (!alternativa && campo in aba.pos && aba.linhas.every((l) => texto(l.v(campo)) === '')) conf.anotar('P06', lugar({ aba }, campo));
    aba.pessoais.forEach((coluna) => conf.anotar('L02', `${aba.rotulo}:`, null, coluna));
    aba.semUso.forEach((coluna) => conf.anotar('P07', `${aba.rotulo}:`, null, coluna));
    aba.emMwh.forEach((campo) => conf.anotar('P17', `${aba.rotulo}:`, null, aba.titulo(aba.pos[campo])));
    aba.escolhidas.forEach((campo) => conf.anotar('P19', `${aba.rotulo}:`, null, `${aba.titulo(aba.pos[campo])} = ${TIPOS[aba.tipo].colunas[campo][0]}`));
  }
  const total = ucs.length, comCnpj = ucs.filter((u) => u.titularCnpjRaiz).length, contagem = `${plural(usinas.length, 'usina')} e ${plural(total, 'UC')}`;
  if (comCnpj < total) conf.anotar('L04', comCnpj ? `${total - comCnpj} de ${total} UCs sem CPF nem CNPJ` : 'a planilha não traz CPF nem CNPJ das UCs');
  return solta({
    usinas, ucs, foto,
    conferencia: conf.itens({ L: comCnpj === total ? `titular com CNPJ: ${plural(total, 'UC')}` : `conferidas: ${contagem}`, P: contagem }),
    auditoria: { colunas: abas.reduce((n, aba) => n + aba.pessoais.length, 0), ocultos, fisicas, titularConferido: comCnpj, ucs: total },
  });
}

/**
 * Arquivos abertos (cada aba como matriz de células, linha i = linha i + 1 do Excel) → usinas e UCs da entrada do motor.
 * Sem coluna essencial lança ErroPlanilha, e só com as UCs, ErroSemUsinas: melhor não importar do que calcular com zero.
 * @param {{ nome: string, abas: { nome: string, matriz: any[][] }[] }[]} arquivos
 * @param {string} competencia AAAA-MM
 * @param {{ Usinas?: Record<string, string>, UCs?: Record<string, string>, Faturas?: Record<string, string> }} [escolhas] coluna que a pessoa escolheu para cada
 *   campo que faltava: { UCs: { saldoKwh: título da opção } }
 * @returns {{ usinas: any[], ucs: any[], foto: any, conferencia: any[], auditoria: Record<string, number> }} `foto` = o
 *   rateio em vigor em números, com as linhas que ficam fora do cálculo
 */
export function lerPlanilha(arquivos, competencia, escolhas = {}) {
  const { usinas, ucs, faturas, fora, semUso } = separarAbas(solta(arquivos), escolhas), conf = novaConferencia(['linha', 'linhas']), mes0 = mesIdx(competencia);
  fora.forEach((x) => conf.anotar('P09', x));
  if (semUso.length) conf.anotar('P10', lista(semUso, 8));
  /** Coluna mês a mês: null = mês vazio (ou que não é número, apontado). */
  const doMes = (l, { i }) => {
    const v = l.cel[i], x = texto(v) === '' ? null : lerNumero(v);
    if (x === null && texto(v) !== '') conf.anotar('P04', `${l.aba.rotulo}, ${l.aba.titulo(i)}:`, l.n, texto(v));
    return x;
  };
  return montar(usinas, ucs, conf, {
    /** Do mês seguinte à competência em diante, até o primeiro mês vazio. */
    previsao(l) {
      const v = [];
      for (let k = 1; ; k++) {
        const c = l.aba.meses.find((x) => x.t === mes0 + k), x = c ? doMes(l, c) : null;
        if (x === null) return v;
        v.push(x);
      }
    },
    /** Do mês mais antigo ao mais recente, até a competência; vazio = mês sem fatura. */
    historico(l) {
      const v = l.aba.meses.filter((x) => x.t <= mes0).map((c) => doMes(l, c));
      return v.some((x) => x != null) ? v : null;
    },
    fatura: (l, numero) => (texto(l.v('faturaMeses')) === '' ? null : { meses: numero(l, 'faturaMeses'), periodo: numero(l, 'faturaPeriodo' in l.aba.pos ? 'faturaPeriodo' : 'faturaMeses') }),
    fracao: true, mes0,
  }, faturas);
}

/** Conteúdo de arquivo de texto (.csv, ou a tabela HTML que muito sistema exporta como .xls), na codificação em que veio;
 *  null = arquivo do Excel, que tem bytes zero já no começo. */
function textoPuro(bytes) {
  const b = new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b.subarray(0, 512).includes(0)) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
/** Arquivo → abas visíveis como matriz de células, linha i = linha i + 1 do Excel. Erro (#N/A) e fórmula sem valor guardado
 *  (planilha gerada por script e nunca aberta no Excel) chegam como texto: a biblioteca os daria como vazio. Em arquivo de
 *  texto, o número também chega como está escrito: a biblioteca leria "145.100" como 145,1.
 *  @returns {{ nome: string, matriz: any[][] }[]} */
export function abrirExcel(XLSX, bytes) {
  let wb;
  const conteudo = textoPuro(bytes);
  try { wb = conteudo === null ? XLSX.read(bytes, { sheetStubs: true }) : XLSX.read(conteudo, { type: 'string', raw: true, sheetStubs: true }); } catch (e) {
    throw new Error(/password|encrypt/i.test(e.message) ? 'o arquivo está protegido (senha ou rótulo de confidencialidade): abra no Excel e salve uma cópia sem proteção' : 'o arquivo não abre como Excel: salve de novo como .xlsx');
  }
  const matriz = (ws) => {
    for (const [ref, c] of Object.entries(ws)) {
      if (ref[0] === '!') continue;
      if (c.t === 'e') ws[ref] = { t: 's', v: c.w || '#ERRO' };
      else if (c.t === 'z' && c.f) ws[ref] = { t: 's', v: `=${c.f}` };
    }
    return ws['!ref'] ? XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: true, range: 0 }) : [];
  };
  return wb.SheetNames.filter((_, i) => !wb.Workbook?.Sheets?.[i]?.Hidden).map((nome) => ({ nome: conteudo === null ? nome : '', matriz: matriz(wb.Sheets[nome]) }));
}

/** Foto do JSON exportado: conta também as linhas que ficaram fora do cálculo e não estão nele. Entram só os números; nome e
 *  distribuidora são os da usina lida ou, na que não está no cálculo, passam pelo auditor. */
function fotoGuardada(f, usinas) {
  const numeros = (x, campos) => Object.fromEntries(campos.map((k) => [k, lerNumero(x?.[k]) ?? 0]));
  const porUsina = f.porUsina.map((x) => {
    const u = usinas.find((v) => v.id === x?.id), nome = u?.nome ?? (dadosPessoais(texto(x?.nome), { nome: true }).length ? SEM_NOME : texto(x?.nome));
    return { id: u?.id ?? '', nome, distribuidora: u?.distribuidora ?? distribuidoraDoNome(nome), ...numeros(x, ['linhas', 'comRateio', 'somaPct', 'saldoKwh', 'saldoAbsKwh', 'compensavelKwhMes']) };
  });
  return { ...numeros(f, ['usinas', 'linhas', 'comRateio', 'ucsDistintas', 'emMaisDeUmaUsina', 'saldoKwh', 'saldoAbsKwh', 'compensavelKwhMes']), negativos: numeros(f.negativos, ['linhas', 'kwh']), porUsina };
}

/** JSON de entrada (usinas, ucs, params) ou o que o app exporta (resultado com a `entrada` dentro). Passa pela mesma
 *  auditoria da planilha: entram os campos do cálculo e o que a auditoria anterior já tinha apontado, mais nada.
 *  @returns {{ competencia?: string, usinas: any[], ucs: any[], foto: any, params: Record<string, unknown>, conferencia: any[], auditoria: Record<string, number> }} */
export function lerJson(conteudo) {
  let j;
  try { j = JSON.parse(conteudo); } catch { throw new Error('o arquivo não é um JSON válido'); }
  const e = j?.entrada ?? j;
  const itens = (v) => (Array.isArray(v) ? v : []);
  if (!itens(e?.usinas).length || !itens(e?.ucs).length) throw new Error('o JSON não traz as usinas e UCs de entrada: exporte de novo em Exportar › JSON');
  const serie = (v) => (Array.isArray(v) ? v.map((x) => (x === null ? null : lerNumero(x) ?? 0)) : null);
  const lida = montar(
    [abrirLista('Usinas', e.usinas, ['injetadaPrevistaKwh', 'faturaUsina'])],
    [abrirLista('UCs', e.ucs, ['historicoCompensavelKwh'])],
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
    ...(/^\d{4}-(0[1-9]|1[0-2])$/.test(e.competencia) ? { competencia: e.competencia } : {}), ...lida, ...(itens(e.foto?.porUsina).length ? { foto: fotoGuardada(e.foto, lida.usinas) } : {}),
    params: Object.fromEntries(Object.entries(e.params ?? {}).filter(([k, v]) => typeof v === 'number' || typeof v === 'boolean' || (k === 'metodo' && /^[a-z]+$/.test(v)))),
  };
}
