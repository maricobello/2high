/**
 * Rateio automático no servidor: o mesmo cálculo da tela do Rateio GD (otimizador HiGHS, regra do
 * contrato, refino), sem navegador. Recebe as planilhas que o robô do Orange baixou (UCs do rateio e
 * Relatório Gerencial) e os dados da usina (contratada, injetada, gerada, meses) e devolve o
 * resultado e a planilha modelo preenchida.
 */
import highsLoader from "highs";
import { cargaContrato } from "./contrato";
import { analisarProjeto, injecaoMensal } from "./engine";
import { importarSheets } from "./grid";
import { sugerirMaximoPlanilha } from "./otimo-cobertura";
import { interpretarSolucao, montarModelo, OPCOES_SOLVER } from "./otimizador";
import { preencherModelo } from "./planilha-modelo";
import { PARAMETROS_PADRAO, type Parametros, type ResultadoUsina, type Usina } from "./types";
import { tarifaPorSubgrupo, valorCompensado } from "./valor";
import type { Sheet } from "./grid";

export interface DadosUsinaAuto {
  nome: string;
  distribuidora: string;
  /** AAAA-MM */
  inicio: string;
  /** AAAA-MM */
  fim: string;
  meses: number;
  contratadaPeriodo: number;
  injetadaPeriodo: number;
  geradaPeriodo: number;
}

export interface ResumoRateioAuto {
  usina: string;
  ucs: number;
  metodo: string;
  status: string;
  compensadoAtualKwh: number;
  compensadoPropostoKwh: number;
  ganhoKwhAno: number;
  /** Compensação média por mês prevista com o rateio proposto e com o atual (para o acompanhamento). */
  compensadoMesPropostoKwh: number;
  compensadoMesAtualKwh: number;
  /** Ganho em R$ em 12 meses: kWh a mais × R$/kWh típico das UCs (coluna R$/kWh do Orange). */
  ganhoRsAno: number | null;
  /** R$/kWh típico das UCs (mediana), usado no ganho em R$. */
  tarifaMediaKwh: number | null;
  /** Energia consumida ÷ contratada (E9 da planilha), %. */
  cargaContratoPct: number | null;
  saldoFinalAtualKwh: number;
  saldoFinalPropostoKwh: number;
  /** O que o rateio proposto faz com cada UC. */
  acoes: { manter: number; aumentar: number; reduzir: number; retirar: number; incluir: number };
  /**
   * Linha de corte pelo saldo: meses de consumo que o saldo de créditos da UC cobre. UCs retiradas
   * têm saldo de pelo menos `retiradasAPartirDe` meses; as que ficam, no máximo `mantidasAte` meses.
   */
  corte: { retiradasAPartirDe: number | null; mantidasAte: number | null; retiradasSemConsumo: number };
  /** Metodologia da planilha modelo. */
  planilha: {
    /** D6: contratada por mês (Estimada do Orange ÷ meses). */
    contratadaMesKwh: number;
    /** D8: injeção média. */
    injecaoMesKwh: number;
    /** D9: consumida por mês. */
    consumidaMesKwh: number;
    /** D10: compensável das UCs. */
    compensavelMesKwh: number;
    /** D11: saldo de créditos. */
    saldoKwh: number;
    /** D12: quantidade ideal de consumo a ser agregado (meta de 90% da contratada). */
    agregarMesKwh: number;
    /** M8: máximo compensável ótimo para as fórmulas da planilha. */
    maximoCompensavel: number | null;
    /** Compensação em 12 meses com o rateio da coluna N (fórmulas da planilha) e esse M8. */
    compensadoPlanilhaKwh: number | null;
    /** UCs em que o M8 atua (saldo × 30% > compensável). */
    ucsAfetadasM8: number;
  };
  avisos: string[];
}

export interface MudancaUc {
  apelido: string;
  instalacao: string;
  acao: string;
  pctAtual: number;
  pctProposto: number;
  saldoKwh: number;
  compensavelKwh: number;
}

/** UCs que mudam no rateio proposto: as que saem primeiro, depois as maiores mudanças de %. */
export function mudancasDoRateio(r: ResultadoUsina, limite = 60): MudancaUc[] {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return r.linhas
    .filter((l) => l.acao !== "manter")
    .sort((a, b) => Number(b.acao === "retirar") - Number(a.acao === "retirar") || Math.abs(b.pctProposto - b.pctAtual) - Math.abs(a.pctProposto - a.pctAtual))
    .slice(0, limite)
    .map((l) => ({ apelido: l.apelido, instalacao: l.instalacao, acao: l.acao, pctAtual: r2(l.pctAtual), pctProposto: r2(l.pctProposto), saldoKwh: Math.round(l.saldoKwh), compensavelKwh: Math.round(l.compensavelKwh) }));
}

let highs: ReturnType<typeof highsLoader> | null = null;

const fimDoMes = (aaaamm: string) => {
  const [a, m] = aaaamm.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};

/** Monta a usina a partir das planilhas do robô (UCs + Relatório Gerencial) e dos dados do período. */
export function usinaDasPlanilhas(sheets: Sheet[], d: DadosUsinaAuto): Usina | null {
  const imp = importarSheets(sheets);
  const comSaldo = imp.usinas.find((u) => u.ucs.length && u.fonteUcs !== "relatorio");
  const rel = imp.usinas.find((u) => u.fonteUcs === "relatorio");
  const u = comSaldo ?? rel;
  if (!u) return null;
  return {
    ...u,
    nome: d.nome || u.nome,
    distribuidora: d.distribuidora || u.distribuidora,
    periodoInicio: `${d.inicio}-01`,
    periodoFim: fimDoMes(d.fim),
    meses: d.meses,
    energiaContratadaPeriodo: d.contratadaPeriodo,
    energiaInjetadaPeriodo: d.injetadaPeriodo,
    energiaGeradaPeriodo: d.geradaPeriodo,
    consumoMensal: [...(u.consumoMensal ?? []), ...(rel && rel !== u ? rel.consumoMensal : [])],
  };
}

/** Roda o rateio otimizado de uma usina, como a tela faz, e gera a planilha modelo. */
export async function rateioAutomatico(u: Usina, params: Partial<Parametros> = {}): Promise<{ resultado: ResultadoUsina; resumo: ResumoRateioAuto; planilha: Buffer; params: Parametros }> {
  const p: Parametros = { ...PARAMETROS_PADRAO, incluirNovasUcs: false, ...params };
  const avisos: string[] = [];
  if (injecaoMensal(u) <= 0) throw new Error("sem energia injetada da usina no período");
  const base = analisarProjeto([u], [], p);
  let resultado = base.usinas[0];
  let status = "proporcional";
  const modelo = montarModelo([u], base.candidatas, p);
  if (modelo.mapa.length) {
    highs ??= highsLoader();
    const h = await highs;
    const t0 = Date.now();
    const sol = h.solve(modelo.lp, OPCOES_SOLVER as never);
    const otim = interpretarSolucao(modelo, sol.Status, sol.ObjectiveValue, sol.Columns as never, Date.now() - t0);
    resultado = analisarProjeto([u], [], p, otim).usinas[0];
    status = String(sol.Status);
  }
  for (const v of resultado.validacoes ?? []) if (!v.ok && v.nivel === "erro") avisos.push(`${v.titulo}: ${v.detalhe}`);
  const blob = await preencherModelo(u, resultado, [], p);
  const planilha = Buffer.from(await blob.arrayBuffer());
  const carga = cargaContrato(u, p.metaContrato);
  const acoes = { manter: 0, aumentar: 0, reduzir: 0, retirar: 0, incluir: 0 };
  for (const l of resultado.linhas) acoes[l.acao]++;
  const mesesSaldo = (l: { saldoKwh: number; compensavelKwh: number }) => (l.compensavelKwh > 0 ? l.saldoKwh / l.compensavelKwh : Number.POSITIVE_INFINITY);
  const retiradas = resultado.linhas.filter((l) => l.acao === "retirar" && l.saldoKwh > 0).map(mesesSaldo).filter(Number.isFinite);
  const mantidas = resultado.linhas.filter((l) => l.acao !== "retirar" && l.pctProposto > 0).map(mesesSaldo).filter(Number.isFinite);
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const sug = sugerirMaximoPlanilha(u, resultado, p);
  const mesesSim = resultado.proposto.meses.length || p.mesesSimulacao || 12;
  const vAtual = valorCompensado(resultado, "atual", p);
  const vProposto = valorCompensado(resultado, "proposto", p);
  const tarifaMedia = tarifaPorSubgrupo(resultado.linhas.map((l) => ({ subgrupo: l.subgrupo, tarifa: l.tarifaKwh }))).geral;
  const resumo: ResumoRateioAuto = {
    usina: u.nome,
    ucs: u.ucs.length,
    metodo: resultado.metodo,
    status,
    compensadoAtualKwh: Math.round(resultado.atual.compensadoTotal),
    compensadoPropostoKwh: Math.round(resultado.proposto.compensadoTotal),
    ganhoKwhAno: Math.round(resultado.proposto.compensadoTotal - resultado.atual.compensadoTotal),
    compensadoMesPropostoKwh: Math.round(resultado.proposto.compensadoTotal / mesesSim),
    compensadoMesAtualKwh: Math.round(resultado.atual.compensadoTotal / mesesSim),
    ganhoRsAno: vAtual != null && vProposto != null ? Math.round(((vProposto - vAtual) * 12) / mesesSim) : null,
    tarifaMediaKwh: tarifaMedia != null ? Math.round(tarifaMedia * 10000) / 10000 : null,
    cargaContratoPct: carga.cargaSobreContrato != null ? Math.round(carga.cargaSobreContrato * 1000) / 10 : null,
    saldoFinalAtualKwh: Math.round(resultado.atual.saldoFinal),
    saldoFinalPropostoKwh: Math.round(resultado.proposto.saldoFinal),
    acoes,
    corte: {
      retiradasAPartirDe: retiradas.length ? r1(Math.min(...retiradas)) : null,
      mantidasAte: mantidas.length ? r1(Math.max(...mantidas)) : null,
      retiradasSemConsumo: resultado.linhas.filter((l) => l.acao === "retirar" && l.compensavelKwh <= 0).length,
    },
    planilha: {
      contratadaMesKwh: Math.round(carga.contratadaMes),
      injecaoMesKwh: Math.round(injecaoMensal(u)),
      consumidaMesKwh: Math.round(carga.consumidaKwh),
      compensavelMesKwh: Math.round(carga.compensavelKwh),
      saldoKwh: Math.round(carga.saldoKwh),
      agregarMesKwh: Math.round(carga.espacoKwh),
      maximoCompensavel: sug ? Math.round(sug.cobertura * 1000) / 1000 : null,
      compensadoPlanilhaKwh: sug ? Math.round(sug.melhor.compensadoMedio) : null,
      ucsAfetadasM8: sug?.ucsAfetadas ?? 0,
    },
    avisos: avisos.slice(0, 5),
  };
  return { resultado, resumo, planilha, params: p };
}
