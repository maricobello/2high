// Leitura da planilha importada (abas Usinas e UCs) → entrada do motor.
// Módulo puro, sem tela: os testes rodam em cima das mesmas regras que o app usa.

export const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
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
  potenciaKw: ['potência kW', 'potência'], modalidade: ['modalidade'], titularCnpjRaiz: ['CNPJ raiz', 'CNPJ', 'titular'], cliente: ['cliente', 'empresa'],
  faturaMeses: ['fatura meses'], faturaPeriodo: ['fatura período'],
};
const COLUNAS_UC = {
  instalacao: ['instalação', 'nº instalação', 'número instalação', 'nr instalação', 'UC'], apelido: ['apelido', 'nome'], usinaId: ['usina', 'id usina', 'usina id'],
  pctAtual: ['rateio atual', 'rateio', 'percentual', 'pct', 'pct rateio'], saldoKwh: ['saldo', 'saldo kWh', 'saldo de créditos'],
  compensavelKwhMes: ['consumo compensável', 'compensável', 'consumo compensável kWh/mês', 'compensável kWh/mês'], distribuidora: ['distribuidora'],
  ativa: ['ativa', 'status'], temFatura: ['tem fatura', 'fatura'], subgrupo: ['subgrupo'], tarifaRsKwh: ['tarifa', 'tarifa R$/kWh', 'tarifa RS/kWh'],
  fixaZero: ['fixa zero', 'travada'], titularCnpjRaiz: ['CNPJ raiz', 'CNPJ', 'titular'],
};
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

/** Aba aberta: acha a linha dos títulos (a que reconhece mais colunas entre as 30 primeiras: relatório costuma
 *  ter cabeçalho em cima), a posição de cada campo e as colunas mês a mês "<prefixo> MM/AAAA". */
function abrirAba(aba, matriz, colunas, prefixoMes) {
  const mes = new RegExp(`^${prefixoMes} (\\d{1,2}) (\\d{4})$`);
  const campoDe = new Map(Object.entries(colunas).flatMap(([campo, nomes]) => nomes.map((n) => [semAcento(n), campo])));
  let l0 = 0, melhor = 0;
  matriz.slice(0, 30).forEach((l, i) => {
    const n = l.filter((t) => campoDe.has(semAcento(t))).length;
    if (n > melhor) { melhor = n; l0 = i; }
  });
  const pos = {}, meses = [], semUso = [];
  (matriz[l0] || []).forEach((t, i) => {
    const titulo = semAcento(t), campo = campoDe.get(titulo), m = titulo.match(mes);
    if (campo && !(campo in pos)) pos[campo] = i;
    else if (m) meses.push({ i, t: +m[2] * 12 + +m[1] - 1 });
    else if (titulo) semUso.push({ aba, coluna: texto(t) });
  });
  return {
    aba, pos, meses, semUso, titulo: (i) => texto(matriz[l0][i]),
    linhas: matriz.slice(l0 + 1).map((cel, i) => ({ n: l0 + i + 2, cel, v: (campo) => (campo in pos ? cel[pos[campo]] ?? '' : '') })),
    faltas: (essenciais) => essenciais.filter((g) => !g.some((c) => c in pos)).map(([c]) => ({ aba, coluna: colunas[c][0], aceitos: colunas[c] })),
  };
}

/** O que a planilha trouxe com ressalva, no formato das validações do motor: entra na mesma lista (tela, Excel e PDF). */
const RESSALVAS = {
  P01: ['erro', 'Valor da planilha que não é número, contado como zero'],
  P02: ['erro', 'Usina repetida na planilha: vale a primeira linha'],
  P03: ['alerta', 'Linha da planilha sem instalação ou sem dados: ficou de fora'],
  P04: ['alerta', 'Coluna opcional da planilha com valor que não é número'],
  P05: ['alerta', 'Situação da planilha que o app não conhece, contada como sim'],
  P06: ['alerta', 'Coluna da planilha sem nenhum valor preenchido'],
  P07: ['info', 'Coluna da planilha que o cálculo não usa'],
};
const lista = (v, max) => v.slice(0, max).join(', ') + (v.length > max ? ` e mais ${v.length - max}` : '');
function novaConferencia() {
  const notas = new Map();
  return {
    anotar(codigo, onde, linha, exemplo) {
      const porLugar = notas.get(codigo) || notas.set(codigo, new Map()).get(codigo);
      const n = porLugar.get(onde) || porLugar.set(onde, { linhas: [], exemplos: new Set() }).get(onde);
      if (linha) n.linhas.push(linha);
      if (exemplo) n.exemplos.add(exemplo);
    },
    itens(resumo) {
      const r = Object.keys(RESSALVAS).filter((c) => notas.has(c)).map((codigo) => ({
        codigo, descricao: RESSALVAS[codigo][1], severidade: RESSALVAS[codigo][0], fonte: '',
        detalhe: [...notas.get(codigo)].map(([onde, n]) => [onde, n.linhas.length && `linha${n.linhas.length > 1 ? 's' : ''} ${lista(n.linhas, 6)}`, n.exemplos.size && `(${lista([...n.exemplos], 3)})`].filter(Boolean).join(' ')).join(' · '),
      }));
      const limpa = !r.some((x) => x.severidade !== 'info');
      return limpa ? [{ codigo: 'P00', descricao: 'Planilha importada lida por inteiro', severidade: 'ok', detalhe: resumo, fonte: '' }, ...r] : r;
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

/**
 * Abas "Usinas" e "UCs" como matriz de células (linha i = linha i + 1 do Excel) → usinas e UCs da entrada do motor.
 * Sem coluna essencial lança ErroPlanilha: melhor não importar do que calcular com zero. O que entrou com ressalva
 * volta em `conferencia`, com a coluna e a linha.
 * @param {{ usinas: any[][], ucs: any[][] }} abas
 * @param {string} competencia AAAA-MM
 * @returns {{ usinas: any[], ucs: any[], conferencia: any[] }}
 */
export function lerPlanilha({ usinas: matrizUsinas, ucs: matrizUcs }, competencia) {
  const U = abrirAba('Usinas', matrizUsinas, COLUNAS_USINA, 'injetada prevista');
  const C = abrirAba('UCs', matrizUcs, COLUNAS_UC, 'consumo');
  const faltas = [...U.faltas(ESSENCIAIS_USINA), ...C.faltas(ESSENCIAIS_UC)];
  if (faltas.length) throw new ErroPlanilha(faltas, [...U.semUso, ...C.semUso]);
  const mes0 = mesIdx(competencia);
  const conf = novaConferencia();
  const lugar = (aba, i) => `${aba.aba}, ${aba.titulo(i)}:`;
  const essenciais = new Set([...ESSENCIAIS_USINA, ...ESSENCIAIS_UC].flat());
  const numero = (aba, l, campo) => {
    const v = l.v(campo), x = lerNumero(v);
    if (x === null) conf.anotar(essenciais.has(campo) ? 'P01' : 'P04', lugar(aba, aba.pos[campo]), l.n, texto(v));
    return x ?? 0;
  };
  /** Coluna mês a mês: null = mês vazio (ou que não é número, apontado). */
  const doMes = (aba, l, c) => {
    const v = l.cel[c.i], x = texto(v) === '' ? null : lerNumero(v);
    if (x === null && texto(v) !== '') conf.anotar('P04', lugar(aba, c.i), l.n, texto(v));
    return x;
  };
  const simNao = (l, campo, padrao) => {
    const v = semAcento(l.v(campo));
    if (v === '' || SIM.test(v) || NAO.test(v)) return v === '' ? padrao : SIM.test(v);
    conf.anotar('P05', lugar(C, C.pos[campo]), l.n, texto(l.v(campo)));
    return true;
  };
  /** Linhas de usina ou UC. Em branco e total saem caladas; sem identificação, ou só com ela (nota de rodapé), são apontadas. */
  const identificadas = (aba, id) => aba.linhas.filter((l) => {
    const cheias = l.cel.filter((x) => texto(x) !== ''), v = id(l);
    if (v && !ehTotal(v) && cheias.length > 1) return true;
    if (cheias.length && !cheias.some(ehTotal)) conf.anotar('P03', `${aba.aba}:`, l.n);
    return false;
  });

  const usinas = [], porId = new Map(), porNome = new Map(); // id e nome na planilha → id no app
  const linhasUsina = identificadas(U, (l) => identificador(l.v('id')) || identificador(l.v('nome')));
  for (const l of linhasUsina) {
    const codigo = identificador(l.v('id')), nome = identificador(l.v('nome')) || codigo;
    if (codigo ? porId.has(codigo) : porNome.has(semAcento(nome))) { conf.anotar('P02', `${nome}:`, l.n); continue; }
    const id = CODIGO.test(codigo) ? codigo : `usina-${usinas.length + 1}`;
    if (codigo) porId.set(codigo, id);
    porNome.set(semAcento(nome), id);
    // previsão: do mês seguinte à competência em diante, até o primeiro mês vazio
    const previsao = [];
    for (let k = 1; ; k++) {
      const c = U.meses.find((x) => x.t === mes0 + k), x = c ? doMes(U, l, c) : null;
      if (x === null) break;
      previsao.push(x);
    }
    usinas.push({
      id, nome, distribuidora: texto(l.v('distribuidora')), cliente: texto(l.v('cliente')),
      contratadaKwhMes: numero(U, l, 'contratadaKwhMes'), geradaMediaKwh: numero(U, l, 'geradaMediaKwh'), injetadaMediaKwh: numero(U, l, 'injetadaMediaKwh'),
      periodoMedia: texto(l.v('periodoMedia')), potenciaKw: numero(U, l, 'potenciaKw'), modalidade: texto(l.v('modalidade')), titularCnpjRaiz: texto(l.v('titularCnpjRaiz')),
      injetadaPrevistaKwh: previsao,
      ...(texto(l.v('faturaMeses')) !== '' ? { faturaUsina: { meses: numero(U, l, 'faturaMeses'), periodo: numero(U, l, 'faturaPeriodo' in U.pos ? 'faturaPeriodo' : 'faturaMeses') } } : {}),
    });
  }

  // histórico: do mês mais antigo ao mais recente, até a competência; vazio = mês sem fatura
  const mesesHist = C.meses.filter((x) => x.t <= mes0).sort((x, y) => x.t - y.t);
  const linhasUc = identificadas(C, (l) => { const v = identificador(l.v('instalacao')); return /\d/.test(v) ? v : ''; });
  const ucs = linhasUc.map((l) => {
    const ref = texto(l.v('usinaId'));
    const historico = mesesHist.map((c) => doMes(C, l, c));
    return {
      instalacao: texto(l.v('instalacao')), apelido: texto(l.v('apelido')), usinaId: !ref ? null : porId.get(ref) ?? porNome.get(semAcento(ref)) ?? ref,
      pctAtual: numero(C, l, 'pctAtual'), saldoKwh: numero(C, l, 'saldoKwh'), compensavelKwhMes: numero(C, l, 'compensavelKwhMes'), distribuidora: texto(l.v('distribuidora')),
      ativa: simNao(l, 'ativa', true), temFatura: simNao(l, 'temFatura', true), subgrupo: texto(l.v('subgrupo')), tarifaRsKwh: numero(C, l, 'tarifaRsKwh'),
      fixaZero: simNao(l, 'fixaZero', false), titularCnpjRaiz: texto(l.v('titularCnpjRaiz')),
      ...(historico.some((x) => x != null) ? { historicoCompensavelKwh: historico } : {}),
    };
  });
  if (!usinas.length || !ucs.length) throw new Error(`a aba "${usinas.length ? 'UCs' : 'Usinas'}" não tem nenhuma ${usinas.length ? 'UC' : 'usina'} preenchida`);
  // rateio em fração (0 a 1) → percentual, usina por usina
  for (const { id } of usinas) {
    const g = ucs.filter((l) => l.usinaId === id);
    const soma = g.reduce((a, l) => a + l.pctAtual, 0);
    if (soma > 0 && soma <= 1.0001) g.forEach((l) => (l.pctAtual *= 100));
  }

  for (const [aba, linhas, exigidas] of [[U, linhasUsina, ESSENCIAIS_USINA], [C, linhasUc, ESSENCIAIS_UC]]) {
    // grupo com alternativa (nome ou id) fica de fora: basta um dos dois preenchido
    for (const [campo, alternativa] of exigidas) if (!alternativa && linhas.every((l) => texto(l.v(campo)) === '')) conf.anotar('P06', lugar(aba, aba.pos[campo]));
    aba.semUso.forEach((x) => conf.anotar('P07', `${x.aba}:`, null, x.coluna));
  }
  return { usinas, ucs, conferencia: conf.itens(`${usinas.length} usinas e ${ucs.length} UCs`) };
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

/** JSON de entrada (usinas, ucs, params) ou o que o app exporta (resultado com a `entrada` dentro). */
export function lerJson(conteudo) {
  let j;
  try { j = JSON.parse(conteudo); } catch { throw new Error('o arquivo não é um JSON válido'); }
  const e = j?.entrada ?? j;
  if (!e?.usinas?.length || !e?.ucs?.length) throw new Error('o JSON não traz as usinas e UCs de entrada: exporte de novo em Exportar › JSON');
  return e;
}
