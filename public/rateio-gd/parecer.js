// Parecer executivo do rateio: a manchete, os 4 números que decidem e as recomendações em ordem de
// impacto (R$/mês primeiro). Módulo puro (sem DOM), usado pela Visão geral e pelos testes.
// Tudo sai do resultado do motor e da curva de agressoras: nada aqui inventa número.
import { plural } from './texto.js';

const TOL_CARGA = 0.0005; // mesma tolerância do motor (0,05 p.p.)

const nf = (d) => new Intl.NumberFormat('pt-BR', { signDisplay: 'negative', minimumFractionDigits: d, maximumFractionDigits: d });
const N0 = nf(0);
const N1 = nf(1);
const brl = (v) => `R$ ${N0.format(Math.round(v))}`;
const pct = (x) => `${N1.format(x * 100 || 0)}%`;
const mwh = (kwh) => N0.format(Math.round(kwh / 1000));
/** Falta de energia: abaixo de 1 MWh, com uma casa (nunca "0"). */
const faltaMwh = (kwh) => (kwh < 1000 ? N1.format(Math.max(0.1, kwh / 1000)) : mwh(kwh));

/** Alertas que pesam no envio, do mais ao menos importante, com o nome do que há de errado: arquivo cortado, o que a distribuidora
 *  pode recusar e o que a leitura da planilha apontou (P…). */
const RESSALVAS = new Map(Object.entries({
  P16: 'total não bate', V13: 'CNPJ diferente', V14: 'GD III, titular ≥ 25%', V18: 'sem distribuidora',
  P09: 'aba ou arquivo de fora', P15: 'UC nova sem distribuidora', P22: 'UC no mercado livre', P23: 'UC sem fatura', P21: 'UC desativada', P03: 'linha sem dados', P04: 'valor que não é número',
  P05: 'situação desconhecida', P14: 'UC nova repetida', P06: 'coluna vazia', P12: 'sem tarifa',
}));
const ehRessalva = (v) => v.severidade === 'alerta' && (RESSALVAS.has(v.codigo) || /^P\d\d$/.test(v.codigo));
/** O que conferir antes do envio, mesmo sem erro: as duas primeiras ressalvas, e quantas mais ('' = nada). */
export function resumoDasRessalvas(validacoes) {
  const ressalvas = validacoes.filter(ehRessalva);
  const ordem = [...RESSALVAS.keys()], nomes = [...ressalvas].sort((a, b) => ordem.indexOf(a.codigo) - ordem.indexOf(b.codigo)).map((v) => RESSALVAS.get(v.codigo) || v.descricao);
  return [...nomes.slice(0, 2), ...(nomes.length > 2 ? [`mais ${nomes.length - 2}`] : [])].join(' · ');
}

/**
 * @param r resultado do motor (método em uso)
 * @param c curvaAgressoras(r, alt)
 * @param {{ importada?: boolean }} [opcoes] `importada` = os dados vieram de uma planilha, não da base
 * @returns {{ manchete: string, kpis: any[], recomendacoes: any[] }}
 */
export function parecerExecutivo(r, c, { importada = false } = {}) {
  const k = r.kpis;
  const p = r.params;
  const t = c.total;
  const erros = r.validacoes.filter((v) => v.severidade === 'erro');
  const ressalvas = resumoDasRessalvas(r.validacoes);
  const minimo = p.cargaMinima ?? 0.9;
  const abaixoCarga = r.usinas.filter((u) => u.contratadaKwhMes > 0 && u.cargaNova + TOL_CARGA < minimo);
  const baixaPerf = r.usinas.filter((u) => u.abaixoPerformance);
  const proxy = r.usinas.filter((u) => u.injetadaProxy);
  const reducao = t.semCreditoAtualRs > 0 ? 1 - t.semCreditoNovoRs / t.semCreditoAtualRs : 0;

  // manchete curta: o número que decide; o detalhe fica nos KPIs logo abaixo. Com a planilha fora de escala (P18), nenhum vale
  const manchete = erros.some((v) => v.codigo === 'P18') ? 'Confira se a planilha está em kWh ou MWh' : t.recuperavelRs > 0 ? `Novo rateio economiza ${brl(t.recuperavelRs)}/mês` : 'Rateio atual já está no melhor ponto';

  const kpis = [
    {
      k: 'economia',
      rotulo: 'Economia',
      valor: `${brl(t.recuperavelRs)}`,
      unidade: '/mês',
      apoio: `média ${p.horizonteMeses ?? 6} meses`,
      ajuda: `Economia líquida do novo rateio: consumo pago à distribuidora sem crédito a menos, média dos ${p.horizonteMeses ?? 6} meses projetados (parte é saldo acumulado sendo usado). Cada kWh vale o que ele tira de fato da fatura (Fio B, ICMS e encargos descontados, medido nas faturas da base).`,
      tom: t.recuperavelRs > 0 ? 'bom' : 'neutro',
    },
    {
      k: 'semCredito',
      rotulo: 'Pago sem crédito',
      valor: brl(t.semCreditoNovoRs),
      unidade: '/mês',
      apoio: `hoje ${brl(t.semCreditoAtualRs)}${reducao > 0 ? ` · −${N0.format(reducao * 100)}%` : ''}`,
      ajuda: 'Consumo compensável pago à distribuidora sem crédito, com o novo rateio (hoje = rateio atual).',
      tom: t.semCreditoNovoRs < t.semCreditoAtualRs ? 'bom' : 'neutro',
    },
    {
      k: 'carga',
      rotulo: 'Carga',
      valor: pct(k.cargaNova),
      unidade: '',
      apoio: abaixoCarga.length ? `${plural(abaixoCarga.length, 'usina')} < ${pct(minimo)}` : `mínimo ${pct(minimo)}`,
      ajuda: `Carga dos contratos com o novo rateio: consumo compensável ÷ energia contratada. Mínimo do contrato: ${pct(minimo)}.`,
      tom: abaixoCarga.length ? 'atencao' : 'bom',
    },
    {
      k: 'validacao',
      rotulo: 'Protocolar',
      valor: erros.length ? 'Não' : ressalvas ? 'Com ressalvas' : 'Sim',
      unidade: '',
      apoio: erros.length ? plural(erros.length, 'erro') : ressalvas || 'sem erros',
      ...(erros.length || ressalvas ? { aba: 'validacao' } : {}),
      tom: erros.length ? 'critico' : ressalvas ? 'atencao' : 'bom',
      ajuda: 'Sim = sem erro de validação. Com ressalvas = nada impede o envio, mas confira antes o que está escrito embaixo: o detalhe fica na aba Validação.',
    },
  ];

  const recs = [];
  if (erros.length)
    recs.push({
      prioridade: 'alta',
      titulo: `Corrigir ${plural(erros.length, 'erro')} de validação`,
      detalhe: erros.map((e) => e.descricao).join('; '),
      impactoRs: Infinity,
      impacto: 'bloqueia o envio',
      aba: 'validacao',
    });
  else if (t.recuperavelRs > 0)
    recs.push({
      prioridade: 'alta',
      titulo: 'Protocolar o novo rateio',
      detalhe: `+${N0.format(k.incluidas)} incluir · −${N0.format(k.zeradas)} zerar · ${N0.format(k.realocadas)} transferir`,
      impactoRs: t.recuperavelRs,
      impacto: `${brl(t.recuperavelRs)}/mês`,
      aba: 'analise',
    });
  if (c.metodoMelhor && t.recuperavelAltRs > t.recuperavelRs)
    recs.push({
      prioridade: 'media',
      titulo: `Usar o método ${({ personalizado: 'personalizado', otimizado: 'otimizado' })[c.metodoMelhor] || 'da fórmula clássica'}`,
      detalhe: 'Mesmas UCs e regras',
      impactoRs: t.recuperavelAltRs - t.recuperavelRs,
      impacto: `+${brl(t.recuperavelAltRs - t.recuperavelRs)}/mês`,
      aba: 'visao',
    });
  if (t.saldoOciosoKwh > 0)
    recs.push({
      prioridade: 'baixa',
      titulo: `Saldo acima de ${p.saldoMesesMax ?? 12} meses`,
      detalhe: `${mwh(t.saldoOciosoKwh)} MWh · UCs saem para consumir o próprio saldo`,
      impactoRs: 0,
      impacto: `${brl(t.saldoOciosoRs)} em estoque`,
      aba: 'agressoras',
    });
  if (abaixoCarga.length) {
    const falta = abaixoCarga.reduce((a, u) => a + (minimo - u.cargaNova) * u.contratadaKwhMes, 0);
    const porDist = [...abaixoCarga.reduce((m, u) => m.set(u.distribuidora, (m.get(u.distribuidora) || 0) + 1), new Map())]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([d, n]) => `${d} (${n})`)
      .join(', ');
    recs.push({
      prioridade: 'media',
      titulo: `Captar UCs para ${plural(abaixoCarga.length, 'usina')} abaixo da carga`,
      detalhe: porDist,
      impactoRs: 0,
      impacto: `${faltaMwh(falta)} MWh/mês`,
      aba: 'concessoes',
    });
  }
  if (baixaPerf.length)
    recs.push({
      prioridade: 'media',
      titulo: `Cobrar geração de ${plural(baixaPerf.length, 'usina')} (performance < ${pct(p.performanceMinima ?? 0.8)})`,
      detalhe: 'Energia contratada que essas usinas não entregaram: o rateio não resolve falta de geração',
      impactoRs: 0,
      impacto: `${faltaMwh(t.aCobrarKwh)} MWh/mês`,
      aba: 'usinas',
    });
  if (proxy.length)
    recs.push({
      prioridade: 'baixa',
      titulo: importada ? `Injetada de ${plural(proxy.length, 'usina')} em branco na planilha` : `Faturas de ${plural(proxy.length, 'usina')} faltando na base`,
      detalhe: importada ? 'Vale a gerada até preencher' : 'Injetada estimada pela gerada',
      impactoRs: 0,
      impacto: 'qualidade do dado',
      aba: 'validacao',
    });

  const ordem = { alta: 0, media: 1, baixa: 2 };
  recs.sort((a, b) => ordem[a.prioridade] - ordem[b.prioridade] || b.impactoRs - a.impactoRs);
  return { manchete, kpis, recomendacoes: recs };
}
