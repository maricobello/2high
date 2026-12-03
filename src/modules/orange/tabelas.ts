import "server-only";
/**
 * Tabelas do Orange no banco (migração 0007): usinas, geração, rateio (com saldo de créditos) e
 * faturas, por competência. Gravadas pela coleta a partir do que o robô já lê (somente consulta).
 * Sem banco Postgres/Supabase (driver local), não grava nada.
 */
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { getSql } from "@/modules/db/postgres";
import { numeroOrange, type LinhaGerencial, type UcRateio, type UsinaGd } from "./gd";

type Linha = Record<string, string | number | null>;

/** AAAA-MM → AAAA-MM-01 (coluna date). */
export const dataCompetencia = (competencia: string) => `${competencia.slice(0, 7)}-01`;

export function linhasUsinas(usinas: UsinaGd[]): Linha[] {
  return usinas.map((u) => ({ id_usina: u.id, nome: u.nome, apelido: u.apelido || null, distribuidora: u.distribuidora || null }));
}

/** Meses do bloco Energia (chaves "Resumo.MM/AAAA.Injetada|Estimada|Compensada"). */
export function linhasGeracao(usinaId: number, painel: Record<string, number | string> | undefined): Linha[] {
  const meses = new Map<string, Linha>();
  for (const [k, v] of Object.entries(painel ?? {})) {
    const m = /^Resumo\.(\d{2})\/(\d{4})\.(Injetada|Estimada|Compensada)$/.exec(k);
    if (!m) continue;
    const comp = `${m[2]}-${m[1]}`;
    const l = meses.get(comp) ?? { id_usina: usinaId, competencia: dataCompetencia(comp), injetada_kwh: null, estimada_kwh: null, compensada_kwh: null };
    l[`${m[3].toLowerCase()}_kwh`] = numeroOrange(v);
    meses.set(comp, l);
  }
  return [...meses.values()];
}

export function linhasRateio(ucs: UcRateio[], competencia: string): Linha[] {
  return ucs.map((u) => ({
    id_usina: u.usinaId,
    competencia: dataCompetencia(competencia),
    instalacao: u.instalacao,
    id_unidade: u.idUnidade || null,
    apelido: u.apelido || null,
    subgrupo: u.subgrupo || null,
    percentual: u.pct,
    saldo_kwh: u.saldoKwh,
    compensavel_kwh: u.compensavelKwh,
    compensado_kwh: u.compensadoKwh,
    rs_kwh: u.rsKwh || null,
  }));
}

export function linhasFaturas(usinaId: number, competencia: string, cliente: string, linhas: LinhaGerencial[]): Linha[] {
  // a mesma UC pode vir em dois grupos do relatório: fica a última
  const porUc = new Map<string, Linha>();
  for (const l of linhas)
    porUc.set(l.nova, {
      id_usina: usinaId,
      competencia: dataCompetencia(competencia),
      instalacao: l.nova,
      instalacao_antiga: l.antiga || null,
      apelido: l.apelido || null,
      cliente: cliente || null,
      modelo: l.modelo,
      percentual: l.pct,
      consumo_kwh: l.consumoKwh,
      compensado_kwh: l.compensadoKwh,
      saldo_mensal_kwh: l.saldoMensalKwh,
      tarifa_cativo: l.tarifa || null,
      custo_cativo_rs: round2(l.custoCativoRs),
      fatura_recebida_rs: round2(l.faturaRecebidaRs),
      custo_gd_rs: round2(l.custoGdRs),
      economia_rs: round2(l.economiaRs),
    });
  return [...porUc.values()];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const CHAVES = {
  orange_usinas: ["id_usina"],
  orange_geracao: ["id_usina", "competencia"],
  orange_rateio: ["id_usina", "competencia", "instalacao"],
  orange_faturas: ["id_usina", "competencia", "instalacao"],
} as const;
export type TabelaOrange = keyof typeof CHAVES;

/** Há banco para as tabelas? (Postgres direto ou Supabase; o driver local não grava.) */
export const tabelasDisponiveis = () => (env.dataDriver === "postgres" && Boolean(env.databaseUrl)) || (env.dataDriver === "supabase" && Boolean(env.supabaseUrl && env.supabaseServiceRoleKey));

/** INSERT … ON CONFLICT DO UPDATE com valores parametrizados (nomes de colunas fixos, do código). */
export function sqlUpsert(tabela: TabelaOrange, linhas: Linha[]): { texto: string; valores: (string | number | null)[] } {
  const cols = Object.keys(linhas[0]);
  const chave: readonly string[] = CHAVES[tabela];
  const valores: (string | number | null)[] = [];
  const tuplas = linhas.map((l) => `(${cols.map((c) => (valores.push(l[c] ?? null), `$${valores.length}`)).join(", ")})`);
  const atualiza = [...cols.filter((c) => !chave.includes(c)).map((c) => `${c} = excluded.${c}`), "atualizado_em = now()"].join(", ");
  return { texto: `insert into ${tabela} (${cols.join(", ")}) values ${tuplas.join(", ")} on conflict (${chave.join(", ")}) do update set ${atualiza}`, valores };
}

/** Grava (upsert) as linhas na tabela, em lotes. Devolve quantas linhas gravou. */
export async function gravarTabela(tabela: TabelaOrange, linhas: Linha[]): Promise<number> {
  if (!linhas.length || !tabelasDisponiveis()) return 0;
  for (let i = 0; i < linhas.length; i += 200) {
    const lote = linhas.slice(i, i + 200);
    if (env.dataDriver === "postgres") {
      const { texto, valores } = sqlUpsert(tabela, lote);
      await getSql(env.databaseUrl).unsafe(texto, valores);
    } else {
      const sb = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, { auth: { persistSession: false } });
      const { error } = await sb.from(tabela).upsert(lote.map((l) => ({ ...l, atualizado_em: new Date().toISOString() })), { onConflict: CHAVES[tabela].join(",") });
      if (error) throw new Error(error.message);
    }
  }
  return linhas.length;
}
