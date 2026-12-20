// Usinas agressoras: quanto cada usina custa à ALFA na competência e o que fazer, pelas regras ALFA.
// Módulo puro (sem DOM), usado pela tela e pelos testes. Entrada: o resultado do motor (calcular).
//
// Perda (R$/mês) = (crédito parado + consumo descoberto) × tarifa média das UCs da usina.
//  - crédito parado: crédito gerado que sobrou no mês e virou saldo sem uso (projeção do motor);
//  - consumo descoberto: consumo compensável das UCs da usina pago à distribuidora por falta de crédito.
// Os dois vêm da projeção mês a mês do motor, nos cenários do rateio atual e do novo.
// Energia contratada e não entregue (performance) não entra na soma: ela já aparece como consumo
// descoberto; fica como regra e ação (cobrar a geradora).

const LIMITE_A = 0.8;
const LIMITE_B = 0.95;

const soma = (xs, f) => xs.reduce((a, x) => a + (f(x) || 0), 0);

function mediana(v) {
  const s = v.filter((x) => x > 0).sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Tarifa média (R$/kWh) das UCs da usina, ponderada pelo consumo compensável. */
function tarifaDaUsina(linhas, fallback) {
  const com = linhas.filter((l) => l.tarifaRsKwh > 0 && l.compensavelKwhMes > 0);
  const peso = soma(com, (l) => l.compensavelKwhMes);
  if (peso > 0) return { valor: soma(com, (l) => l.tarifaRsKwh * l.compensavelKwhMes) / peso, estimada: false };
  return { valor: fallback, estimada: true };
}

/** Média mensal de sobra e descoberto (kWh) da projeção da usina, nos dois cenários. */
function mediasDaProjecao(p) {
  const pts = p?.pontos || [];
  const n = pts.length || 1;
  return {
    sobraAtual: soma(pts, (x) => x.sobraAtualKwh) / n,
    sobraNovo: soma(pts, (x) => x.sobraNovoKwh) / n,
    descobertoAtual: soma(pts, (x) => x.descobertoAtualKwh) / n,
    descobertoNovo: soma(pts, (x) => x.descobertoNovoKwh) / n,
    meses: pts.length,
  };
}

/**
 * Curva das usinas agressoras.
 * @param r resultado do motor
 * @param alt resultado do motor com o outro método (opcional), para comparar a perda
 * @returns { itens, total, concentracao, tarifaReferencia, metodoMelhor }
 */
export function curvaAgressoras(r, alt = null) {
  const p = r?.params || {};
  const cargaMin = p.cargaMinima ?? 0.9;
  const perfMin = p.performanceMinima ?? 0.8;
  const mesesSaldo = p.saldoMesesMax ?? 12;
  const linhas = r?.linhas || [];
  const porUsina = new Map();
  for (const l of linhas) {
    if (!porUsina.has(l.usinaId)) porUsina.set(l.usinaId, []);
    porUsina.get(l.usinaId).push(l);
  }
  const tarifaReferencia = mediana(linhas.map((l) => l.tarifaRsKwh));
  const proj = new Map((r?.projecoes || []).map((x) => [x.escopo, x]));
  const projAlt = new Map((alt?.projecoes || []).map((x) => [x.escopo, x]));

  const itens = (r?.usinas || []).map((u) => {
    const ls = porUsina.get(u.id) || [];
    const atuais = ls.filter((l) => l.pctAtual > 0);
    const tarifa = tarifaDaUsina(atuais.length ? atuais : ls, tarifaReferencia);
    const m = mediasDaProjecao(proj.get(u.id));
    const perdaKwhAtual = m.sobraAtual + m.descobertoAtual;
    const perdaKwhNovo = m.sobraNovo + m.descobertoNovo;
    const saldoOciosoKwh = soma(atuais, (l) => Math.max(0, l.saldoKwh - mesesSaldo * l.compensavelKwhMes));
    const naoEntregueKwh = Math.max(0, u.contratadaKwhMes - u.injetadaMediaKwh);
    const ma = alt ? mediasDaProjecao(projAlt.get(u.id)) : null;
    const item = {
      id: u.id,
      nome: u.nome,
      distribuidora: u.distribuidora || '',
      performance: u.performance,
      cargaAtual: u.cargaAtual,
      cargaNova: u.cargaNova,
      injetadaKwh: u.injetadaMediaKwh,
      contratadaKwh: u.contratadaKwhMes,
      sobraAtualKwh: m.sobraAtual,
      sobraNovoKwh: m.sobraNovo,
      descobertoAtualKwh: m.descobertoAtual,
      descobertoNovoKwh: m.descobertoNovo,
      saldoOciosoKwh,
      naoEntregueKwh,
      tarifa: tarifa.valor,
      tarifaEstimada: tarifa.estimada,
      perdaAtualRs: perdaKwhAtual * tarifa.valor,
      perdaNovoRs: perdaKwhNovo * tarifa.valor,
      perdaAltRs: ma ? (ma.sobraNovo + ma.descobertoNovo) * tarifa.valor : null,
      saldoOciosoRs: saldoOciosoKwh * tarifa.valor,
      acoes: [],
      classe: 'C',
      acumulado: 0,
      participacao: 0,
    };
    item.recuperavelRs = item.perdaAtualRs - item.perdaNovoRs;
    item.acoes = acoesDaUsina(u, item, { cargaMin, perfMin, mesesSaldo });
    return item;
  });

  // curva ABC pela perda do rateio atual (o que a usina custa hoje)
  itens.sort((a, b) => b.perdaAtualRs - a.perdaAtualRs || a.nome.localeCompare(b.nome, 'pt-BR'));
  const total = {
    perdaAtualRs: soma(itens, (x) => x.perdaAtualRs),
    perdaNovoRs: soma(itens, (x) => x.perdaNovoRs),
    perdaAltRs: alt ? soma(itens, (x) => x.perdaAltRs) : null,
    saldoOciosoRs: soma(itens, (x) => x.saldoOciosoRs),
    saldoOciosoKwh: soma(itens, (x) => x.saldoOciosoKwh),
    naoEntregueKwh: soma(itens, (x) => x.naoEntregueKwh),
  };
  total.recuperavelRs = total.perdaAtualRs - total.perdaNovoRs;
  let acc = 0;
  for (const it of itens) {
    const antes = total.perdaAtualRs > 0 ? acc / total.perdaAtualRs : 1;
    acc += it.perdaAtualRs;
    it.participacao = total.perdaAtualRs > 0 ? it.perdaAtualRs / total.perdaAtualRs : 0;
    it.acumulado = total.perdaAtualRs > 0 ? acc / total.perdaAtualRs : 0;
    it.classe = it.perdaAtualRs <= 0 ? 'C' : antes < LIMITE_A ? 'A' : antes < LIMITE_B ? 'B' : 'C';
  }
  const a = itens.filter((x) => x.classe === 'A');
  const concentracao = {
    usinasA: a.length,
    fracaoUsinas: itens.length ? a.length / itens.length : 0,
    fracaoPerda: total.perdaAtualRs > 0 ? soma(a, (x) => x.perdaAtualRs) / total.perdaAtualRs : 0,
  };
  const metodoMelhor = alt && total.perdaAltRs != null && total.perdaAltRs < total.perdaNovoRs - 0.005 * Math.max(1, total.perdaNovoRs)
    ? alt.params?.metodo || null
    : null;
  return { itens, total, concentracao, tarifaReferencia, metodoMelhor };
}

const fmtPct = (x) => `${Math.round(x * 100)}%`;
const fmtMwh = (k) => `${(k / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MWh`;

/** Ações da usina pelas regras ALFA (lista fechada), da mais importante para a menos. */
export function acoesDaUsina(u, it, { cargaMin = 0.9, perfMin = 0.8, mesesSaldo = 12 } = {}) {
  const out = [];
  if (u.contratadaKwhMes > 0 && u.performance < perfMin)
    out.push({ regra: 'performance', texto: `Performance ${fmtPct(u.performance)} < ${fmtPct(perfMin)}: carga limitada a ${fmtPct(cargaMin)} e UCs sem saldo liberadas; cobrar da geradora ${fmtMwh(it.naoEntregueKwh)}/mês não entregues.` });
  if (u.contratadaKwhMes > 0 && u.cargaNova < cargaMin - 0.005)
    out.push({ regra: 'carga', texto: `Carga ${fmtPct(u.cargaNova)} < ${fmtPct(cargaMin)}: receber UCs sem saldo de outras usinas ALFA da mesma concessão ou da base de faturas.` });
  if (it.saldoOciosoKwh > 1)
    out.push({ regra: 'saldo', texto: `${fmtMwh(it.saldoOciosoKwh)} de saldo acima de ${mesesSaldo} meses de consumo: zerar essas UCs para consumirem o próprio saldo.` });
  if (it.injetadaKwh > 0 && it.sobraNovoKwh > 0.05 * it.injetadaKwh)
    out.push({ regra: 'sobra', texto: `Ainda sobram ${fmtMwh(it.sobraNovoKwh)}/mês de crédito no novo rateio: incluir UCs sem saldo (base de faturas do mês).` });
  if (it.descobertoNovoKwh > 0.05 * Math.max(1, u.compensavelNovoKwh || 0))
    out.push({ regra: 'descoberto', texto: `${fmtMwh(it.descobertoNovoKwh)}/mês de consumo sem crédito: aumentar o rateio das UCs descobertas (método otimizado).` });
  if (!it.distribuidora)
    out.push({ regra: 'cadastro', texto: 'Sem distribuidora na base: a usina fica fora de transferências; corrigir o cadastro.' });
  if (u.injetadaProxy)
    out.push({ regra: 'dados', texto: 'Injetada estimada pela gerada (sem fatura da usina): conferir na base.' });
  return out;
}
