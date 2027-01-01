// E-mail de cada concessão no formato aprovado. Um conteúdo só: dele saem o texto para colar (HTML) e o Word (email-word.js).
import { MOTIVO, chaveConcessao, chaveUc, compBR, esc, kwh, mwh, nUcs, pct, plural } from './texto.js';
import { arquivosDasUsinas } from './zip.js';

/**
 * @typedef {{ titulo: string, texto?: string, itens: string[] }} Bloco título em negrito, o que vem na mesma linha e as linhas de baixo
 * @typedef {{ assunto: string, concessao: string, usinas: string[], linhas: { rotulo: string, valores: string[], total: string, futura: boolean }[], nota: string,
 *   saldo: null | { titulo: string, meses: string[], atual: number[], novo: number[] }, observacoes: { usina: string, blocos: Bloco[] }[], anexos: string[] }} Email `saldo` em MWh
 */
const soma = (lista, f) => lista.reduce((s, x) => s + f(x), 0);

/** Linhas da usina separadas como as observações usam. */
export function gruposUsina(res, id) {
  const ls = res.linhas.filter((l) => l.usinaId === id), de = (...motivos) => ls.filter((l) => motivos.includes(l.motivo));
  return { ls, ret: ls.filter((l) => l.acao === 'Zerar'), novas: de('novaSemSaldo'), transf: de('duplicidade', 'liberadaPerformance', 'transferidaExcedente', 'realocada') };
}

/** Observações de uma usina. Toda UC que entra ou sai aparece em um dos blocos; bloco sem UC não sai. @returns {Bloco[]} */
export function observacoes(u, { ls, ret, novas }) {
  const consumo = (x) => `${mwh(soma(x, (l) => l.compensavelKwhMes))} MWh/mês`, saldo = (x) => soma(x, (l) => l.saldoKwh), creditos = (x) => (saldo(x) > 0 ? `${mwh(saldo(x))} MWh de créditos` : 'sem saldo de créditos');
  const de = (motivo) => ls.filter((l) => l.motivo === motivo), voltam = de('reativada'), entram = de('realocada'), dup = de('duplicidade'), blocos = [];
  const comConsumo = (x) => (soma(x, (l) => l.compensavelKwhMes) > 0 ? `${nUcs(x.length)}, com ${consumo(x)} de consumo compensável e ${creditos(x)}.` : `${nUcs(x.length)}, sem consumo compensável e ${saldo(x) > 0 ? 'com ' : ''}${creditos(x)}.`);
  if (ret.length) blocos.push({ titulo: 'UCs Retiradas:', texto: `${[...new Set(ret.map((l) => (MOTIVO[l.motivo] ?? l.motivo).toLowerCase()))].join(', ')}.`, itens: [comConsumo(ret)] });
  if (novas.length) blocos.push({ titulo: 'UCs adicionadas:', itens: [`${nUcs(novas.length, 'nova')}, com ${consumo(novas)} de consumo compensável.`] });
  if (voltam.length) blocos.push({ titulo: 'UCs Reincluídas, que estavam em 0%:', itens: [comConsumo(voltam)] });
  if (entram.length) blocos.push({ titulo: 'UCs Transferidas, de outras usinas da concessão:', itens: [`${nUcs(entram.length)}, com ${consumo(entram)} de energia compensável, sem saldo de créditos.`] });
  if (dup.length) {
    const destinos = [...new Set(dup.map((l) => l.motivoTexto.replace('Atendida pela usina ', '')))].join(', ');
    blocos.push({ titulo: 'UCs Transferidas, em duplicidade de alocação em usinas:', itens: [`${nUcs(dup.length)}, com ${consumo(dup)} de energia compensável, ${saldo(dup) > 0 ? 'com ' : ''}${creditos(dup)}, de ${u.nome} para ${destinos}.`] });
  }
  return [...blocos, { titulo: 'Atendimento do contrato:', itens: [`Percentual de energia consumida pela contratada: ${pct(u.cargaAtual)} → ${pct(u.cargaNova)}.`] }];
}

/** @param {{ res: any, entrada: any, concessao: any }} pedido `concessao` = item de `res.concessoes` @returns {Email} */
export function emailDaConcessao({ res, entrada, concessao: c }) {
  const nesta = (x) => chaveConcessao(x.distribuidora) === chaveConcessao(c.distribuidora);
  const us = res.usinas.filter(nesta), grupos = us.map((u) => gruposUsina(res, u.id)), daConcessao = grupos.flatMap((g) => g.ls);
  const distintas = (f) => new Set(daConcessao.filter(f).map((l) => chaveUc(l.instalacao)));
  // no TOTAL, excluída é só quem sai da concessão: UC que fica ou foi transferida para outra usina dela não conta,
  // e UC repetida conta uma vez; assim saldo atual − excluídas + entradas = saldo da situação futura
  const ficam = distintas((l) => l.pctNovo > 0), saem = [...new Map(grupos.flatMap((g) => g.ret).filter((l) => !ficam.has(chaveUc(l.instalacao))).map((l) => [chaveUc(l.instalacao), l])).values()];
  const clientes = [...new Set(entrada.usinas.filter((x) => us.some((u) => u.id === x.id)).map((x) => x.cliente).filter(Boolean))].join(' / ');
  const linha = (rotulo, valor, total, futura = false) => ({ rotulo, valores: us.map((u, i) => String(valor(u, grupos[i].ret))), total: String(total), futura });
  const pontos = res.projecoes.find((p) => chaveConcessao(p.escopo) === chaveConcessao(c.distribuidora))?.pontos || [], arquivos = arquivosDasUsinas(res);
  return {
    assunto: ['Novo rateio GD', clientes, c.distribuidora, `competência ${compBR(res.competencia)}`].filter(Boolean).join(' · '),
    concessao: c.distribuidora,
    usinas: us.map((u) => u.nome),
    linhas: [
      linha('Energia contratada (kWh/mês)', (u) => kwh(u.contratadaKwhMes), kwh(c.contratadaKwhMes)),
      linha('Período da média', (u) => u.periodoMedia || '', ''),
      linha('Energia gerada, média (kWh/mês)', (u) => kwh(u.geradaMediaKwh), kwh(soma(us, (u) => u.geradaMediaKwh))),
      linha('Energia injetada, média (kWh/mês)', (u) => kwh(u.injetadaMediaKwh) + (u.injetadaProxy ? ' (proxy)' : ''), kwh(c.injetadaKwhMes)),
      linha('UCs no rateio', (u) => u.ucsAtual, distintas((l) => l.pctAtual > 0).size),
      linha('UCs no rateio, situação futura', (u) => u.ucsNovo, ficam.size, true),
      linha('Consumo compensável (kWh/mês)', (u) => kwh(u.compensavelAtualKwh), kwh(c.compensavelAtualKwh)),
      linha('Consumo compensável, situação futura (kWh/mês)', (u) => kwh(u.compensavelNovoKwh), kwh(c.compensavelNovoKwh), true),
      linha('Atendimento do contrato', (u) => pct(u.cargaAtual), pct(c.cargaAtual)),
      linha('Atendimento do contrato, situação futura', (u) => pct(u.cargaNova), pct(c.cargaNova), true),
      linha('Saldo de créditos (kWh)', (u) => kwh(u.saldoAtualKwh), kwh(c.saldoAtualKwh)),
      linha('Saldo de créditos, situação futura (kWh)', (u) => kwh(u.saldoNovoKwh), kwh(c.saldoAberturaNovoKwh), true),
      linha('UCs excluídas', (_, ret) => ret.length, saem.length),
      linha('UCs excluídas: consumo compensável (kWh/mês)', (_, ret) => kwh(soma(ret, (l) => l.compensavelKwhMes)), kwh(soma(saem, (l) => l.compensavelKwhMes))),
      linha('UCs excluídas: saldo de créditos (kWh)', (_, ret) => kwh(soma(ret, (l) => l.saldoKwh)), kwh(soma(saem, (l) => l.saldoKwh))),
    ],
    nota: 'Saldo da situação futura = saldo atual − saldo das UCs excluídas + saldo das UCs que entram. No TOTAL, UC alocada em duas usinas conta uma vez, e UC transferida para outra usina da concessão não conta como excluída.',
    saldo: pontos.length ? {
      titulo: `Evolução do saldo de créditos em ${plural(pontos.length, 'mês', 'meses')} (${pontos[0].mes} a ${pontos.at(-1).mes}): rateio atual × novo rateio (MWh)`,
      meses: pontos.map((x) => x.mes), atual: pontos.map((x) => x.saldoAtualKwh / 1000), novo: pontos.map((x) => x.saldoNovoKwh / 1000),
    } : null,
    observacoes: us.map((u, i) => ({ usina: u.nome, blocos: observacoes(u, grupos[i]) })),
    anexos: us.map((u) => arquivos.get(u.id).arquivo),
  };
}

// ---------------------------------------------------------------- HTML, para colar no e-mail
/** @param {Bloco[]} blocos */
export const htmlDasObservacoes = (blocos) => blocos.map((b) => `<b>${esc(b.titulo)}</b>${b.texto ? ` ${esc(b.texto)}` : ''}${b.itens.map((t) => `<br>&nbsp;&nbsp;– ${esc(t)}`).join('')}`).join('<br><br>');
/** @param {Email} e */
export function htmlDoEmail(e) {
  const B = 'border:1px solid #c8cdd2;padding:4px 8px;', cab = (t, cor = '#0F4C5C') => `<th style="${B}background:${cor};color:#fff;text-align:center">${t}</th>`;
  const tabela = `<table style="border-collapse:collapse;font-size:10pt"><tr>${cab('')}${e.usinas.map((u) => cab(esc(u))).join('')}${cab('TOTAL', '#E87722')}</tr>
    ${e.linhas.map((l) => `<tr><td style="${B}${l.futura ? 'font-weight:bold' : ''}">${esc(l.rotulo)}</td>${l.valores.map((x) => `<td style="${B}text-align:right">${esc(x)}</td>`).join('')}<td style="${B}text-align:right;font-weight:bold;background:${l.futura ? '#E2EFDA' : '#FCE4D6'}">${esc(l.total)}</td></tr>`).join('')}</table>`;
  const s = e.saldo, saldo = s ? `<p><b>${esc(s.titulo)}</b></p>
    <table style="border-collapse:collapse;font-size:10pt"><tr>${cab('')}${s.meses.map((x) => cab(esc(x))).join('')}</tr>
    ${[['Rateio atual', s.atual], ['Novo rateio', s.novo]].map(([rotulo, xs]) => `<tr><td style="${B}">${rotulo}</td>${xs.map((x) => `<td style="${B}text-align:right">${mwh(x * 1000)}</td>`).join('')}</tr>`).join('')}</table>` : '';
  return `<p><b>Assunto:</b> ${esc(e.assunto)}</p>
    ${tabela}
    <p style="font-size:9pt;color:#555">${esc(e.nota)}</p>
    ${saldo}
    <p><b>Observações</b></p>${e.observacoes.map((o) => `<p><b>${esc(o.usina)}</b><br>${htmlDasObservacoes(o.blocos)}</p>`).join('')}
    <p><b>Anexos</b>${e.anexos.map((a) => `<br>&nbsp;&nbsp;– ${esc(a)}`).join('')}</p>`;
}
