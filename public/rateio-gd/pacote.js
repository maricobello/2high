// Pacote do mês num .zip só: as planilhas das usinas e os e-mails das concessões, todos do mesmo cálculo.
import { emailDaConcessao } from './email.js';
import { documentoDosEmails } from './email-word.js';
import { planilhaDaUsina } from './planilha-usina.js';
import { compBR } from './texto.js';
import { arquivosDasUsinas, nomeDeArquivo, zipar } from './zip.js';

/** @typedef {import('./planilha-usina.js').Pedido} Pedido */
const rodape = (res) => `Rateio GD · competência ${compBR(res.competencia)}`;

/** E-mail de uma concessão em Word. @param {Pedido & { concessao: any }} pedido `concessao` = item de `res.concessoes` */
export function emailEmWord({ res, entrada, concessao, aviso, comprimir, quando }) {
  const e = emailDaConcessao({ res, entrada, concessao });
  return { nome: `${nomeDeArquivo(concessao.distribuidora, 'Sem distribuidora')} - e-mail ${res.competencia}.docx`, bytes: documentoDosEmails([e], { titulo: e.assunto, aviso, rodape: rodape(res), comprimir, quando }) };
}

/** Planilhas/<concessão>/, Emails/ (todos num arquivo) e Emails/Por concessão/. @param {Pedido} pedido */
export function pacoteDoMes(pedido) {
  const { res, entrada, aviso, comprimir, quando = new Date() } = pedido, nomes = arquivosDasUsinas(res), usados = new Set();
  const planilhas = res.usinas.map((u) => { const { pasta, arquivo } = nomes.get(u.id); return { nome: `Planilhas/${pasta}/${arquivo}`, dados: planilhaDaUsina({ ...pedido, id: u.id, quando }).bytes }; });
  const emails = res.concessoes.map((c) => emailDaConcessao({ res, entrada, concessao: c })), opcoes = { aviso, rodape: rodape(res), comprimir, quando };
  const porConcessao = emails.map((e) => ({ nome: `Emails/Por concessão/${nomeDeArquivo(e.concessao, 'Sem distribuidora', usados)} - e-mail ${res.competencia}.docx`, dados: documentoDosEmails([e], { titulo: e.assunto, ...opcoes }) }));
  const todos = { nome: `Emails/Todas as concessões - e-mails ${res.competencia}.docx`, dados: documentoDosEmails(emails, { titulo: `E-mails do rateio GD · competência ${compBR(res.competencia)}`, ...opcoes }) };
  return zipar([...planilhas, ...(emails.length > 1 ? [todos] : []), ...porConcessao], { quando });
}
