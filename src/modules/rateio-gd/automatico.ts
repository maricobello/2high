import "server-only";
/**
 * Rateio automático da rotina diária: depois que a coleta da base (somente leitura) termina,
 * monta a entrada com os dados guardados, roda o motor e salva o ciclo do dia.
 */
import { env } from "@/lib/env";
import { getSql } from "@/modules/db/postgres";
import { entradaDoBanco, salvarCiclo } from "./banco";
import { motor } from "./motor";

export const FONTE_ROTINA = "Rotina diária (automático)";

export async function rateioDoDia(competencia: string): Promise<{ id: number; ucs: number; usinas: number; erros: number } | null> {
  const dados = await entradaDoBanco(competencia);
  if (!dados.entrada || !dados.entrada.ucs.length) return null;
  const m = await motor();
  const r = m.calcular({ ...dados.entrada, params: m.params() });
  // um rateio automático por competência e dia: o mais novo substitui o anterior do mesmo dia
  if (env.databaseUrl) {
    const sql = getSql(env.databaseUrl);
    await sql`delete from rateio_gd_ciclos where criado_por = 'rotina' and competencia = ${`${competencia}-01`} and criado_em::date = (now() at time zone 'America/Sao_Paulo')::date`;
  }
  const id = await salvarCiclo({
    competencia,
    metodo: r.params.metodo,
    fonte: `${FONTE_ROTINA} · foto ${dados.competenciaDados?.slice(5)}/${dados.competenciaDados?.slice(0, 4)}`,
    params: r.params,
    kpis: r.kpis,
    resultado: { ...r, avisosDados: dados.avisos, previsao: dados.previsao },
    usinas: r.usinas.length,
    ucs: r.linhas.length,
    criadoPor: "rotina",
  });
  return { id, ucs: r.linhas.length, usinas: r.usinas.length, erros: r.validacoes.filter((v) => v.severidade === "erro").length };
}
