// E-mails das concessões em Word: o mesmo conteúdo do texto para colar, com o saldo em gráfico no lugar da tabela de meses.
import { larguraUtil, montarDocumento } from './documento.js';

/** @typedef {import('./email.js').Email} Email */
const ESCURO = '0F4C5C', LARANJA = 'E87722', TEXTO = '22282D';
/** Usinas por tabela com a folha em pé e deitada: mais do que isso não cabe legível. */
const EM_PE = 4, DEITADA = 9;

/** @param {Email} e */
function tabelas(e, deitada) {
  const n = e.usinas.length, quantas = Math.max(1, Math.ceil(n / (deitada ? DEITADA : EM_PE))), cada = Math.ceil(n / quantas), rotulo = deitada ? 3700 : 3300;
  const partes = Array.from({ length: quantas }, (_, k) => ({ de: k * cada, ate: Math.min(n, (k + 1) * cada), total: k === quantas - 1 }));
  const coluna = Math.min(1900, Math.floor((larguraUtil(deitada) - rotulo) / Math.max(...partes.map((p) => p.ate - p.de + (p.total ? 1 : 0)))));
  return partes.map(({ de, ate, total }) => {
    const cab = (texto, fundo = ESCURO, cor = 'FFFFFF') => ({ texto, fundo, cor, negrito: true, h: 'center' });
    const linhas = [
      [cab(''), ...e.usinas.slice(de, ate).map((u) => cab(u)), ...(total ? [cab('TOTAL', LARANJA, TEXTO)] : [])],
      ...e.linhas.map((l) => [{ texto: l.rotulo, negrito: l.futura }, ...l.valores.slice(de, ate).map((texto) => ({ texto, h: 'right' })), ...(total ? [{ texto: l.total, negrito: true, h: 'right', fundo: l.futura ? 'E2EFDA' : 'FCE4D6' }] : [])]),
    ];
    return { tipo: 'tabela', linhas, larguras: linhas[0].map((_, i) => (i ? coluna : rotulo)), descricao: `Novo rateio por usina · ${e.concessao}` };
  });
}

/** @param {Email} e @param {string} aviso */
function folha(e, aviso) {
  const deitada = e.usinas.length > EM_PE, s = e.saldo;
  return {
    deitada,
    blocos: [
      { tipo: 'titulo', texto: `Assunto: ${e.assunto}` },
      ...(aviso ? [{ tipo: 'nota', texto: `${aviso[0].toUpperCase()}${aviso.slice(1)}` }] : []),
      ...tabelas(e, deitada),
      { tipo: 'nota', texto: e.nota },
      ...(s ? [{ tipo: 'grafico', titulo: s.titulo, meses: s.meses, fmt: Math.max(...s.atual, ...s.novo) < 1000 ? '#,##0.0' : '#,##0', series: [{ nome: 'Rateio atual', cor: ESCURO, valores: s.atual }, { nome: 'Novo rateio', cor: LARANJA, valores: s.novo }] }] : []),
      { tipo: 'secao', texto: 'Observações' },
      ...e.observacoes.flatMap((o) => [
        { tipo: 'subsecao', texto: o.usina },
        ...o.blocos.flatMap((b) => [{ tipo: 'texto', texto: b.texto ? [b.titulo, ` ${b.texto}`] : b.titulo, negrito: 1, junto: true }, ...b.itens.map((texto) => ({ tipo: 'item', texto }))]),
      ]),
      { tipo: 'secao', texto: 'Anexos' },
      ...e.anexos.map((texto) => ({ tipo: 'item', texto })),
    ],
  };
}

/** Um .docx com os e-mails, cada concessão começando em outra página.
 *  @param {Email[]} emails @param {{ titulo: string, aviso?: string, rodape?: string, comprimir?: (bytes: Uint8Array) => Uint8Array, quando?: Date }} opcoes `aviso` = o que dizer dos dados ("dados fictícios") */
export const documentoDosEmails = (emails, { aviso = '', ...opcoes }) => montarDocumento({ ...opcoes, folhas: emails.map((e) => folha(e, aviso)) });
