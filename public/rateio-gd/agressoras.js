// Usinas agressoras: quanto cada usina custa à empresa na competência e o que fazer, pelas regras do rateio.
// Módulo puro (sem DOM), usado pela tela e pelos testes. Entrada: o resultado do motor (calcular).
//
// Da projeção mês a mês do motor (cenário atual e novo), por usina:
//  - crédito parado: crédito gerado que sobrou no mês e virou saldo (continua da empresa: é dinheiro parado);
//  - consumo sem crédito: consumo compensável pago à distribuidora (o custo que a empresa paga de fato).
// Perda evitável (R$/mês) = mín(crédito parado, consumo sem crédito) no mês × tarifa: consumo pago
// enquanto sobrava crédito na mesma usina, o que só existe por causa do rateio. O consumo sem crédito
// acima disso é falta de geração (nenhum rateio resolve: ação é cobrar a geradora ou buscar mais GD).
// Economia do novo rateio (R$/mês) = (consumo sem crédito atual − novo) × tarifa: caixa a menos pago.
// Os totais de caixa (sem crédito, economia, falta de geração, crédito parado) saem da projeção da
// concessão, onde a UC que sai do rateio continua consumindo; somar as usinas faria sumir o consumo
// das UCs zeradas e inflaria a economia. Por usina, a coluna "redução" é a perda evitável a menos.
//
// Tarifa: o R$/kWh da base vem da fatura (valor ÷ consumo) e às vezes sai absurdo (R$ 16/kWh,
// R$ 0,002/kWh) em fatura parcial, acumulada ou com ajuste. Só no nosso cálculo, a UC com tarifa
// fora da faixa plausível usa a mediana da distribuidora; nada muda na base e a usina recebe
// um aviso para conferir o cadastro. Sem tarifa em nenhuma UC, vale a padrão do motor.

const LIMITE_A = 0.8;
const LIMITE_B = 0.95;

const soma = (xs, f) => xs.reduce((a, x) => a + (f(x) || 0), 0);

function mediana(v) {
  const s = v.filter((x) => x > 0).sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Faixa plausível de tarifa (R$/kWh) e quanto a UC pode se afastar da mediana da distribuidora. */
export const TARIFA_MIN = 0.1;
export const TARIFA_MAX = 2.5;
export const TARIFA_FATOR = 3;
/** R$/kWh quando nenhuma UC tem tarifa (estimativa B3 com tributos): a mesma do motor (projecao.rs). */
export const TARIFA_PADRAO = 0.85;
const AMOSTRA_MIN = 5;

const dentroDaFaixa = (t) => t >= TARIFA_MIN && t <= TARIFA_MAX;
/** Mesma chave do motor (norm): caixa-alta, só letras e números ("Enel-SP" = "ENEL SP"). */
const chaveDist = (d) => String(d || '').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();

/** Mediana das tarifas plausíveis por distribuidora (e a geral, para quem tem poucas UCs). */
export function referenciasDeTarifa(linhas, distribuidoraDaUsina = new Map()) {
  const porDist = new Map();
  const todas = [];
  for (const l of linhas) {
    const t = l.tarifaRsKwh;
    if (!(t > 0) || !dentroDaFaixa(t)) continue;
    todas.push(t);
    const d = chaveDist(l.distribuidora || distribuidoraDaUsina.get(l.usinaId));
    if (!d) continue;
    if (!porDist.has(d)) porDist.set(d, []);
    porDist.get(d).push(t);
  }
  const geral = mediana(todas);
  const dist = new Map();
  for (const [d, v] of porDist) if (v.length >= AMOSTRA_MIN) dist.set(d, mediana(v));
  return { geral, dist, de: (d) => dist.get(chaveDist(d)) || geral };
}

/** Tarifa que o nosso cálculo usa para a UC: a da base, ou a referência se ela for implausível. */
export function tarifaDaUc(t, referencia) {
  if (!(t > 0)) return { valor: 0, corrigida: false };
  const ok = dentroDaFaixa(t) && (!(referencia > 0) || (t <= referencia * TARIFA_FATOR && t >= referencia / TARIFA_FATOR));
  return ok || !(referencia > 0) ? { valor: t, corrigida: false } : { valor: referencia, corrigida: true };
}

/** Tarifa média (R$/kWh) das UCs da usina, ponderada pelo consumo compensável, já sem as tarifas implausíveis. */
function tarifaDaUsina(linhas, referencia) {
  const com = linhas.filter((l) => l.tarifaRsKwh > 0 && l.compensavelKwhMes > 0);
  const usadas = com.map((l) => ({ l, t: tarifaDaUc(l.tarifaRsKwh, referencia) }));
  const corrigidas = usadas.filter((x) => x.t.corrigida);
  const peso = soma(usadas, (x) => x.l.compensavelKwhMes);
  const base = {
    ucsCorrigidas: corrigidas.length,
    kwhCorrigido: soma(corrigidas, (x) => x.l.compensavelKwhMes),
    tarifabase: peso > 0 ? soma(usadas, (x) => x.l.tarifaRsKwh * x.l.compensavelKwhMes) / peso : 0,
  };
  if (peso > 0) return { valor: soma(usadas, (x) => x.t.valor * x.l.compensavelKwhMes) / peso, estimada: false, ...base };
  return { valor: referencia || TARIFA_PADRAO, estimada: true, ...base };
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
    evitavelAtual: soma(pts, (x) => Math.min(x.sobraAtualKwh || 0, x.descobertoAtualKwh || 0)) / n,
    evitavelNovo: soma(pts, (x) => Math.min(x.sobraNovoKwh || 0, x.descobertoNovoKwh || 0)) / n,
    meses: pts.length,
  };
}

/**
 * Totais de caixa pela projeção de cada concessão (base = todas as UCs da concessão, dentro ou fora
 * do rateio). Concessão sem projeção própria cai na soma das suas usinas.
 */
function caixaPorConcessao(itens, linhas, refs, proj, projAlt) {
  const usinasDe = new Map();
  for (const it of itens) {
    const k = chaveDist(it.distribuidora);
    if (!usinasDe.has(k)) usinasDe.set(k, []);
    usinasDe.get(k).push(it);
  }
  const t = { semCreditoAtualRs: 0, semCreditoNovoRs: 0, semCreditoAltRs: projAlt ? 0 : null, creditoParadoAtualRs: 0, creditoParadoNovoRs: 0, faltaGeracaoAtualKwh: 0, faltaGeracaoNovoKwh: 0, concessoesComProjecao: 0 };
  for (const [d, its] of usinasDe) {
    const pc = proj.get(d);
    if (!pc?.pontos?.length) {
      t.semCreditoAtualRs += soma(its, (x) => x.semCreditoAtualRs);
      t.semCreditoNovoRs += soma(its, (x) => x.semCreditoNovoRs);
      if (projAlt) t.semCreditoAltRs += soma(its, (x) => x.semCreditoAltRs);
      t.creditoParadoAtualRs += soma(its, (x) => x.creditoParadoAtualRs);
      t.creditoParadoNovoRs += soma(its, (x) => x.creditoParadoNovoRs);
      t.faltaGeracaoAtualKwh += soma(its, (x) => x.faltaGeracaoAtualKwh);
      t.faltaGeracaoNovoKwh += soma(its, (x) => x.faltaGeracaoNovoKwh);
      continue;
    }
    t.concessoesComProjecao += 1;
    const ids = new Set(its.map((x) => x.id));
    const tarifa = tarifaDaUsina(linhas.filter((l) => ids.has(l.usinaId)), refs.de(d)).valor;
    const m = mediasDaProjecao(pc);
    t.semCreditoAtualRs += m.descobertoAtual * tarifa;
    t.semCreditoNovoRs += m.descobertoNovo * tarifa;
    if (projAlt) {
      const pa = projAlt.get(d);
      t.semCreditoAltRs += pa?.pontos?.length ? mediasDaProjecao(pa).descobertoNovo * tarifa : soma(its, (x) => x.semCreditoAltRs);
    }
    t.creditoParadoAtualRs += m.sobraAtual * tarifa;
    t.creditoParadoNovoRs += m.sobraNovo * tarifa;
    t.faltaGeracaoAtualKwh += m.descobertoAtual - m.evitavelAtual;
    t.faltaGeracaoNovoKwh += m.descobertoNovo - m.evitavelNovo;
  }
  return t;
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
  const refs = referenciasDeTarifa(linhas, new Map((r?.usinas || []).map((u) => [u.id, u.distribuidora])));
  const tarifaReferencia = refs.geral || TARIFA_PADRAO;
  // por usina (id) e por concessão (nome padronizado, como o motor agrupa)
  const porEscopo = (lista) => new Map(lista.flatMap((x) => [[x.escopo, x], [chaveDist(x.escopo), x]]));
  const proj = porEscopo(r?.projecoes || []);
  const projAlt = porEscopo(alt?.projecoes || []);

  const itens = (r?.usinas || []).map((u) => {
    const ls = porUsina.get(u.id) || [];
    const atuais = ls.filter((l) => l.pctAtual > 0);
    const tarifa = tarifaDaUsina(atuais.length ? atuais : ls, refs.de(u.distribuidora));
    const m = mediasDaProjecao(proj.get(u.id));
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
      tarifabase: tarifa.tarifabase,
      ucsTarifaCorrigida: tarifa.ucsCorrigidas,
      kwhTarifaCorrigida: tarifa.kwhCorrigido,
      evitavelAtualKwh: m.evitavelAtual,
      evitavelNovoKwh: m.evitavelNovo,
      faltaGeracaoAtualKwh: m.descobertoAtual - m.evitavelAtual,
      faltaGeracaoNovoKwh: m.descobertoNovo - m.evitavelNovo,
      perdaAtualRs: m.evitavelAtual * tarifa.valor,
      perdaNovoRs: m.evitavelNovo * tarifa.valor,
      perdaAltRs: ma ? ma.evitavelNovo * tarifa.valor : null,
      semCreditoAtualRs: m.descobertoAtual * tarifa.valor,
      semCreditoNovoRs: m.descobertoNovo * tarifa.valor,
      semCreditoAltRs: ma ? ma.descobertoNovo * tarifa.valor : null,
      creditoParadoAtualRs: m.sobraAtual * tarifa.valor,
      creditoParadoNovoRs: m.sobraNovo * tarifa.valor,
      saldoOciosoRs: saldoOciosoKwh * tarifa.valor,
      acoes: [],
      classe: 'C',
      acumulado: 0,
      participacao: 0,
    };
    // por usina: perda evitável a menos (a UC que sai da usina continua consumindo em outro lugar,
    // então o sem crédito da usina sozinho não mede caixa; a economia de caixa fica no total)
    item.recuperavelRs = item.perdaAtualRs - item.perdaNovoRs;
    item.recuperavelAltRs = ma ? item.perdaAtualRs - item.perdaAltRs : null;
    item.acoes = acoesDaUsina(u, item, { cargaMin, perfMin, mesesSaldo, metodo: r.params?.metodo });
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
    // só das usinas abaixo da performance mínima: é o que se cobra da geradora
    aCobrarKwh: soma(itens.filter((x) => x.contratadaKwh > 0 && x.performance < perfMin), (x) => x.naoEntregueKwh),
    ucsTarifaCorrigida: soma(itens, (x) => x.ucsTarifaCorrigida),
    ...caixaPorConcessao(itens, linhas, refs, proj, alt ? projAlt : null),
  };
  total.recuperavelRs = total.semCreditoAtualRs - total.semCreditoNovoRs;
  total.recuperavelAltRs = alt ? total.semCreditoAtualRs - total.semCreditoAltRs : null;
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
  // método melhor = o que deixa a empresa pagar menos à distribuidora (consumo sem crédito)
  const metodoMelhor = alt && total.semCreditoAltRs != null && total.semCreditoAltRs < total.semCreditoNovoRs - 0.005 * Math.max(1, total.semCreditoNovoRs)
    ? alt.params?.metodo || null
    : null;
  return { itens, total, concentracao, tarifaReferencia, metodoMelhor };
}

const fmtPct = (x) => `${Math.round(x * 100)}%`;
const fmtTarifa = (t) => `R$ ${(t || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtMwh = (k) => `${(k / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MWh`;

/** Ações da usina pelas regras do rateio (lista fechada), da mais importante para a menos. */
export function acoesDaUsina(u, it, { cargaMin = 0.9, perfMin = 0.8, mesesSaldo = 12, metodo = '' } = {}) {
  const out = [];
  if (u.contratadaKwhMes > 0 && u.performance < perfMin)
    out.push({ regra: 'performance', texto: `Performance ${fmtPct(u.performance)} < ${fmtPct(perfMin)}: carga limitada a ${fmtPct(cargaMin)} e UCs sem saldo liberadas; cobrar da geradora ${fmtMwh(it.naoEntregueKwh)}/mês não entregues.` });
  if (u.contratadaKwhMes > 0 && u.cargaNova < cargaMin - 0.0005) // tolerância do motor (TOL_CARGA)
    out.push({ regra: 'carga', texto: `Carga ${fmtPct(u.cargaNova)} < ${fmtPct(cargaMin)}: receber UCs sem saldo de outras usinas da empresa da mesma concessão ou da base de faturas.` });
  if (it.saldoOciosoKwh > 1)
    out.push({ regra: 'saldo', texto: `${fmtMwh(it.saldoOciosoKwh)} de saldo acima de ${mesesSaldo} meses de consumo: zerar essas UCs para consumirem o próprio saldo.` });
  if (it.injetadaKwh > 0 && it.sobraNovoKwh > 0.05 * it.injetadaKwh)
    out.push({ regra: 'sobra', texto: `Ainda sobram ${fmtMwh(it.sobraNovoKwh)}/mês de crédito no novo rateio: incluir UCs sem saldo (base de faturas do mês).` });
  if (it.descobertoNovoKwh > 0.05 * Math.max(1, u.compensavelNovoKwh || 0))
    out.push({ regra: 'descoberto', texto: `${fmtMwh(it.descobertoNovoKwh)}/mês de consumo sem crédito: ${metodo === 'classico' ? 'usar o método personalizado ou ' : ''}liberar UCs para outra usina da concessão.` });
  if (!it.distribuidora)
    out.push({ regra: 'cadastro', texto: 'Sem distribuidora na base: a usina fica fora de transferências; corrigir o cadastro.' });
  if (it.ucsTarifaCorrigida > 0)
    out.push({ regra: 'dados', texto: `${it.ucsTarifaCorrigida} UC${it.ucsTarifaCorrigida > 1 ? 's' : ''} com tarifa implausível na base (média da base ${fmtTarifa(it.tarifabase)}/kWh): no cálculo usamos a mediana da distribuidora; conferir as faturas.` });
  if (u.injetadaProxy)
    out.push({ regra: 'dados', texto: 'Injetada estimada pela gerada (sem fatura da usina): conferir na base.' });
  return out;
}
