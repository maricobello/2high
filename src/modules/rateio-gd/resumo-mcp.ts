/**
 * Resumos do rateio para o servidor MCP (Claude): respostas compactas e com números
 * arredondados, para caberem no contexto sem perder o que importa para decidir.
 * Funções puras sobre o resultado do motor (Rust/wasm) e a curva de usinas agressoras.
 */
import { curvaAgressoras } from "../../../public/rateio-gd/agressoras.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- o resultado do motor vem em JSON */
type Res = any;

const r0 = (x: unknown) => Math.round(Number(x) || 0);
const r1 = (x: unknown) => Math.round((Number(x) || 0) * 10) / 10;
const pct = (x: unknown) => Math.round((Number(x) || 0) * 1000) / 10; // fração → % com 1 casa

export function resumoKpis(k: Record<string, number> | undefined) {
  const o: Record<string, number> = {};
  for (const [n, v] of Object.entries(k ?? {})) if (typeof v === "number") o[n] = /^(carga|eficiencia|performance)/i.test(n) ? pct(v) : r1(v); // frações → %; contagens (usinasAbaixoCarga…) ficam como estão
  return o;
}

/**
 * Selo da injeção: quantos meses do período têm a fatura da própria usina lida na base. Só "validada"
 * quando todos têm; "parcial" mostra quantos; sem nenhuma, a injeção é estimada (não validada).
 */
export function seloInjecao(f: { meses: number; periodo: number } | undefined) {
  if (!f) return null;
  if (!f.meses) return { status: "sem_fatura" as const, texto: "sem fatura da usina: injeção estimada, não validada" };
  if (f.meses >= f.periodo) return { status: "validada" as const, texto: `validada pela fatura da usina em todos os ${f.periodo} meses` };
  return { status: "parcial" as const, texto: `fatura da usina em ${f.meses} de ${f.periodo} meses; média só dos meses com fatura` };
}

/** Visão da competência: indicadores, validação, usinas e comparação entre os dois métodos. */
export function resumoRateio(r: Res, alt: Res | null, opcoes: { maxUsinas?: number; faturaUsina?: Map<string, { meses: number; periodo: number }> } = {}) {
  const validacoes = (r?.validacoes ?? []) as { severidade: string; codigo: string; descricao: string }[];
  const usinas = ((r?.usinas ?? []) as Res[]).map((u) => ({
    id: u.id,
    nome: u.nome,
    distribuidora: u.distribuidora || "(sem distribuidora)",
    performance_pct: pct(u.performance),
    carga_atual_pct: pct(u.cargaAtual),
    carga_nova_pct: pct(u.cargaNova),
    contratada_kwh_mes: r0(u.contratadaKwhMes),
    injetada_media_kwh: r0(u.injetadaMediaKwh),
    injetada_estimada: !!u.injetadaProxy,
    ...(opcoes.faturaUsina ? { injecao_validada: seloInjecao(opcoes.faturaUsina.get(String(u.id))) } : {}),
    ucs_atual: u.ucsAtual,
    ucs_novo: u.ucsNovo,
    incluidas: u.incluidas,
    zeradas: u.zeradas,
    liberadas: u.liberadas,
    soma_pct_novo: r1(u.somaPctNovo),
    meses_para_zerar: u.mesesParaZerar ?? null,
    horizonte_meses: u.horizonteMeses,
    proximo_rateio: u.proximoRateio,
    alertas: (u.alertas ?? []).slice(0, 5),
  }));
  const max = opcoes.maxUsinas ?? 200;
  return {
    competencia: r?.competencia,
    metodo: r?.params?.metodo,
    indicadores: resumoKpis(r?.kpis),
    outro_metodo: alt ? { metodo: alt.params?.metodo, indicadores: resumoKpis(alt.kpis) } : null,
    validacao: {
      erros: validacoes.filter((v) => v.severidade === "erro").length,
      alertas: validacoes.filter((v) => v.severidade === "alerta").length,
      ok: validacoes.filter((v) => v.severidade === "ok").length,
      itens: validacoes.slice(0, 30),
    },
    ...(opcoes.faturaUsina
      ? {
          injecao_por_fatura: (() => {
            const st = usinas.map((u: Res) => u.injecao_validada?.status);
            return { validadas: st.filter((x) => x === "validada").length, parciais: st.filter((x) => x === "parcial").length, sem_fatura: st.filter((x) => x === "sem_fatura").length };
          })(),
        }
      : {}),
    total_usinas: usinas.length,
    usinas: usinas.slice(0, max),
    usinas_omitidas: Math.max(0, usinas.length - max),
    concessoes: ((r?.concessoes ?? []) as Res[]).map((c) => ({
      distribuidora: c.distribuidora,
      usinas: c.usinas,
      carga_atual_pct: pct(c.cargaAtual),
      carga_nova_pct: pct(c.cargaNova),
      saldo_atual_kwh: r0(c.saldoAtualKwh),
      saldo_abertura_novo_kwh: r0(c.saldoAberturaNovoKwh),
      liberadas_sem_destino: c.liberadasSemDestino,
    })),
  };
}

/** Curva ABC das usinas que mais custam à empresa (crédito parado + consumo sem crédito) e ações pelas regras. */
export function resumoAgressoras(r: Res, alt: Res | null, top = 20) {
  const c = curvaAgressoras(r, alt);
  return {
    competencia: r?.competencia,
    metodo: r?.params?.metodo,
    total: {
      perda_evitavel_hoje_rs_mes: r0(c.total.perdaAtualRs),
      perda_evitavel_novo_rateio_rs_mes: r0(c.total.perdaNovoRs),
      economia_novo_rateio_rs_mes: r0(c.total.recuperavelRs),
      // média mensal da projeção; × horizonte = total projetado (não extrapolar para 12 meses: parte vem de saldo acumulado, que acaba)
      economia_novo_rateio_rs_no_horizonte: r0(c.total.recuperavelRs * (r?.params?.horizonteMeses ?? 6)),
      consumo_sem_credito_hoje_rs_mes: r0(c.total.semCreditoAtualRs),
      consumo_sem_credito_novo_rs_mes: r0(c.total.semCreditoNovoRs),
      falta_de_geracao_kwh_mes: r0(c.total.faltaGeracaoAtualKwh),
      credito_parado_hoje_rs_mes: r0(c.total.creditoParadoAtualRs),
      saldo_ocioso_kwh: r0(c.total.saldoOciosoKwh),
      saldo_ocioso_rs: r0(c.total.saldoOciosoRs),
      nao_entregue_pela_geradora_kwh_mes: r0(c.total.naoEntregueKwh),
      ucs_com_tarifa_corrigida: c.total.ucsTarifaCorrigida,
    },
    concentracao: { usinas_classe_a: c.concentracao.usinasA, fracao_usinas_pct: pct(c.concentracao.fracaoUsinas), fracao_perda_pct: pct(c.concentracao.fracaoPerda) },
    metodo_que_perde_menos: c.metodoMelhor,
    tarifa_referencia_rs_kwh: Math.round(c.tarifaReferencia * 1000) / 1000,
    usinas: c.itens.slice(0, top).map((it: Res) => ({
      id: it.id,
      nome: it.nome,
      distribuidora: it.distribuidora || "(sem distribuidora)",
      classe: it.classe,
      participacao_pct: pct(it.participacao),
      acumulado_pct: pct(it.acumulado),
      performance_pct: pct(it.performance),
      carga_atual_pct: pct(it.cargaAtual),
      carga_nova_pct: pct(it.cargaNova),
      perda_evitavel_hoje_rs_mes: r0(it.perdaAtualRs),
      perda_evitavel_nova_rs_mes: r0(it.perdaNovoRs),
      reducao_perda_evitavel_rs_mes: r0(it.recuperavelRs),
      falta_de_geracao_kwh_mes: r0(it.faltaGeracaoAtualKwh),
      credito_parado_kwh_mes: r0(it.sobraAtualKwh),
      sem_credito_kwh_mes: r0(it.descobertoAtualKwh),
      saldo_ocioso_kwh: r0(it.saldoOciosoKwh),
      tarifa_rs_kwh: Math.round(it.tarifa * 1000) / 1000,
      tarifa_estimada: it.tarifaEstimada,
      ...(it.ucsTarifaCorrigida ? { ucs_tarifa_corrigida: it.ucsTarifaCorrigida, tarifa_media_base_rs_kwh: Math.round(it.tarifabase * 1000) / 1000 } : {}),
      acoes: it.acoes.map((a: Res) => a.texto),
    })),
    total_usinas: c.itens.length,
    metodologia:
      "Perda evitável = consumo pago à distribuidora no mês em que sobrou crédito na mesma usina (o menor dos dois) × tarifa média das UCs, média mensal da projeção de 6 meses: é o que o rateio resolve. Economia = consumo sem crédito a menos com o novo rateio × tarifa, medido na concessão inteira (a UC zerada ou liberada continua consumindo, então não conta como economia); por usina, a redução é a perda evitável a menos. Consumo sem crédito acima da sobra é falta de geração (cobrar a geradora/buscar mais GD) e o crédito que sobra vira saldo da empresa; nenhum dos dois entra na perda. Classe A = usinas que somam até 80% da perda; B até 95%; C o resto. Ações pelas regras do rateio: performance < 80% limita a carga a 90%; carga < 90% recebe UCs sem saldo da mesma concessão; saldo > 12 meses zera a UC; UC em 2 usinas fica em uma só. Tarifa: UC com R$/kWh fora de R$ 0,10–2,50 ou a mais de 3× da mediana da distribuidora usa a mediana da distribuidora (só no cálculo; a base não é alterado).",
  };
}

/** Uma usina: números, UCs (ação e motivo) e a posição na curva de agressoras. */
export function detalheUsina(r: Res, alt: Res | null, id: string, maxUcs = 300) {
  const u = ((r?.usinas ?? []) as Res[]).find((x) => String(x.id) === String(id));
  if (!u) return null;
  const linhas = ((r?.linhas ?? []) as Res[]).filter((l) => String(l.usinaId) === String(id));
  const curva = curvaAgressoras(r, alt);
  const it = curva.itens.find((x: Res) => String(x.id) === String(id));
  const ucs = linhas
    .sort((a, b) => (b.pctNovo || 0) - (a.pctNovo || 0) || (b.pctAtual || 0) - (a.pctAtual || 0))
    .map((l) => ({
      instalacao: l.instalacao,
      apelido: l.apelido,
      acao: l.acao,
      motivo: l.motivoTexto || l.motivo,
      pct_atual: Math.round((l.pctAtual || 0) * 100) / 100,
      pct_novo: Math.round((l.pctNovo || 0) * 100) / 100,
      saldo_kwh: r0(l.saldoKwh),
      compensavel_kwh_mes: r0(l.compensavelKwhMes),
      meses_de_saldo: r1(l.mesesSaldo),
    }));
  const conta = (a: string) => ucs.filter((x) => x.acao === a).length;
  return {
    usina: resumoRateio({ ...r, usinas: [u], validacoes: [], concessoes: [] }, null).usinas[0],
    periodo_media: u.periodoMedia,
    acoes: { incluir: conta("Incluir"), manter: conta("Manter"), zerar: conta("Zerar") },
    agressora: it ? { classe: it.classe, perda_evitavel_hoje_rs_mes: r0(it.perdaAtualRs), perda_evitavel_nova_rs_mes: r0(it.perdaNovoRs), reducao_perda_evitavel_rs_mes: r0(it.recuperavelRs), acoes: it.acoes.map((a: Res) => a.texto) } : null,
    validacoes: ((r?.validacoes ?? []) as Res[]).filter((v) => String(v.usinaId ?? "") === String(id) || (v.descricao ?? "").includes(u.nome)).slice(0, 20),
    total_ucs: ucs.length,
    ucs: ucs.slice(0, maxUcs),
    ucs_omitidas: Math.max(0, ucs.length - maxUcs),
  };
}
