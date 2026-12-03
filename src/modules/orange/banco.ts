import "server-only";
/**
 * Grava no Supabase o que o robô leu do Orange (somente leitura no Orange), por usina e competência:
 * usinas, energia mensal (injetada, estimada/contrato, compensada), UCs do rateio com saldo de
 * créditos e consumo, e os totais do Relatório Gerencial. Tabelas em supabase/migrations/0007.
 * Nunca derruba o rateio: falha do banco vira aviso.
 */
import { env } from "@/lib/env";
import { getSql } from "@/modules/db/postgres";
import { numeroOrange, type GerencialUsina, type UcRateio, type UsinaGd } from "./gd";

const banco = () => (env.databaseUrl ? getSql(env.databaseUrl) : null);
const dia = (competencia: string) => `${competencia.slice(0, 7)}-01`;
const digitos = (s: string) => s.replace(/\D/g, "");
const r2 = (n: number | undefined | null) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);

export interface Captura {
  usinas?: UsinaGd[];
  /** Bloco Energia da Gestão de Usinas (chaves "Resumo.MM/AAAA.Injetada" etc.). */
  energia?: { usinaId: number; painel: Record<string, number | string> }[];
  rateios?: { usinaId: number; competencia: string; ucs: UcRateio[] }[];
  relatorios?: { usinaId: number; competencia: string; ger: Pick<GerencialUsina, "status" | "totais" | "somas"> & { versao?: { id: string; aprovado: boolean; aprovadoEm: string | null } | null } }[];
}

/** Linhas de energia mensal a partir do bloco Energia. */
export function linhasEnergia(usinaId: number, painel: Record<string, number | string>) {
  const meses = new Map<string, { injetada_kwh: number | null; estimada_kwh: number | null; compensada_kwh: number | null }>();
  for (const [k, v] of Object.entries(painel)) {
    const m = /^Resumo\.(\d{2})\/(\d{4})\.(Injetada|Estimada|Compensada)$/.exec(k);
    if (!m) continue;
    const comp = `${m[2]}-${m[1]}-01`;
    const linha = meses.get(comp) ?? { injetada_kwh: null, estimada_kwh: null, compensada_kwh: null };
    linha[m[3] === "Injetada" ? "injetada_kwh" : m[3] === "Estimada" ? "estimada_kwh" : "compensada_kwh"] = r2(numeroOrange(v));
    meses.set(comp, linha);
  }
  return [...meses.entries()].map(([competencia, l]) => ({ id_usina: usinaId, competencia, ...l }));
}

/** Linhas das UCs do rateio (uma por instalação; a última vence se vier repetida). */
export function linhasRateio(usinaId: number, competencia: string, ucs: UcRateio[]) {
  const porInst = new Map<string, Record<string, string | number | null>>();
  for (const u of ucs) {
    const inst = digitos(u.instalacao);
    if (!inst) continue;
    porInst.set(inst, {
      id_usina: usinaId,
      competencia: dia(competencia),
      instalacao: inst,
      instalacao_formatada: u.instalacao,
      id_unidade: u.idUnidade || null,
      apelido: u.apelido || null,
      subgrupo: u.subgrupo || null,
      percentual: r2(u.pct),
      saldo_kwh: r2(u.saldoKwh),
      consumo_compensavel_medio_kwh: r2(u.compensavelKwh),
      consumo_compensado_medio_kwh: r2(u.compensadoKwh),
      consumo_compensavel_mes_kwh: r2(u.compensavelMesKwh),
      energia_total_consumida_kwh: r2(u.energiaTotalKwh),
      rs_kwh: u.rsKwh ? Math.round(u.rsKwh * 1e6) / 1e6 : null,
    });
  }
  return [...porInst.values()];
}

/** Grava a captura; devolve quantas linhas foram gravadas por tabela e as falhas (sem lançar erro). */
export async function gravarCaptura(c: Captura): Promise<{ linhas: Record<string, number>; falhas: string[] }> {
  const sql = banco();
  const linhas: Record<string, number> = {};
  const falhas: string[] = [];
  if (!sql) return { linhas, falhas: [] }; // sem banco (local, testes): só não guarda
  const tarefa = async (nome: string, fn: () => Promise<number>) => {
    try {
      linhas[nome] = (linhas[nome] ?? 0) + (await fn());
    } catch (e) {
      falhas.push(`${nome}: ${e instanceof Error ? e.message.slice(0, 160) : "falha"}`);
    }
  };
  const tarefas: Promise<void>[] = [];
  if (c.usinas?.length) {
    const rows = [...new Map(c.usinas.map((u) => [u.id, { id_usina: u.id, nome: u.nome, apelido: u.apelido || null, distribuidora: u.distribuidora || null }])).values()];
    tarefas.push(
      tarefa("orange_usinas", async () => {
        await sql`insert into orange_usinas ${sql(rows)} on conflict (id_usina) do update set nome = excluded.nome, apelido = excluded.apelido, distribuidora = excluded.distribuidora, atualizado_em = now()`;
        return rows.length;
      }),
    );
  }
  for (const e of c.energia ?? []) {
    const rows = linhasEnergia(e.usinaId, e.painel);
    if (rows.length)
      tarefas.push(
        tarefa("orange_energia_mensal", async () => {
          await sql`insert into orange_energia_mensal ${sql(rows)} on conflict (id_usina, competencia) do update set injetada_kwh = excluded.injetada_kwh, estimada_kwh = excluded.estimada_kwh, compensada_kwh = excluded.compensada_kwh, atualizado_em = now()`;
          return rows.length;
        }),
      );
  }
  for (const r of c.rateios ?? []) {
    const rows = linhasRateio(r.usinaId, r.competencia, r.ucs);
    if (rows.length)
      tarefas.push(
        tarefa("orange_rateio_uc", async () => {
          for (let i = 0; i < rows.length; i += 500) {
            const lote = rows.slice(i, i + 500);
            await sql`insert into orange_rateio_uc ${sql(lote)} on conflict (id_usina, competencia, instalacao) do update set instalacao_formatada = excluded.instalacao_formatada, id_unidade = excluded.id_unidade, apelido = excluded.apelido, subgrupo = excluded.subgrupo, percentual = excluded.percentual, saldo_kwh = excluded.saldo_kwh, consumo_compensavel_medio_kwh = excluded.consumo_compensavel_medio_kwh, consumo_compensado_medio_kwh = excluded.consumo_compensado_medio_kwh, consumo_compensavel_mes_kwh = excluded.consumo_compensavel_mes_kwh, energia_total_consumida_kwh = excluded.energia_total_consumida_kwh, rs_kwh = excluded.rs_kwh, atualizado_em = now()`;
          }
          return rows.length;
        }),
      );
  }
  for (const r of c.relatorios ?? []) {
    if (r.ger.status !== "ok") continue;
    const t = r.ger.totais;
    const row = {
      id_usina: r.usinaId,
      competencia: dia(r.competencia),
      versao_id: r.ger.versao?.id ?? null,
      aprovado: Boolean(r.ger.versao?.aprovado),
      aprovado_em: r.ger.versao?.aprovadoEm ?? null,
      ucs: t.ucs,
      consumo_kwh: r2(t.consumoKwh),
      compensado_kwh: r2(t.compensadoKwh),
      saldo_kwh: r2(t.saldoKwh),
      custo_cativo_rs: r2(t.custoCativoRs),
      fatura_recebida_rs: r2(t.faturaRecebidaRs),
      custo_gd_rs: r2(t.custoGdRs),
      economia_rs: r2(t.economiaRs),
      somas: sql.json((r.ger.somas ?? {}) as never),
    };
    tarefas.push(
      tarefa("orange_relatorio_gerencial", async () => {
        await sql`insert into orange_relatorio_gerencial ${sql(row)} on conflict (id_usina, competencia) do update set versao_id = excluded.versao_id, aprovado = excluded.aprovado, aprovado_em = excluded.aprovado_em, ucs = excluded.ucs, consumo_kwh = excluded.consumo_kwh, compensado_kwh = excluded.compensado_kwh, saldo_kwh = excluded.saldo_kwh, custo_cativo_rs = excluded.custo_cativo_rs, fatura_recebida_rs = excluded.fatura_recebida_rs, custo_gd_rs = excluded.custo_gd_rs, economia_rs = excluded.economia_rs, somas = excluded.somas, atualizado_em = now()`;
        return 1;
      }),
    );
  }
  await Promise.all(tarefas);
  return { linhas, falhas };
}
