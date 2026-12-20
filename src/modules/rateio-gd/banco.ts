import "server-only";
/**
 * Leitura dos dados da base guardados no Supabase e gravação dos rateios calculados
 * (tabela rateio_gd_ciclos, migration 0008). Só lê/grava no banco da Aferi; nunca na base.
 */
import { env } from "@/lib/env";
import { getSql } from "@/modules/db/postgres";
import { preverInjecao, type PrevisaoUsina } from "./previsao";
import { contarEmpresas, daEmpresa, EMPRESA_PADRAO, empresaPedida } from "./empresa";
import { montarEntrada, type AvisoEntrada, type EntradaMotor, type LinhaEnergia, type LinhaGerencial, type LinhaUc, type LinhaUsina } from "./entrada";

const banco = () => (env.databaseUrl ? getSql(env.databaseUrl) : null);

export class SemBanco extends Error {
  constructor() {
    super("Banco da Aferi não configurado (DATABASE_URL).");
  }
}

export interface EntradaDoBanco {
  entrada: EntradaMotor | null;
  /** Competência pedida (AAAA-MM). */
  competencia: string;
  /** Competência de onde vieram as UCs (a mais recente até a pedida). */
  competenciaDados: string | null;
  /** Competências com UCs guardadas, mais recentes primeiro. */
  disponiveis: string[];
  avisos: AvisoEntrada[];
  atualizadoEm: string | null;
  /** Previsão de injeção dos próximos meses por usina (sazonalidade + performance). */
  previsao: (PrevisaoUsina & { nome: string })[];
  /** Empresa do rateio (cadastro da base; "*" = todas). */
  empresa: string;
  /** Empresas com UCs guardadas na foto, com o nº de usinas (para o seletor da tela). */
  empresas: { nome: string; usinas: number }[];
}

/** Meses de previsão enviados ao motor (horizonte da projeção de saldo). */
export const HORIZONTE_PREVISAO = 6;
const somaMeses = (c: string, k: number) => {
  const [a, m] = c.split("-").map(Number);
  const t = a * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

const mes = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 7) : String(d).slice(0, 7));

export async function entradaDoBanco(competencia: string, empresaPedidaNaTela: string = EMPRESA_PADRAO): Promise<EntradaDoBanco> {
  const empresa = empresaPedida(empresaPedidaNaTela);
  const sql = banco();
  if (!sql) throw new SemBanco();
  const dia = `${competencia}-01`;
  const comps = await sql<{ competencia: Date }[]>`
    select distinct competencia from base_rateio_uc order by competencia desc limit 36`;
  const disponiveis = comps.map((c) => mes(c.competencia));
  const base = disponiveis.find((c) => c <= competencia) ?? null;
  if (!base) return { entrada: null, competencia, competenciaDados: null, disponiveis, avisos: [], atualizadoEm: null, previsao: [], empresa, empresas: [] };

  // usinas com UCs na foto; o rateio é de uma empresa por vez (cadastro da base, padrão ALFA)
  const todas = await sql<LinhaUsina[]>`
    select u.id_usina, u.nome, u.apelido, u.distribuidora
      from base_usinas u
     where u.id_usina in (select distinct id_usina from base_rateio_uc where competencia = ${`${base}-01`})`;
  const empresas = contarEmpresas(todas.map((u) => u.nome));
  const usinas = todas.filter((u) => daEmpresa(u.nome, empresa));
  const ids = usinas.map((u) => u.id_usina);
  const ucs = ids.length
    ? await sql<(LinhaUc & { atualizado_em: Date })[]>`
        select id_usina, instalacao, instalacao_formatada, apelido, subgrupo,
               percentual::float8 as percentual, saldo_kwh::float8 as saldo_kwh,
               consumo_compensavel_medio_kwh::float8 as consumo_compensavel_medio_kwh, rs_kwh::float8 as rs_kwh,
               atualizado_em
          from base_rateio_uc where competencia = ${`${base}-01`} and id_usina in ${sql(ids)}`
    : [];
  const energia = ids.length
    ? await sql<(Omit<LinhaEnergia, "competencia"> & { competencia: Date })[]>`
        select id_usina, competencia, injetada_kwh::float8 as injetada_kwh, estimada_kwh::float8 as estimada_kwh
          from base_energia_mensal
         where id_usina in ${sql(ids)}
           and competencia between ${`${somaMeses(competencia, -24)}-01`} and ${`${somaMeses(competencia, HORIZONTE_PREVISAO)}-01`}`
    : [];
  const linhas: LinhaEnergia[] = energia.map((e) => ({ ...e, competencia: `${mes(e.competencia)}-01` }));
  // média (Jan..competência) como no rateio; histórico de 24 meses para a previsão sazonal
  const doAno = linhas.filter((l) => l.competencia >= `${competencia.slice(0, 4)}-01-01` && l.competencia <= dia);
  // Relatório Gerencial: contratada e compensada das usinas sem o bloco Energia (locação)
  const gerencial = ids.length
    ? await sql<{ id_usina: number; competencia: Date; estimada_mwh: number | null; compensado_kwh: number | null }[]>`
        select id_usina, competencia, case when jsonb_typeof(somas->'NrGeracaoEstimada') = 'number' then (somas->>'NrGeracaoEstimada')::float8 end as estimada_mwh, compensado_kwh::float8 as compensado_kwh
          from base_relatorio_gerencial
         where id_usina in ${sql(ids)} and competencia between ${`${competencia.slice(0, 4)}-01-01`} and ${dia}`
    : [];
  const ger: LinhaGerencial[] = gerencial.map((g) => ({
    id_usina: g.id_usina,
    competencia: `${mes(g.competencia)}-01`,
    estimada_kwh: g.estimada_mwh != null ? g.estimada_mwh * 1000 : null,
    compensado_kwh: g.compensado_kwh,
  }));
  // contratada pela tabela de contratos da ALFA (regra ALFA); sem a tabela (migration 0009 ainda não aplicada), segue a base
  const contratos = new Map<number, number>();
  if (ids.length) {
    try {
      const cs = await sql<{ id_usina: number; contratada_kwh_mes: number }[]>`
        select id_usina, contratada_kwh_mes::float8 as contratada_kwh_mes from rateio_contratos where id_usina in ${sql(ids)}`;
      for (const c of cs) contratos.set(c.id_usina, c.contratada_kwh_mes);
    } catch {
      /* sem a tabela: contratada da base */
    }
  }
  const { entrada, avisos } = montarEntrada(competencia, usinas, doAno, ucs, ger, contratos);
  const prev = preverInjecao(linhas, competencia, HORIZONTE_PREVISAO);
  const previsao: EntradaDoBanco["previsao"] = [];
  for (const u of entrada?.usinas ?? []) {
    const p = prev.get(Number(u.id));
    if (!p) continue;
    previsao.push({ ...p, nome: u.nome });
    if (p.meses.length) u.injetadaPrevistaKwh = p.meses.map((m) => Math.round(m.previstaKwh));
  }
  if (base !== competencia) avisos.unshift({ texto: `Sem UCs guardadas para ${competencia.slice(5)}/${competencia.slice(0, 4)}: usando a foto de ${base.slice(5)}/${base.slice(0, 4)}.` });
  const ultima = ucs.reduce<Date | null>((m, u) => (!m || u.atualizado_em > m ? u.atualizado_em : m), null);
  return { entrada, competencia, competenciaDados: base, disponiveis, avisos, atualizadoEm: ultima ? ultima.toISOString() : null, previsao, empresa, empresas };
}

export interface CicloSalvo {
  id: number;
  competencia: string;
  metodo: string;
  fonte: string;
  usinas: number;
  ucs: number;
  kpis: Record<string, unknown>;
  criadoPor: string | null;
  criadoEm: string;
}

export async function salvarCiclo(c: {
  competencia: string;
  metodo: string;
  fonte: string;
  params: unknown;
  kpis: unknown;
  resultado: unknown;
  usinas: number;
  ucs: number;
  criadoPor: string | null;
}): Promise<number> {
  const sql = banco();
  if (!sql) throw new SemBanco();
  const [r] = await sql<{ id: number }[]>`
    insert into rateio_gd_ciclos (competencia, metodo, fonte, params, kpis, resultado, usinas, ucs, criado_por)
    values (${`${c.competencia}-01`}, ${c.metodo}, ${c.fonte}, ${sql.json(c.params as never)}, ${sql.json(c.kpis as never)},
            ${sql.json(c.resultado as never)}, ${c.usinas}, ${c.ucs}, ${c.criadoPor})
    returning id`;
  return Number(r.id);
}

export async function listarCiclos(limite = 20): Promise<CicloSalvo[]> {
  const sql = banco();
  if (!sql) throw new SemBanco();
  const rows = await sql<{ id: number; competencia: Date; metodo: string; fonte: string; usinas: number; ucs: number; kpis: Record<string, unknown>; criado_por: string | null; criado_em: Date }[]>`
    select id, competencia, metodo, fonte, usinas, ucs, kpis, criado_por, criado_em
      from rateio_gd_ciclos order by criado_em desc limit ${limite}`;
  return rows.map((r) => ({
    id: Number(r.id),
    competencia: mes(r.competencia),
    metodo: r.metodo,
    fonte: r.fonte,
    usinas: r.usinas,
    ucs: r.ucs,
    kpis: r.kpis,
    criadoPor: r.criado_por,
    criadoEm: r.criado_em.toISOString(),
  }));
}

export async function lerCiclo(id: number): Promise<{ resultado: unknown; params: unknown } | null> {
  const sql = banco();
  if (!sql) throw new SemBanco();
  const [r] = await sql<{ resultado: unknown; params: unknown }[]>`select resultado, params from rateio_gd_ciclos where id = ${id}`;
  return r ?? null;
}
