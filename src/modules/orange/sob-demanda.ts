import "server-only";
/**
 * Rateio sob demanda de uma usina: busca no Orange as UCs do rateio, o Relatório Gerencial e o
 * bloco Energia (Gestão de Usinas), roda o otimizador e devolve o resumo e as planilhas.
 * Não grava nada no banco.
 */
import {
  ganhoComConsumo,
  mudancasDoRateio,
  rateioAutomatico,
  usinaDasPlanilhas,
  type MudancaUc,
  type ResumoRateioAuto,
} from "@/modules/rateio/automatico";
import { redigirParecerRateio } from "@/modules/llm/tasks/rateio";
import { montarResumo, parecerPadrao, type ResumoParecer } from "@/modules/rateio/parecer";
import { lerXlsx } from "@/modules/rateio/xlsx";
import type { ClienteOrange } from "./cliente";
import type { RateioGuardado } from "./historico-rateios";
import type { CabecalhoAnalise } from "@/modules/rateio/types";
import { emParalelo } from "./coleta";
import { gravarCaptura } from "./banco";
import {
  compensadaDoPainel,
  type FiltroGestao,
  type GerencialUsina,
  type UcRateio,
  type UsinaGd,
  filtroGestao,
  gerencialDaUsina,
  listarUsinas,
  painelDaUsina,
  numeroOrange,
  periodoAnalise,
  periodoDoPainel,
  unidadeRateioDoMes,
  planilhaGerencial,
  planilhaUcs,
  ucsDoRateio,
  ultimoRelatorioAprovado,
} from "./gd";

export type RespostaRateio =
  | { ok: false; erro: string }
  | {
      ok: true;
      usina: string;
      competencia: string;
      resumo: ResumoRateioAuto;
      /** Parecer técnico (IA com guarda de números; texto padrão se a IA falhar). */
      parecer: { texto: string; fonte: "llm" | "template" };
      /** UCs que mudam, das maiores mudanças para as menores (todas as que saem entram). */
      mudancas: MudancaUc[];
      /** "Quanto nós economizou": totais do Relatório Gerencial aprovado da base. */
      economia: EconomiaBase | null;
      /** Quanto o rateio anterior desta usina bateu: previsto × compensado no Orange depois da base dele. */
      acompanhamento: AcompanhamentoRateio | null;
      /** Consumo de cada mês do período: o usado (Unidade Rateio GD ou Relatório Gerencial) e os totais da página Unidade Rateio GD. */
      consumoCompetencias: { competencia: string; relatorioKwh: number | null; unidadeRateio: Record<string, number> | null; fonte: "unidadeRateio" | "relatorio" | null; kwh: number | null }[];
      /** Cabeçalho da análise (período, contratada, gerada, injetada e meses de cada linha). */
      periodo: Omit<CabecalhoAnalise, "consumo"> | null;
      avisos: string[];
      arquivos: {
        nome: string;
        base64: string;
        tipo: "rateio" | "ucs" | "relatorio";
      }[];
    };

export interface EconomiaBase {
  competencia: string;
  /** false = não havia versão aprovada: totais da versão atual do relatório. */
  aprovado: boolean;
  /** "tim": custo cativo − fatura recebida − custos da GD (modelos 40 a 43); "padrao": economia do Orange UC a UC. */
  modelo: "tim" | "padrao";
  consumoKwh: number;
  compensadoKwh: number;
  custoCativoRs: number;
  faturaRecebidaRs: number;
  custoGdRs: number;
  economiaRs: number;
  /** Total de cada coluna do relatório (nome da tela), para conferir com a linha TOTAL do Orange. */
  colunas: { nome: string; campo: string; total: number }[];
}

export interface AcompanhamentoRateio {
  /** Base e data do rateio anterior. */
  base: string;
  em: string;
  previstoMesKwh: number;
  /** Compensação por mês prevista se nada mudasse (rateio atual daquela época). */
  semMudancaMesKwh: number | null;
  /** Meses depois da base com energia compensada no Orange (bloco Energia). */
  meses: { comp: string; kwh: number }[];
  realizadoMesKwh: number | null;
  /** Realizado ÷ previsto, %. */
  aderenciaPct: number | null;
}

/** Previsto de um rateio guardado × compensado no Orange (bloco Energia) nos meses depois da base dele, até `ate`. */
export function compararComOrange(ant: RateioGuardado, painel: Record<string, number | string> | undefined, ate: string): AcompanhamentoRateio {
  const meses = compensadaDoPainel(painel).filter((m) => m.comp > ant.competencia && m.comp <= ate);
  const realizado = meses.length ? Math.round(meses.reduce((a, m) => a + m.kwh, 0) / meses.length) : null;
  const previsto = ant.compensadoMesPropostoKwh ?? 0;
  return {
    base: ant.competencia,
    em: ant.em,
    previstoMesKwh: previsto,
    semMudancaMesKwh: ant.compensadoMesAtualKwh ?? null,
    meses,
    realizadoMesKwh: realizado,
    aderenciaPct: realizado != null && previsto > 0 ? Math.round((realizado / previsto) * 1000) / 10 : null,
  };
}

/** Rateio guardado mais recente da usina com previsão (opcionalmente só os de base anterior a `antesDe`). */
export function ultimoComPrevisao(lista: RateioGuardado[], usinaId: number, antesDe?: string): RateioGuardado | undefined {
  return lista
    .filter((h) => h.usinaId === usinaId && (antesDe == null || h.competencia < antesDe) && (h.compensadoMesPropostoKwh ?? 0) > 0)
    .sort((a, b) => b.competencia.localeCompare(a.competencia) || b.em.localeCompare(a.em))[0];
}

/** Previsto do rateio anterior × compensado no Orange nos meses depois da base dele. */
export function acompanharAnterior(anteriores: RateioGuardado[], usinaId: number, competencia: string, painel: Record<string, number | string> | undefined): AcompanhamentoRateio | null {
  const ant = ultimoComPrevisao(anteriores, usinaId, competencia);
  return ant ? compararComOrange(ant, painel, competencia) : null;
}

/** Totais em R$ do Relatório Gerencial ("quanto nós economizou"). */
export function economiaDoGerencial(ger: Pick<GerencialUsina, "status" | "competencia" | "totais" | "regras" | "somas">, aprovado: boolean): EconomiaBase | null {
  if (ger.status !== "ok" || !ger.totais.ucs) return null;
  const r0 = (n: number) => Math.round(n);
  return {
    competencia: ger.competencia,
    aprovado,
    modelo: (ger.regras ?? []).some((x) => x >= 40 && x <= 43) ? "tim" : "padrao",
    consumoKwh: r0(ger.totais.consumoKwh),
    compensadoKwh: r0(ger.totais.compensadoKwh),
    custoCativoRs: r0(ger.totais.custoCativoRs),
    faturaRecebidaRs: r0(ger.totais.faturaRecebidaRs),
    custoGdRs: r0(ger.totais.custoGdRs),
    economiaRs: r0(ger.totais.economiaRs),
    colunas: colunasDoRelatorio(ger.somas),
  };
}

/** Colunas em R$ e kWh do relatório, com o nome da tela do Orange, para conferir com a linha TOTAL. */
const COLUNAS: [string, string][] = [
  ["NrEnergiaTotalConsumida", "Consumo (kWh)"],
  ["NrEnergiaCompensada", "Energia compensada (kWh)"],
  ["NrSaldoMensal", "Saldo (kWh)"],
  ["NrFaturaSimulada", "Fatura simulada (R$)"],
  ["NrFaturaUsina", "Demanda / fatura da usina (R$)"],
  ["Locacao", "Arrendamento (R$)"],
  ["OperacaoManutencao", "O&M (R$)"],
  ["AluguelTerreno", "Aluguel do terreno (R$)"],
  ["NrValorConsumoMinimo", "Consumo mínimo (R$)"],
  ["NrFaturaRecebida", "Fatura recebida (R$)"],
  ["Nr_DespesaTotal_Final", "Despesa total GD (R$)"],
  ["NrEconomiaUC", "Economia da UC (R$)"],
];
function colunasDoRelatorio(somas: Record<string, number> | undefined): { nome: string; campo: string; total: number }[] {
  if (!somas) return [];
  return COLUNAS.filter(([k]) => somas[k] != null && somas[k] !== 0).map(([k, nome]) => ({ nome, campo: k, total: Math.round(somas[k] * 100) / 100 }));
}

const nomeArq = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w.-]+/g, "_")
    .slice(0, 80);
const buf = (b: Buffer) => new Uint8Array(b).buffer;
const json = (x: RespostaRateio) => x;

/** Tempo total do rateio sob demanda (a rota tem 60 s; o resto fica para guardar no banco e responder). */
const ORCAMENTO_MS = 48_000;

/** Parecer da IA dentro do prazo; sem tempo, falha ou demora, vale o texto padrão (os números são os mesmos). */
export async function parecerNoPrazo(resumo: ResumoParecer, prazoMs: number): Promise<{ texto: string; fonte: "llm" | "template" }> {
  const padrao = { texto: parecerPadrao(resumo), fonte: "template" as const };
  if (prazoMs < 1500) return padrao;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      redigirParecerRateio(resumo).then((p) => (p.fonte === "llm" ? { texto: p.texto, fonte: "llm" as const } : padrao)),
      new Promise<typeof padrao>((ok) => {
        timer = setTimeout(() => ok(padrao), prazoMs);
      }),
    ]);
  } catch {
    return padrao;
  } finally {
    clearTimeout(timer);
  }
}

const digitos = (s: string) => s.replace(/\D/g, "");

export interface CreditoOutras {
  /** Outras usinas da mesma distribuidora conferidas. */
  verificadas: number;
  usinas: { id: number; nome: string; injecaoMesKwh: number | null; ucsEmComum: number }[];
  /** Crédito por mês (kWh) que cada UC (instalação só com dígitos) recebe das outras usinas. */
  porInstalacao: Map<string, number>;
  ucsEmComum: number;
  kwhMes: number;
  semInjecao: number;
}

/**
 * UCs da usina que também aparecem, com percentual, no rateio de outras usinas da mesma
 * distribuidora, e o crédito que recebem de lá (percentual × injeção média de cada usina).
 */
export async function creditoDeOutrasUsinas(c: ClienteOrange, u: UsinaGd, todas: UsinaGd[], ucs: UcRateio[], competencia: string, inicio12: string, filtroP: Promise<FiltroGestao>): Promise<CreditoOutras | null> {
  const mesmas = todas.filter((x) => x.id !== u.id && x.distribuidora && x.distribuidora === u.distribuidora).slice(0, 80);
  if (!mesmas.length) return null;
  const minhas = new Set(ucs.map((x) => digitos(x.instalacao)));
  const emComum = (await ucsDoRateio(c, mesmas, competencia)).filter((x) => x.usinaId !== u.id && x.pct > 0 && minhas.has(digitos(x.instalacao)));
  const base: CreditoOutras = { verificadas: mesmas.length, usinas: [], porInstalacao: new Map(), ucsEmComum: 0, kwhMes: 0, semInjecao: 0 };
  if (!emComum.length) return base;
  const porUsina = new Map<number, UcRateio[]>();
  for (const x of emComum) porUsina.set(x.usinaId, [...(porUsina.get(x.usinaId) ?? []), x]);
  // as que mais compartilham primeiro; no máximo 8 painéis (tempo da função)
  const ids = [...porUsina.keys()].sort((a, b) => porUsina.get(b)!.length - porUsina.get(a)!.length).slice(0, 8);
  const filtro = await filtroP;
  const injecao = new Map<number, number | null>();
  await emParalelo(ids, 4, Date.now() + 15_000, async (id) => {
    const outra = todas.find((x) => x.id === id);
    try {
      const per = outra ? periodoDoPainel(await painelDaUsina(c, outra, inicio12, competencia, filtro)) : null;
      injecao.set(id, per && per.meses > 0 ? per.injetada / per.meses : null);
    } catch {
      injecao.set(id, null);
    }
  });
  const ucsComuns = new Set<string>();
  for (const x of emComum) {
    const e = injecao.get(x.usinaId);
    ucsComuns.add(digitos(x.instalacao));
    if (e == null) continue;
    const k = digitos(x.instalacao);
    base.porInstalacao.set(k, (base.porInstalacao.get(k) ?? 0) + (x.pct / 100) * e);
  }
  base.usinas = [...porUsina.entries()].map(([id, l]) => ({ id, nome: todas.find((x) => x.id === id)?.nome ?? String(id), injecaoMesKwh: injecao.get(id) ?? null, ucsEmComum: l.length }));
  base.ucsEmComum = ucsComuns.size;
  base.kwhMes = [...base.porInstalacao.values()].reduce((a, b) => a + b, 0);
  base.semInjecao = base.usinas.filter((x) => x.injecaoMesKwh == null).length;
  return base;
}

export async function rateioSobDemanda(
  c: ClienteOrange,
  usinaId: number,
  pedida?: string,
  anteriores: RateioGuardado[] = [],
): Promise<RespostaRateio> {
  const t0 = Date.now();
  const todasUsinas = await listarUsinas(c);
  const u = todasUsinas.find((x) => x.id === usinaId);
  if (!u)
    return json({
      ok: false,
      erro: "Usina não encontrada no Orange para este usuário.",
    });

  const avisos: string[] = [];
  // base: o último Relatório Gerencial aprovado da usina (ou a competência pedida)
  const hoje = new Date();
  const anterior = new Date(
    Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - 1, 1),
  );
  const ate = `${anterior.getUTCFullYear()}-${String(anterior.getUTCMonth() + 1).padStart(2, "0")}`;
  const aprovado = pedida
    ? await gerencialDaUsina(c, u, pedida, { soAprovado: true })
    : await ultimoRelatorioAprovado(c, u, ate);
  const competencia =
    aprovado?.status === "ok" ? aprovado.competencia : (pedida ?? ate);
  if (aprovado?.status === "ok" && aprovado.versao)
    avisos.unshift(
      `Base: Relatório Gerencial aprovado de ${competencia.slice(5)}/${competencia.slice(0, 4)}${aprovado.versao.aprovadoEm ? ` (aprovado em ${aprovado.versao.aprovadoEm}${aprovado.versao.aprovadoPor ? ` por ${aprovado.versao.aprovadoPor}` : ""})` : ""}.`,
    );
  else
    avisos.unshift(
      `Nenhum Relatório Gerencial aprovado ${pedida ? `em ${pedida.slice(5)}/${pedida.slice(0, 4)}` : "nos últimos 6 meses"}: usada a versão atual de ${competencia.slice(5)}/${competencia.slice(0, 4)}.`,
    );
  const ucs = (await ucsDoRateio(c, [u], competencia)).filter(
    (x) => x.usinaId === u.id,
  );
  if (!ucs.length)
    return json({
      ok: false,
      erro: `O Orange não tem UCs no rateio da ${u.nome} em ${competencia.slice(5)}/${competencia.slice(0, 4)}.`,
    });

  const [ano, mes] = competencia.split("-").map(Number);
  const ini = new Date(Date.UTC(ano, mes - 12, 1));
  const inicio12 = `${ini.getUTCFullYear()}-${String(ini.getUTCMonth() + 1).padStart(2, "0")}`;
  const falhaOutras: { erro: string | null } = { erro: null };
  const filtroP = filtroGestao(c);
  filtroP.catch(() => {});
  const [ger, painel, outras] = await Promise.all([
    (aprovado?.status === "ok"
      ? Promise.resolve(aprovado)
      : gerencialDaUsina(c, u, competencia)
    ).catch((e) => {
      avisos.push(
        `Relatório Gerencial: ${e instanceof Error ? e.message : "falha"}`,
      );
      return null;
    }),
    filtroP
      .then((f) => painelDaUsina(c, u, inicio12, competencia, f))
      .catch((e) => {
        avisos.push(
          `Gestão de Usinas: ${e instanceof Error ? e.message : "falha"}`,
        );
        return undefined;
      }),
    // UCs desta usina que também estão no rateio de outras usinas da mesma distribuidora (só consulta)
    creditoDeOutrasUsinas(c, u, todasUsinas, ucs, competencia, inicio12, filtroP).catch((e: unknown) => {
      falhaOutras.erro = e instanceof Error ? e.message : "falha";
      return null;
    }),
  ]);
  if (ger?.status === "nao_processado")
    avisos.push(
      `Relatório Gerencial de ${competencia.slice(5)}/${competencia.slice(0, 4)} ainda não processado no Orange: consumo estimado pelas UCs.`,
    );

  const per = periodoDoPainel(painel);
  const pa = periodoAnalise(painel, competencia);
  if (!per || !pa)
    return json({
      ok: false,
      erro: "O Orange não tem injeção registrada dessa usina nos últimos 12 meses (bloco Energia da Gestão de Usinas).",
    });

  // padrão da "Análise de Rateios" (11/26): geração do período inteiro e consumo de TODOS os meses
  // do período (soma ÷ meses com consumo). Consumo do mês = "Energia Total Consumida" da página
  // Unidade Rateio GD; só onde ela não vem, o consumo do Relatório Gerencial daquele mês
  const mesAntes = (comp: string, n: number) => {
    const [a, m] = comp.split("-").map(Number);
    const d = new Date(Date.UTC(a, m - 1 - n, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  const mesesDoPeriodo = Array.from({ length: Math.min(12, pa.mesesPeriodo) }, (_, n) => mesAntes(competencia, n));
  const totaisUcs = new Map<string, Record<string, number> | null>();
  const ucsPorMes = new Map<string, UcRateio[]>([[competencia, ucs]]);
  const [geradaPeriodo] = await Promise.all([
    pa.inicio === inicio12
      ? Promise.resolve(numeroOrange(painel?.["serie:Geração realizada"]))
      : filtroP
          .then((f) => painelDaUsina(c, u, pa.inicio, competencia, f))
          .then((p) => numeroOrange(p["serie:Geração realizada"]))
          .catch(() => 0),
    emParalelo(mesesDoPeriodo, 4, t0 + 30_000, async (comp) => {
      const mesUr = await unidadeRateioDoMes(c, u, comp).catch(() => null);
      totaisUcs.set(comp, mesUr?.somas ?? null);
      if (mesUr?.ucs.length) ucsPorMes.set(comp, mesUr.ucs);
    }),
  ]);
  const consumoUr = (comp: string) => {
    const v = totaisUcs.get(comp)?.Nr_EnergiaTotalConsumida_Kwh;
    return v != null && v > 0 ? v : null;
  };
  // Relatório Gerencial: o da base (já lido) e, como reserva, o dos meses sem total na Unidade Rateio GD
  const relatorios = new Map<string, number | null>();
  const relatoriosLidos: { competencia: string; ger: GerencialUsina }[] = ger?.status === "ok" ? [{ competencia, ger }] : [];
  relatorios.set(competencia, ger?.status === "ok" && ger.totais.consumoKwh > 0 ? Math.round(ger.totais.consumoKwh * 100) / 100 : null);
  await emParalelo(
    mesesDoPeriodo.filter((comp) => comp !== competencia && consumoUr(comp) == null),
    3,
    t0 + 36_000,
    async (comp) => {
      const g = await gerencialDaUsina(c, u, comp, { soAprovado: true })
        .then((x) => (x.status === "ok" ? x : gerencialDaUsina(c, u, comp)))
        .catch(() => null);
      relatorios.set(comp, g?.status === "ok" && g.totais.consumoKwh > 0 ? Math.round(g.totais.consumoKwh * 100) / 100 : null);
      if (g?.status === "ok") relatoriosLidos.push({ competencia: comp, ger: g });
    },
  );
  const consumoCompetencias = mesesDoPeriodo.map((comp) => {
    const relatorioKwh = relatorios.get(comp) ?? null;
    const ur = consumoUr(comp);
    const fonte: "unidadeRateio" | "relatorio" | null = ur != null ? "unidadeRateio" : relatorioKwh != null ? "relatorio" : null;
    return { competencia: comp, relatorioKwh, unidadeRateio: totaisUcs.get(comp) ?? null, fonte, kwh: fonte === "unidadeRateio" ? ur : relatorioKwh };
  });
  const consumo = consumoCompetencias.filter((x) => x.kwh != null && x.kwh > 0).map((x) => ({ competencia: x.competencia, kwh: x.kwh! }));

  const arqUcs = await planilhaUcs(ucs);
  const abas = await lerXlsx(buf(arqUcs));
  const arqRel = ger?.linhas.length
    ? await planilhaGerencial(u.nome, competencia, ger.linhas)
    : null;
  if (arqRel) abas.push(...(await lerXlsx(buf(arqRel))));
  // a conta usa um número de meses (os da injeção): contratada e gerada entram pela média do período
  const porMesInj = (total: number) => (pa.mesesPeriodo > 0 ? (total / pa.mesesPeriodo) * pa.mesesInjetada : 0);
  const usina = usinaDasPlanilhas(abas, {
    nome: u.nome,
    distribuidora: u.distribuidora,
    inicio: pa.inicio,
    fim: competencia,
    meses: pa.mesesInjetada,
    contratadaPeriodo: porMesInj(pa.contratada),
    injetadaPeriodo: pa.injetada,
    geradaPeriodo: Math.max(porMesInj(geradaPeriodo), pa.injetada),
  });
  if (!usina)
    return json({
      ok: false,
      erro: "Não foi possível montar a usina com os dados do Orange.",
    });
  if (consumo.length) usina.consumoMensal = [...consumo].reverse().map((x) => ({ mes: x.competencia, kwh: x.kwh }));
  usina.cabecalhoAnalise = {
    inicio: `${pa.inicio}-01`,
    fim: `${competencia}-01`,
    mesesPeriodo: pa.mesesPeriodo,
    contratada: pa.contratada,
    gerada: geradaPeriodo,
    injetada: pa.injetada,
    mesesInjetada: pa.mesesInjetada,
    consumo,
    mesesConsumo: consumo.length,
  };
  if (pa.inicio < `${competencia.slice(0, 4)}-01`)
    avisos.push(`O ano de ${competencia.slice(0, 4)} ainda não tem injeção lida no Orange: período desde ${pa.inicio.slice(5)}/${pa.inicio.slice(0, 4)} (12 meses até a base).`);
  if (pa.mesesInjetada < pa.mesesPeriodo)
    avisos.push(
      `Injeção média com ${pa.mesesInjetada} de ${pa.mesesPeriodo} meses do período (${pa.inicio.slice(5)}/${pa.inicio.slice(0, 4)} a ${competencia.slice(5)}/${competencia.slice(0, 4)}): só esses têm a fatura da usina lida no Orange.`,
    );
  if (consumo.length < pa.mesesPeriodo)
    avisos.push(`Consumo médio das UCs com ${consumo.length} de ${pa.mesesPeriodo} meses do período: os demais não têm consumo no Orange.`);

  const { resumo, planilha, resultado, params } = await rateioAutomatico(usina);
  // parecer: só totais e apelidos vão para a IA; se demorar ou falhar, vale o texto padrão
  if (outras?.ucsEmComum) {
    const desc = ganhoComConsumo(usina, resultado, params, (l) => l.compensavelKwh - (outras.porInstalacao.get(digitos(l.instalacao)) ?? 0));
    const tarifa = resumo.tarifaMediaKwh;
    resumo.sensibilidade = {
      ganhoConservadorKwh: resumo.sensibilidade?.ganhoConservadorKwh ?? resumo.ganhoKwhAno,
      ganhoConservadorRs: resumo.sensibilidade?.ganhoConservadorRs ?? resumo.ganhoRsAno,
      ucsComCompensadoMaior: resumo.sensibilidade?.ucsComCompensadoMaior ?? 0,
      descontandoOutras: { ganhoKwh: desc, ganhoRs: tarifa != null ? Math.round(desc * tarifa) : null, ucs: outras.ucsEmComum, kwhMes: Math.round(outras.kwhMes), usinas: outras.usinas.map((x) => x.nome) },
    };
    resumo.qualidade.unshift({
      nivel: "atencao",
      titulo: `${outras.ucsEmComum} UC(s) também estão no rateio de outras usinas`,
      detalhe: `Elas recebem crédito também de ${outras.usinas.map((x) => x.nome).join(", ")}: cerca de ${Math.round(outras.kwhMes).toLocaleString("pt-BR")} kWh/mês (percentual × injeção média de cada usina${outras.semInjecao ? `; ${outras.semInjecao} usina(s) sem injeção lida ficaram de fora` : ""}). Descontando esse crédito do consumo delas, o ganho em 12 meses seria ${desc >= 0 ? "+" : ""}${desc.toLocaleString("pt-BR")} kWh.`,
    });
  } else if (outras && outras.verificadas > 0)
    resumo.qualidade.push({
      nivel: "info",
      titulo: "Nenhuma UC desta usina está no rateio de outra usina",
      detalhe: `Conferido nas ${outras.verificadas} outras usinas da ${u.distribuidora} visíveis no seu login do Orange, na mesma competência.`,
    });
  else
    // a conferência não aconteceu: deixa registrado o porquê (sem ela, crédito de outra usina passa despercebido)
    resumo.qualidade.push({
      nivel: "info",
      titulo: "UCs em outras usinas: não conferido",
      detalhe: falhaOutras.erro
        ? `A consulta às outras usinas falhou (${falhaOutras.erro.slice(0, 120)}).`
        : `Nenhuma outra usina com a distribuidora "${u.distribuidora || "sem nome"}" no seu login do Orange.`,
    });
  // o relatório traz saldo nas UCs mas a lista do rateio veio zerada: o saldo não chegou ao cálculo
  if (ger?.status === "ok" && ger.totais.saldoKwh > 0 && !usina.ucs.some((x) => x.saldoKwh > 0))
    resumo.qualidade.unshift({
      nivel: "atencao",
      titulo: "O Relatório Gerencial tem saldo, a lista do rateio não",
      detalhe: `As UCs somam ${Math.round(ger.totais.saldoKwh).toLocaleString("pt-BR")} kWh na coluna de saldo do relatório de ${competencia.slice(5)}/${competencia.slice(0, 4)}, mas a lista do rateio veio com saldo 0. O cálculo usou saldo 0; confira no Orange antes de aplicar.`,
    });
  const resumoParecer = montarResumo(usina, resultado, params);
  // os pontos de atenção dos dados entram no parecer (antes dos alertas do motor)
  resumoParecer.alertas = [...resumo.qualidade.filter((q) => q.nivel === "atencao").map((q) => q.titulo.slice(0, 200)), ...resumoParecer.alertas].slice(0, 12);
  // a IA só usa o tempo que sobrar do limite da função (busca no Orange + otimizador vêm antes)
  const parecer = await parecerNoPrazo(resumoParecer, Math.min(12_000, ORCAMENTO_MS - (Date.now() - t0)));
  const mudancas = mudancasDoRateio(resultado);
  const economia = ger ? economiaDoGerencial(ger, aprovado?.status === "ok" && Boolean(aprovado.versao)) : null;
  const acompanhamento = acompanharAnterior(anteriores, u.id, competencia, painel);
  // guarda no Supabase o que foi lido (usinas, energia, UCs com saldo e Relatório Gerencial por competência)
  const captura = await gravarCaptura({
    usinas: todasUsinas,
    energia: painel ? [{ usinaId: u.id, painel }] : [],
    rateios: [...ucsPorMes.entries()].map(([comp, lista]) => ({ usinaId: u.id, competencia: comp, ucs: lista })),
    relatorios: relatoriosLidos.map((r) => ({ usinaId: u.id, competencia: r.competencia, ger: r.ger })),
  }).catch((e: unknown) => ({ linhas: {}, falhas: [e instanceof Error ? e.message : "falha"] }));
  if (captura.falhas.length) avisos.push(`Banco: parte da leitura do Orange não foi guardada (${captura.falhas.join("; ").slice(0, 200)}).`);
  const base = nomeArq(u.nome);
  return json({
    ok: true,
    usina: u.nome,
    competencia,
    resumo,
    parecer,
    mudancas,
    economia,
    acompanhamento,
    consumoCompetencias,
    periodo: usina.cabecalhoAnalise
      ? {
          inicio: usina.cabecalhoAnalise.inicio,
          fim: usina.cabecalhoAnalise.fim,
          mesesPeriodo: usina.cabecalhoAnalise.mesesPeriodo,
          contratada: usina.cabecalhoAnalise.contratada,
          gerada: usina.cabecalhoAnalise.gerada,
          injetada: usina.cabecalhoAnalise.injetada,
          mesesInjetada: usina.cabecalhoAnalise.mesesInjetada,
          mesesConsumo: usina.cabecalhoAnalise.mesesConsumo,
        }
      : null,
    avisos: [...avisos, ...resumo.avisos],
    arquivos: [
      {
        nome: `Analise_Rateio_${base}_${competencia}.xlsx`,
        base64: planilha.toString("base64"),
        tipo: "rateio" as const,
      },
      {
        nome: `${base}_ucs_${competencia}.xlsx`,
        base64: arqUcs.toString("base64"),
        tipo: "ucs" as const,
      },
      ...(arqRel
        ? [
            {
              nome: `${base}_relatorio_${competencia}.xlsx`,
              base64: arqRel.toString("base64"),
              tipo: "relatorio" as const,
            },
          ]
        : []),
    ],
  });
}
