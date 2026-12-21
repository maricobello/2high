import "server-only";
/**
 * Rateio automático da rotina diária: depois que a coleta da base (somente leitura) termina,
 * monta a entrada com os dados guardados, roda o motor e salva o ciclo do dia.
 */
import { env } from "@/lib/env";
import { getSql } from "@/modules/db/postgres";
import { entradaDoBanco, salvarCiclo } from "./banco";
import { acharDuplicados } from "./duplicados";
import { registrarDuplicados } from "./duplicados-banco";
import { EMPRESA_PADRAO, TODAS_EMPRESAS } from "./empresa";
import { motor } from "./motor";

export const FONTE_ROTINA = "Rotina diária (automático)";

export async function rateioDoDia(competencia: string, empresaPedida: string = EMPRESA_PADRAO): Promise<{ id: number; ucs: number; usinas: number; erros: number; empresa: string } | null> {
  const dados = await entradaDoBanco(competencia, empresaPedida);
  const empresa = dados.empresa;
  if (!dados.entrada || !dados.entrada.ucs.length) return null;
  const m = await motor();
  const r = m.calcular({ ...dados.entrada, params: m.params() });
  const id = await salvarCiclo({
    competencia,
    metodo: r.params.metodo,
    fonte: `${FONTE_ROTINA} · ${empresa === TODAS_EMPRESAS ? "todas as empresas" : empresa} · foto ${dados.competenciaDados?.slice(5)}/${dados.competenciaDados?.slice(0, 4)}`,
    params: { ...r.params, empresa },
    kpis: r.kpis,
    resultado: { ...r, avisosDados: dados.avisos, previsao: dados.previsao },
    usinas: r.usinas.length,
    ucs: r.linhas.length,
    criadoPor: "rotina",
  });
  // um rateio automático por competência e dia: o novo substitui os anteriores do mesmo dia. Apaga só depois de
  // gravar o novo (se a gravação falhar, o anterior fica). Por empresa: o de outra empresa não apaga o da ALFA.
  if (env.databaseUrl) {
    const sql = getSql(env.databaseUrl);
    await sql`delete from rateio_gd_ciclos where criado_por = 'rotina' and id <> ${id} and competencia = ${`${competencia}-01`} and criado_em::date = (now() at time zone 'America/Sao_Paulo')::date and coalesce(params->>'empresa', ${EMPRESA_PADRAO}) = ${empresa}`;
  }
  // cadastros duplicados na base (só aponta; a correção é na base): abre os de hoje, fecha os que sumiram
  const nomes = new Map(dados.entrada.usinas.map((u) => [u.id, u.nome]));
  await registrarDuplicados(
    empresa,
    dados.competenciaDados ?? competencia,
    acharDuplicados(dados.entrada.ucs, (uid) => nomes.get(uid) ?? `Usina ${uid}`),
    new Set(nomes.keys()),
  ).catch((e) => console.error("[rateio-gd] cadastros duplicados não registrados:", e instanceof Error ? e.message : e));
  return { id, ucs: r.linhas.length, usinas: r.usinas.length, erros: r.validacoes.filter((v) => v.severidade === "erro").length, empresa };
}
