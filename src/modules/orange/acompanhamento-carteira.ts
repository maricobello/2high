import "server-only";
/**
 * Acompanhamento da carteira: para cada usina que já teve rateio feito aqui, compara a compensação
 * prevista no último rateio com a compensada no Orange (bloco Energia) e traz a economia do último
 * Relatório Gerencial aprovado. Só consulta o Orange; não faz rateio novo nem grava nada lá.
 * Roda sob demanda (botão) e todo mês (cron); cada rodada continua de onde a anterior parou.
 */
import { storage } from "@/modules/storage";
import type { ClienteOrange } from "./cliente";
import { emParalelo } from "./coleta";
import { filtroGestao, listarUsinas, painelDaUsina, ultimoRelatorioAprovado, type UsinaGd } from "./gd";
import { listarRateios } from "./historico-rateios";
import { compararComOrange, economiaDoGerencial, ultimoComPrevisao, type AcompanhamentoRateio, type EconomiaBase } from "./sob-demanda";

export interface ItemCarteira {
  usinaId: number;
  usina: string;
  /** Quando este item foi lido do Orange (ISO). */
  atualizadoEm: string;
  acompanhamento: AcompanhamentoRateio | null;
  /** Ganho previsto pelo último rateio (12 meses). */
  ganhoKwhAno: number;
  ganhoRsAno: number | null;
  economia: EconomiaBase | null;
  erro?: string;
}

export interface Carteira {
  em: string;
  /** Último mês fechado considerado (AAAA-MM). */
  ate: string;
  itens: ItemCarteira[];
  /** Usinas que ficaram para a próxima rodada (tempo esgotado). */
  pendentes: number;
  totais: {
    usinas: number;
    ganhoRsAno: number;
    economiaRs: number;
    previstoMesKwh: number;
    realizadoMesKwh: number;
    /** Σ realizado ÷ Σ previsto das usinas que já têm mês fechado depois da base. */
    aderenciaPct: number | null;
  };
}

const ARQ = "orange/acompanhamento.json";

export async function lerCarteira(): Promise<Carteira | null> {
  try {
    return JSON.parse((await storage().read(ARQ)).toString("utf8")) as Carteira;
  } catch {
    return null;
  }
}

const aaaamm = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
const somaMeses = (comp: string, n: number) => {
  const [a, m] = comp.split("-").map(Number);
  return aaaamm(new Date(Date.UTC(a, m - 1 + n, 1)));
};

export function totaisCarteira(itens: ItemCarteira[]): Carteira["totais"] {
  const comReal = itens.filter((i) => i.acompanhamento?.realizadoMesKwh != null && i.acompanhamento.previstoMesKwh > 0);
  const previsto = comReal.reduce((a, i) => a + i.acompanhamento!.previstoMesKwh, 0);
  const realizado = comReal.reduce((a, i) => a + i.acompanhamento!.realizadoMesKwh!, 0);
  return {
    usinas: itens.length,
    ganhoRsAno: Math.round(itens.reduce((a, i) => a + (i.ganhoRsAno ?? 0), 0)),
    economiaRs: Math.round(itens.reduce((a, i) => a + (i.economia?.economiaRs ?? 0), 0)),
    previstoMesKwh: Math.round(previsto),
    realizadoMesKwh: Math.round(realizado),
    aderenciaPct: previsto > 0 ? Math.round((realizado / previsto) * 1000) / 10 : null,
  };
}

/**
 * Atualiza o acompanhamento das usinas com rateio guardado. Lê primeiro as que estão há mais tempo
 * sem atualizar; o que não couber no prazo fica para a próxima rodada (o resto mantém o valor anterior).
 */
// prazo para começar a ler uma usina; a que começa no fim ainda termina dentro dos 60 s da rota
export async function atualizarCarteira(c: ClienteOrange, agora = new Date(), prazoMs = 38_000): Promise<Carteira> {
  const prazo = Date.now() + prazoMs;
  const ate = somaMeses(aaaamm(agora), -1);
  const inicio = somaMeses(ate, -11);
  const [rateios, anterior] = await Promise.all([listarRateios(), lerCarteira()]);
  const ids = [...new Set(rateios.filter((r) => (r.compensadoMesPropostoKwh ?? 0) > 0).map((r) => r.usinaId))];
  const antigos = new Map((anterior?.itens ?? []).map((i) => [i.usinaId, i]));
  const vazio: Carteira = { em: agora.toISOString(), ate, itens: [], pendentes: 0, totais: totaisCarteira([]) };
  if (!ids.length) {
    await guardar(vazio);
    return vazio;
  }
  // as mais antigas primeiro (as nunca lidas antes de todas)
  const fila = [...ids].sort((a, b) => (antigos.get(a)?.atualizadoEm ?? "").localeCompare(antigos.get(b)?.atualizadoEm ?? ""));
  const usinas = new Map<number, UsinaGd>((await listarUsinas(c)).map((u) => [u.id, u]));
  const filtro = await filtroGestao(c);
  const novos = new Map<number, ItemCarteira>();
  await emParalelo(fila, 4, prazo, async (id) => {
    const ant = ultimoComPrevisao(rateios, id)!;
    const u = usinas.get(id);
    const base: Omit<ItemCarteira, "acompanhamento" | "economia"> = { usinaId: id, usina: u?.nome ?? ant.usina, atualizadoEm: new Date().toISOString(), ganhoKwhAno: ant.ganhoKwhAno, ganhoRsAno: ant.ganhoRsAno ?? null };
    if (!u) {
      novos.set(id, { ...base, acompanhamento: null, economia: null, erro: "Usina não aparece mais no Orange para este usuário." });
      return;
    }
    const [painel, ger] = await Promise.all([
      painelDaUsina(c, u, inicio, ate, filtro).catch((e: unknown) => (e instanceof Error ? e : new Error("falha"))),
      ultimoRelatorioAprovado(c, u, ate, 3).catch(() => null),
    ]);
    const erro = painel instanceof Error ? `Gestão de Usinas: ${painel.message}` : undefined;
    novos.set(id, {
      ...base,
      acompanhamento: painel instanceof Error ? null : compararComOrange(ant, painel, ate),
      economia: ger?.status === "ok" ? economiaDoGerencial(ger, Boolean(ger.versao)) : null,
      ...(erro ? { erro } : {}),
    });
  });
  const itens = ids.map((id) => novos.get(id) ?? antigos.get(id)).filter((i): i is ItemCarteira => Boolean(i));
  itens.sort((a, b) => a.usina.localeCompare(b.usina, "pt-BR"));
  const carteira: Carteira = { em: agora.toISOString(), ate, itens, pendentes: ids.filter((id) => !novos.has(id)).length, totais: totaisCarteira(itens) };
  await guardar(carteira);
  return carteira;
}

async function guardar(c: Carteira) {
  try {
    const s = storage();
    await s.remove(ARQ).catch(() => {});
    await s.save(ARQ, Buffer.from(JSON.stringify(c), "utf8"), "application/json");
  } catch {
    /* banco fora do ar: o resultado volta na resposta, só não fica guardado */
  }
}
