// Parecer executivo do rateio: a manchete, os 4 números que decidem e as recomendações em ordem de
// impacto (R$/mês primeiro). Módulo puro (sem DOM), usado pela Visão geral e pelos testes.
// Tudo sai do resultado do motor e da curva de agressoras: nada aqui inventa número.

const TOL_CARGA = 0.0005; // mesma tolerância do motor (0,05 p.p.)

const nf = (d) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const N0 = nf(0);
const N1 = nf(1);
const brl = (v) => `R$ ${N0.format(Math.round(v))}`;
const pct = (x) => `${N1.format(x * 100)}%`;
const mwh = (kwh) => N0.format(Math.round(kwh / 1000));
const plural = (n, s, p = `${s}s`) => `${N0.format(n)} ${n === 1 ? s : p}`;

/**
 * @param r resultado do motor (método em uso)
 * @param c curvaAgressoras(r, alt)
 * @returns {{ manchete: string, kpis: any[], recomendacoes: any[] }}
 */
export function parecerExecutivo(r, c) {
  const k = r.kpis;
  const p = r.params;
  const t = c.total;
  const erros = r.validacoes.filter((v) => v.severidade === 'erro');
  const minimo = p.cargaMinima ?? 0.9;
  const abaixoCarga = r.usinas.filter((u) => u.contratadaKwhMes > 0 && u.cargaNova + TOL_CARGA < minimo);
  const baixaPerf = r.usinas.filter((u) => u.abaixoPerformance);
  const proxy = r.usinas.filter((u) => u.injetadaProxy);
  const reducao = t.semCreditoAtualRs > 0 ? 1 - t.semCreditoNovoRs / t.semCreditoAtualRs : 0;

  const manchete =
    t.recuperavelRs > 0
      ? `O novo rateio reduz o consumo pago sem crédito de ${brl(t.semCreditoAtualRs)} para ${brl(t.semCreditoNovoRs)} por mês (−${N0.format(reducao * 100)}%) e leva a carga dos contratos de ${pct(k.cargaAtual)} para ${pct(k.cargaNova)}.`
      : `O rateio atual já está no melhor ponto para estes dados: o novo rateio não reduz o consumo pago sem crédito (${brl(t.semCreditoAtualRs)} por mês).`;

  const kpis = [
    {
      k: 'economia',
      rotulo: 'Economia do novo rateio',
      valor: `${brl(t.recuperavelRs)}`,
      unidade: '/mês',
      apoio: `média dos ${p.horizonteMeses ?? 6} meses projetados`,
      tom: t.recuperavelRs > 0 ? 'bom' : 'neutro',
    },
    {
      k: 'semCredito',
      rotulo: 'Consumo pago sem crédito',
      valor: brl(t.semCreditoNovoRs),
      unidade: '/mês',
      apoio: `hoje ${brl(t.semCreditoAtualRs)}/mês`,
      tom: t.semCreditoNovoRs < t.semCreditoAtualRs ? 'bom' : 'neutro',
    },
    {
      k: 'carga',
      rotulo: 'Carga dos contratos',
      valor: pct(k.cargaNova),
      unidade: '',
      apoio: abaixoCarga.length ? `${plural(abaixoCarga.length, 'usina')} abaixo de ${pct(minimo)}` : `todas acima de ${pct(minimo)}`,
      tom: abaixoCarga.length ? 'atencao' : 'bom',
    },
    {
      k: 'validacao',
      rotulo: 'Pronto para protocolar',
      valor: erros.length ? 'Não' : 'Sim',
      unidade: '',
      apoio: erros.length ? `${plural(erros.length, 'erro')} na validação` : `${r.validacoes.length} checagens sem erro`,
      tom: erros.length ? 'critico' : 'bom',
    },
  ];

  const recs = [];
  if (erros.length)
    recs.push({
      prioridade: 'alta',
      titulo: `Corrigir ${plural(erros.length, 'erro')} de validação antes de protocolar`,
      detalhe: erros.map((e) => e.descricao).join('; '),
      impactoRs: Infinity,
      impacto: 'bloqueia o envio',
      aba: 'validacao',
    });
  if (t.recuperavelRs > 0)
    recs.push({
      prioridade: 'alta',
      titulo: 'Protocolar o novo rateio nas distribuidoras',
      detalhe: `${plural(k.incluidas, 'UC incluída', 'UCs incluídas')}, ${plural(k.zeradas, 'zerada')} e ${plural(k.realocadas, 'transferida')}. Vale a partir do ciclo de faturamento seguinte ao pedido.`,
      impactoRs: t.recuperavelRs,
      impacto: `${brl(t.recuperavelRs)}/mês`,
      aba: 'analise',
    });
  if (c.metodoMelhor && t.recuperavelAltRs > t.recuperavelRs)
    recs.push({
      prioridade: 'media',
      titulo: `Usar o método ${c.metodoMelhor === 'otimizado' ? 'otimizado' : 'da fórmula clássica'}`,
      detalhe: 'Mesmas UCs, ações e regras ALFA; muda só o cálculo do percentual.',
      impactoRs: t.recuperavelAltRs - t.recuperavelRs,
      impacto: `+${brl(t.recuperavelAltRs - t.recuperavelRs)}/mês`,
      aba: 'visao',
    });
  if (t.saldoOciosoKwh > 0)
    recs.push({
      prioridade: 'baixa',
      titulo: `Acompanhar o consumo do saldo acima de ${p.saldoMesesMax ?? 12} meses`,
      detalhe: `${mwh(t.saldoOciosoKwh)} MWh de crédito acima do limite. O novo rateio já tira essas UCs do rateio para que consumam o próprio saldo antes de vencer (60 meses).`,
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
      titulo: `Captar UCs novas para ${plural(abaixoCarga.length, 'usina')} abaixo da carga mínima`,
      detalhe: `Faltam ${mwh(falta)} MWh/mês de consumo para chegar a ${pct(minimo)}. Concentradas em ${porDist}. O rateio já usou as UCs sem saldo disponíveis na mesma concessão.`,
      impactoRs: 0,
      impacto: `${mwh(falta)} MWh/mês`,
      aba: 'concessoes',
    });
  }
  if (baixaPerf.length)
    recs.push({
      prioridade: 'media',
      titulo: `Cobrar a geração de ${plural(baixaPerf.length, 'usina')} abaixo de ${pct(p.performanceMinima ?? 0.8)} de performance`,
      detalhe: `A carga delas fica limitada a ${pct(minimo)} do contrato. Falta de geração que o rateio não resolve: ${mwh(t.faltaGeracaoNovoKwh)} MWh/mês.`,
      impactoRs: 0,
      impacto: `${mwh(t.faltaGeracaoNovoKwh)} MWh/mês`,
      aba: 'usinas',
    });
  if (proxy.length)
    recs.push({
      prioridade: 'baixa',
      titulo: `Ler na base as faturas de ${plural(proxy.length, 'usina')}`,
      detalhe: 'Sem a fatura da usina, a injetada usa 100% da gerada. Com a fatura lida, o crédito do rateio fica exato.',
      impactoRs: 0,
      impacto: 'qualidade do dado',
      aba: 'validacao',
    });

  const ordem = { alta: 0, media: 1, baixa: 2 };
  recs.sort((a, b) => ordem[a.prioridade] - ordem[b.prioridade] || b.impactoRs - a.impactoRs);
  return { manchete, kpis, recomendacoes: recs };
}
