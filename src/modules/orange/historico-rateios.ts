import "server-only";
/**
 * Histórico dos rateios sob demanda: cada rateio pedido fica guardado no banco (planilha modelo +
 * resumo), para baixar de novo e comparar. Índice em orange/rateios.json (últimos 100).
 */
import { storage } from "@/modules/storage";
import type { ResumoRateioAuto } from "@/modules/rateio/automatico";

export interface RateioGuardado {
  usinaId: number;
  usina: string;
  competencia: string;
  em: string;
  chave: string;
  ganhoKwhAno: number;
  ucs: number;
  status: string;
  cargaContratoPct: number | null;
  retirar: number;
  /** Previsão do rateio (kWh/mês compensados) com o proposto e com o atual, e o ganho em R$ em 12 meses. */
  compensadoMesPropostoKwh?: number;
  compensadoMesAtualKwh?: number;
  ganhoRsAno?: number | null;
  /**
   * Entradas e conferências do cálculo (sem números de instalação), para auditar o rateio depois:
   * período, médias da planilha, consumo por mês, alertas de qualidade e faixa do ganho.
   */
  detalhe?: DetalheRateio;
}

export interface DetalheRateio {
  periodo: unknown;
  planilha: ResumoRateioAuto["planilha"];
  saldoFinalAtualKwh: number;
  saldoFinalPropostoKwh: number;
  acoes: ResumoRateioAuto["acoes"];
  sensibilidade: ResumoRateioAuto["sensibilidade"];
  qualidade: string[];
  consumoCompetencias: unknown;
  avisos: string[];
}

const INDICE = "orange/rateios.json";

export async function listarRateios(): Promise<RateioGuardado[]> {
  try {
    return JSON.parse((await storage().read(INDICE)).toString("utf8")) as RateioGuardado[];
  } catch {
    return [];
  }
}

const nomeArq = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_").slice(0, 60);

/** Guarda a planilha e o resumo; falha do banco não derruba o rateio (só não fica no histórico). */
export async function guardarRateio(usinaId: number, usina: string, competencia: string, resumo: ResumoRateioAuto, planilha: Buffer, detalhe?: DetalheRateio): Promise<RateioGuardado | null> {
  try {
    const em = new Date().toISOString();
    const chave = `orange/coletas/${competencia}/rateio_${nomeArq(usina)}_${em.replace(/[^\d]/g, "").slice(0, 14)}.xlsx`;
    const s = storage();
    await s.save(chave, planilha, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const item: RateioGuardado = { usinaId, usina, competencia, em, chave, ganhoKwhAno: resumo.ganhoKwhAno, ucs: resumo.ucs, status: resumo.status, cargaContratoPct: resumo.cargaContratoPct, retirar: resumo.acoes.retirar, compensadoMesPropostoKwh: resumo.compensadoMesPropostoKwh, compensadoMesAtualKwh: resumo.compensadoMesAtualKwh, ganhoRsAno: resumo.ganhoRsAno, ...(detalhe ? { detalhe } : {}) };
    const lista = [item, ...(await listarRateios())].slice(0, 100);
    await s.remove(INDICE).catch(() => {});
    await s.save(INDICE, Buffer.from(JSON.stringify(lista), "utf8"), "application/json");
    return item;
  } catch {
    return null;
  }
}
