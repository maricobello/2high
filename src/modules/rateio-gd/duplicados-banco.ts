import "server-only";
import { env } from "@/lib/env";
import { getSql } from "@/modules/db/postgres";
import { compararDuplicados, type Duplicidade, type DuplicidadeGuardada } from "./duplicados";

const sqlOu = () => (env.databaseUrl ? getSql(env.databaseUrl) : null);

/** Registra a foto do dia: abre/atualiza as duplicidades atuais e marca como corrigidas as que sumiram. */
export async function registrarDuplicados(empresa: string, competencia: string, atuais: Duplicidade[], usinasNaFoto: Set<string>) {
  const sql = sqlOu();
  if (!sql) return { abertas: atuais.length, corrigidas: 0 };
  const abertasAntes = await sql<{ chave: string; instalacao: string; usinas: Duplicidade["usinas"] }[]>`
    select chave, instalacao, usinas from rateio_duplicidades where empresa = ${empresa} and corrigida_em is null`;
  const { corrigidas } = compararDuplicados(abertasAntes, atuais, usinasNaFoto);
  // uma gravação só para todas (centenas de UCs): uma ida ao banco por UC estoura o tempo da função
  const lote = atuais.map((d) => ({ chave: d.chave, instalacao: d.instalacao, usinas: d.usinas }));
  await sql.begin(async (tx) => {
    if (lote.length)
      await tx`
        insert into rateio_duplicidades (empresa, chave, instalacao, usinas, competencia)
        select ${empresa}, x.chave, x.instalacao, x.usinas, ${`${competencia}-01`}::date
          from jsonb_to_recordset(${tx.json(lote as never)}::jsonb) as x(chave text, instalacao text, usinas jsonb)
        on conflict (empresa, chave) do update set
          instalacao = excluded.instalacao, usinas = excluded.usinas, competencia = excluded.competencia, ultima_vez = now(),
          -- voltou a aparecer depois de corrigida: reabre com nova data de início
          primeira_vez = case when rateio_duplicidades.corrigida_em is null then rateio_duplicidades.primeira_vez else now() end,
          corrigida_em = null`;
    if (corrigidas.length)
      await tx`update rateio_duplicidades set corrigida_em = now() where empresa = ${empresa} and corrigida_em is null and chave in ${tx(corrigidas)}`;
  });
  return { abertas: atuais.length, corrigidas: corrigidas.length };
}

/** Abertas e corrigidas nos últimos 90 dias, para a tela e o MCP. */
export async function listarDuplicados(empresa: string): Promise<{ abertas: DuplicidadeGuardada[]; corrigidas: DuplicidadeGuardada[] }> {
  const sql = sqlOu();
  if (!sql) return { abertas: [], corrigidas: [] };
  const rows = await sql<{ chave: string; instalacao: string; usinas: Duplicidade["usinas"]; competencia: Date; primeira_vez: Date; ultima_vez: Date; corrigida_em: Date | null }[]>`
    select chave, instalacao, usinas, competencia, primeira_vez, ultima_vez, corrigida_em
      from rateio_duplicidades
     where empresa = ${empresa} and (corrigida_em is null or corrigida_em > now() - interval '90 days')
     order by corrigida_em desc nulls first, instalacao`;
  const iso = (d: Date) => new Date(d).toISOString();
  const lista = rows.map((r) => ({
    chave: r.chave,
    instalacao: r.instalacao,
    usinas: r.usinas,
    competencia: iso(r.competencia).slice(0, 7),
    primeiraVez: iso(r.primeira_vez),
    ultimaVez: iso(r.ultima_vez),
    corrigidaEm: r.corrigida_em ? iso(r.corrigida_em) : null,
  }));
  return { abertas: lista.filter((d) => !d.corrigidaEm), corrigidas: lista.filter((d) => d.corrigidaEm) };
}
