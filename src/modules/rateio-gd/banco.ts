import "server-only";
/**
 * Leitura dos dados da base guardados no Supabase e gravação dos rateios calculados
 * (tabela rateio_gd_ciclos, migration 0008). Só lê/grava no banco da Aferi; nunca na base.
 */
import { anexarHistorico, mesesAte, type ConsumoMes } from "./estabilidade";
import { env } from "@/lib/env";
import { getSql } from "@/modules/db/postgres";
import type { PrevisaoUsina } from "./previsao";
import { preverInjecaoPorTipo } from "./previsao-tipo";
import { fatorLiquido, type SomaFaturasUsina } from "./fator-liquido";
import { detectarFaturasParadas, reporSaldo, type FaturaMes } from "./faturas-paradas";
import { fotoPosterior, mediaCompensado, saldoDasFaturas, type SaldoFatura } from "./competencia-fechada";
import { acompanhar, type LinhaAcomp, type PlanoSalvo, type PlanoUsina, type SaldoReal } from "./acompanhamento";
import { contarEmpresas, daEmpresa, EMPRESA_PADRAO, empresaPedida, TODAS_EMPRESAS } from "./empresa";
import { fotoVigente, type FotoVigente } from "./foto";
import { escolherFoto, montarEntrada, type AvisoEntrada, type EntradaMotor, type LinhaEnergia, type LinhaCandidata, type LinhaFatura, type LinhaGerencial, type LinhaUc, type LinhaUsina } from "./entrada";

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
  /** Rateio em vigor na base, com os números como o relatório Unidade Rateio GD mostra (sem correção). */
  foto?: FotoVigente | null;
  /** Fração da tarifa que cada kWh compensado tira da fatura (carteira); null = economia pela tarifa cheia. */
  fatorLiquido?: number | null;
}

/** Meses de previsão enviados ao motor (projeção de saldo e plano por usina até 12 meses para zerar). */
export const HORIZONTE_PREVISAO = 12;
/** Meses de previsão de injeção mostrados na tela/dossiê (o motor usa os HORIZONTE_PREVISAO primeiros). */
export const HORIZONTE_PREVISAO_TELA = 12;
const somaMeses = (c: string, k: number) => {
  const [a, m] = c.split("-").map(Number);
  const t = a * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

const mes = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 7) : String(d).slice(0, 7));

export async function entradaDoBanco(competenciaPedida: string, empresaPedidaNaTela: string = EMPRESA_PADRAO): Promise<EntradaDoBanco> {
  const empresa = empresaPedida(empresaPedidaNaTela);
  const sql = banco();
  if (!sql) throw new SemBanco();
  // fotos guardadas por competência, só com as usinas da empresa (foto de outra empresa não conta)
  const fotos = await sql<{ competencia: Date; id_usina: number; nome: string | null }[]>`
    select f.competencia, f.id_usina, u.nome
      from (select id_usina, competencia from base_rateio_uc group by id_usina, competencia) f
      left join base_usinas u on u.id_usina = f.id_usina
     where f.competencia >= now() - interval '36 months'`;
  const cobertura = new Map<string, Set<number>>();
  const nomeDoId = new Map<number, string>();
  for (const f of fotos) {
    if (!daEmpresa(f.nome, empresa)) continue;
    const c = mes(f.competencia);
    cobertura.set(c, (cobertura.get(c) ?? new Set()).add(Number(f.id_usina)));
    nomeDoId.set(Number(f.id_usina), f.nome ?? `Usina ${f.id_usina}`);
  }
  const disponiveis = [...cobertura.keys()].sort().reverse();
  const foto = escolherFoto(cobertura, competenciaPedida);
  // competência fechada antes da primeira foto (ex.: 09/2026): percentuais da foto seguinte, saldo das faturas do mês
  const fechada = !foto.base ? fotoPosterior(cobertura, competenciaPedida) : null;
  const base = foto.base ?? fechada;
  if (!base)
    return { entrada: null, competencia: competenciaPedida, competenciaDados: null, disponiveis, avisos: [], atualizadoEm: null, previsao: [], empresa, empresas: [] };
  const avisosFoto: AvisoEntrada[] = [];
  const mmaa = (c: string) => `${c.slice(5)}/${c.slice(0, 4)}`;
  if (foto.pulada)
    avisosFoto.push({
      texto: `A foto de ${mmaa(foto.pulada.competencia)} ainda está incompleta (${foto.pulada.usinas} de ${foto.pulada.esperadas} usinas; coleta em andamento): o rateio usa a foto de ${mmaa(base)}.`,
    });
  if (foto.faltando.length)
    avisosFoto.push({
      texto: `${foto.faltando.length} usina(s) da empresa sem UCs na foto de ${mmaa(base)} (ficam fora do rateio): ${foto.faltando.slice(0, 6).map((id) => nomeDoId.get(id)).join("; ")}${foto.faltando.length > 6 ? "…" : ""}.`,
    });
  // O rateio é sempre o da foto: competência pedida sem foto própria (ex.: mês futuro) usa a foto mais recente,
  // inclusive para a média de injeção (senão a média de um ano sem dados daria injetada 0).
  const competencia = fechada ? competenciaPedida : base;
  const dia = `${competencia}-01`;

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
               consumo_compensavel_mes_kwh::float8 as consumo_compensavel_mes_kwh, energia_total_consumida_kwh::float8 as energia_total_consumida_kwh,
               consumo_compensado_medio_kwh::float8 as consumo_compensado_medio_kwh,
               atualizado_em
          from base_rateio_uc where competencia = ${`${base}-01`} and id_usina in ${sql(ids)}`
    : [];
  const energia = ids.length
    ? await sql<(Omit<LinhaEnergia, "competencia"> & { competencia: Date })[]>`
        select id_usina, competencia, injetada_kwh::float8 as injetada_kwh, estimada_kwh::float8 as estimada_kwh
          from base_energia_mensal
         where id_usina in ${sql(ids)}
           and competencia between ${`${somaMeses(competencia, -24)}-01`} and ${`${somaMeses(competencia, HORIZONTE_PREVISAO_TELA)}-01`}`
    : [];
  const linhas: LinhaEnergia[] = energia.map((e) => ({ ...e, competencia: `${mes(e.competencia)}-01` }));
  // média (Jan..competência) como no rateio; histórico de 24 meses para a previsão sazonal
  const doAno = linhas.filter((l) => l.competencia >= `${competencia.slice(0, 4)}-01-01` && l.competencia <= dia);
  // Relatório Gerencial: contratada e compensada das usinas sem o bloco Energia (locação)
  const gerencial = ids.length
    ? await sql<{ id_usina: number; competencia: Date; estimada_mwh: number | null; compensado_kwh: number | null; consumo_kwh: number | null }[]>`
        select id_usina, competencia, case when jsonb_typeof(somas->'NrGeracaoEstimada') = 'number' then (somas->>'NrGeracaoEstimada')::float8 end as estimada_mwh, compensado_kwh::float8 as compensado_kwh,
               consumo_kwh::float8 as consumo_kwh
          from base_relatorio_gerencial
         where id_usina in ${sql(ids)} and competencia between ${`${competencia.slice(0, 4)}-01-01`} and ${dia}`
    : [];
  const ger: LinhaGerencial[] = gerencial.map((g) => ({
    id_usina: g.id_usina,
    competencia: `${mes(g.competencia)}-01`,
    estimada_kwh: g.estimada_mwh != null ? g.estimada_mwh * 1000 : null,
    compensado_kwh: g.compensado_kwh,
    consumo_kwh: g.consumo_kwh,
  }));
  // contratada pela tabela de contratos da ALFA (regra ALFA); sem a tabela (migration 0009 ainda não aplicada), segue a base
  const contratos = new Map<number, number>();
  if (ids.length) {
    try {
      const cs = await sql<{ id_usina: number; contratada_kwh_mes: number }[]>`
        select id_usina, contratada_kwh_mes::float8 as contratada_kwh_mes from rateio_contratos where id_usina in ${sql(ids)}`;
      for (const c of cs) contratos.set(c.id_usina, c.contratada_kwh_mes);
    } catch (e) {
      // sem a tabela (ou banco instável): contratada da base, com aviso (a regra ALFA é a tabela)
      avisosFoto.push({ texto: `Tabela de contratos indisponível (${e instanceof Error ? e.message.slice(0, 80) : "falha"}): contratada = energia estimada da base.` });
    }
  }
  // UCs novas: base de faturas da empresa, a mais recente até a competência (rateio_ucs_candidatas, migration 0010).
  // A base é de uma empresa (as UCs são dela): com "todas as empresas" não entra.
  const candidatas: { linhas: LinhaCandidata[]; rotulo: string } = { linhas: [], rotulo: "" };
  const avisos0: AvisoEntrada[] = [];
  if (ids.length && empresa !== TODAS_EMPRESAS) {
    try {
      const [b] = await sql<{ competencia: Date | null; fonte: string | null }[]>`
        select max(competencia) as competencia, max(fonte) as fonte from rateio_ucs_candidatas where empresa = ${empresa} and competencia <= ${dia}`;
      if (b?.competencia) {
        const c = mes(b.competencia);
        candidatas.linhas = await sql<LinhaCandidata[]>`
          select instalacao, apelido, distribuidora, classe, compensavel_kwh_mes::float8 as compensavel_kwh_mes, saldo_kwh::float8 as saldo_kwh
            from rateio_ucs_candidatas where empresa = ${empresa} and competencia = ${`${c}-01`}`;
        candidatas.rotulo = `faturas ${c.slice(5)}/${c.slice(0, 4)}`;
        const idade = (Number(competencia.slice(0, 4)) - Number(c.slice(0, 4))) * 12 + Number(competencia.slice(5)) - Number(c.slice(5));
        if (idade > 2)
          avisos0.push({ texto: `Base de faturas das UCs novas é de ${c.slice(5)}/${c.slice(0, 4)}, ${idade} meses antes da foto: importe a base do mês para não incluir UC que já tem saldo.` });
      }
    } catch (e) {
      avisosFoto.push({ texto: `Base de faturas das UCs novas indisponível (${e instanceof Error ? e.message.slice(0, 80) : "falha"}): rateio sem UCs novas.` });
    }
  }
  // faturas por UC da foto (base_faturas, migrations 0011/0012): tarifa, "sem fatura" e UC sem média
  let faturas: LinhaFatura[] = [];
  if (ids.length) {
    try {
      faturas = await sql<LinhaFatura[]>`
        select id_usina, instalacao, consumo_kwh::float8 as consumo_kwh, compensado_kwh::float8 as compensado_kwh, tarifa_cativo::float8 as tarifa_cativo
          from base_faturas where competencia = ${dia} and id_usina in ${sql(ids)}`;
    } catch (e) {
      avisosFoto.push({ texto: `Faturas por UC indisponíveis (${e instanceof Error ? e.message.slice(0, 80) : "falha"}): sem a conferência UC a UC.` });
    }
  }
  // compensado nas faturas das UCs por usina e mês (ano até a competência): geração das usinas sem injeção na base
  const compensadoFaturas = new Map<number, { kwh: number; periodo: string }>();
  if (ids.length) {
    try {
      const cs = await sql<{ id_usina: number; c: string; kwh: number }[]>`
        select id_usina, to_char(competencia, 'YYYY-MM') as c, sum(compensado_kwh)::float8 as kwh
          from base_faturas where competencia between ${`${competencia.slice(0, 4)}-01-01`} and ${dia} and id_usina in ${sql(ids)}
         group by 1, 2 having sum(compensado_kwh) > 0`;
      for (const [id, v] of mediaCompensado(cs)) compensadoFaturas.set(id, v);
    } catch {
      // sem as faturas, segue sem esse proxy
    }
  }
  const { entrada, avisos } = montarEntrada(competencia, usinas, doAno, ucs, ger, contratos, candidatas, faturas, compensadoFaturas);
  if (fechada && entrada && ids.length) {
    try {
      const saldos = await sql<SaldoFatura[]>`
        select id_usina, instalacao, saldo_mensal_kwh::float8 as saldo_kwh from base_faturas where competencia = ${dia} and id_usina in ${sql(ids)}`;
      const t = saldoDasFaturas(entrada.ucs, saldos);
      avisos0.push({
        texto: `Competência ${mmaa(competenciaPedida)} já fechada e anterior à primeira foto guardada: percentuais vigentes da foto de ${mmaa(fechada)}, saldo das faturas de ${mmaa(competenciaPedida)} (${t.trocadas.toLocaleString("pt-BR")} UCs; ${t.semFatura.toLocaleString("pt-BR")} sem fatura no mês ficam com o saldo da foto).`,
      });
    } catch (e) {
      avisosFoto.push({ texto: `Saldo das faturas de ${mmaa(competenciaPedida)} indisponível (${e instanceof Error ? e.message.slice(0, 80) : "falha"}): saldo da foto de ${mmaa(fechada)}.` });
    }
  }
  // faturas paradas na base (fatura repetida e saldo zerado): vale o último saldo conhecido de cada UC
  const desdeParada = new Map<number, string>();
  if (entrada && ids.length) {
    try {
      const meses = mesesAte(competencia);
      const hist = await sql<FaturaMes[]>`
        select id_usina, instalacao, to_char(competencia, 'YYYY-MM') as competencia, consumo_kwh::float8 as consumo_kwh, saldo_mensal_kwh::float8 as saldo_kwh
          from base_faturas where competencia between ${`${meses[0]}-01`} and ${dia} and id_usina in ${sql(ids)}`;
      const paradas = detectarFaturasParadas(hist, competencia);
      for (const p of paradas) desdeParada.set(p.idUsina, p.desde);
      const repostos = reporSaldo(entrada.ucs, paradas);
      const nome = new Map(entrada.usinas.map((u) => [Number(u.id), u.nome]));
      const mesBR = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`;
      for (const p of paradas) {
        const mwh = Math.round((repostos.get(p.idUsina) ?? 0) / 1000);
        avisos0.push({
          usina: nome.get(p.idUsina) ?? String(p.idUsina),
          texto:
            mwh > 0
              ? `Faturas paradas na base desde ${mesBR(p.desde)} (a mesma fatura repetida, saldo zerado): usado o saldo de ${mesBR(p.ultimoBom)} das UCs (+${mwh.toLocaleString("pt-BR")} MWh). Confirme com a distribuidora antes de pedir o rateio.`
              : `Faturas repetidas na base desde ${mesBR(p.desde)} (mesmo consumo mês a mês): confira a leitura com a distribuidora.`,
        });
      }
    } catch (e) {
      avisosFoto.push({ texto: `Checagem de faturas paradas indisponível (${e instanceof Error ? e.message.slice(0, 80) : "falha"}).` });
    }
  }
  // histórico de consumo por UC (6 meses até a foto): cenário Estável e comparação em R$ no motor
  if (entrada && ids.length) {
    const meses = mesesAte(competencia);
    try {
      const brutos = await sql<(ConsumoMes & { u: number })[]>`
        select ltrim(instalacao, '0') as k, to_char(competencia, 'YYYY-MM') as c, max(consumo_kwh)::float8 as v, id_usina as u
          from base_faturas
         where competencia between ${`${meses[0]}-01`} and ${dia} and id_usina in ${sql(ids)} and consumo_kwh is not null
         group by 1, 2, 4`;
      // meses de fatura repetida (paradas na base) não entram no consumo histórico
      const consumos: ConsumoMes[] = brutos.filter((x) => !(desdeParada.has(x.u) && x.c >= desdeParada.get(x.u)!)).map(({ k, c, v }) => ({ k, c, v }));
      const { comHistorico } = anexarHistorico(entrada.ucs, consumos, meses);
      const nMeses = new Set(consumos.map((x) => x.c)).size;
      avisosFoto.push({
        texto: `Histórico de consumo para o cenário Estável: ${comHistorico.toLocaleString("pt-BR")} UC(s) com faturas em ${nMeses} de ${meses.length} meses (${meses[0].slice(5)}/${meses[0].slice(0, 4)} a ${competencia.slice(5)}/${competencia.slice(0, 4)}).`,
      });
    } catch (e) {
      avisosFoto.push({ texto: `Histórico de consumo por UC indisponível (${e instanceof Error ? e.message.slice(0, 80) : "falha"}): sem o cenário Estável.` });
    }
  }
  // economia líquida: tarifa × fração que cada kWh compensado tira de fato da fatura (Fio B, ICMS e encargos
  // medidos nas faturas dos 6 meses até a foto; ver fator-liquido.ts). Mesmo fator para todas as UCs da usina,
  // então não muda quem recebe crédito, só o valor em R$.
  let fatorLiq: number | null = null;
  if (entrada && ids.length) {
    const meses = mesesAte(competencia);
    try {
      const somas = await sql<SomaFaturasUsina[]>`
        select id_usina, count(*)::int as faturas,
               sum(custo_cativo_rs - fatura_recebida_rs)::float8 as reducao_rs, sum(tarifa_cativo * compensado_kwh)::float8 as bruto_rs
          from base_faturas
         where competencia between ${`${meses[0]}-01`} and ${dia} and id_usina in ${sql(ids)}
           and compensado_kwh > 0 and custo_cativo_rs > 0 and fatura_recebida_rs >= 0 and tarifa_cativo between 0.3 and 2.5
         group by 1`;
      const f = fatorLiquido(somas);
      if (f.geral != null) {
        fatorLiq = f.geral;
        for (const u of entrada.ucs) if (u.tarifaRsKwh > 0) u.tarifaRsKwh = Math.round(u.tarifaRsKwh * (f.porUsina.get(Number(u.usinaId)) ?? f.geral) * 1e5) / 1e5;
        avisosFoto.push({
          texto: `Economia líquida: cada kWh compensado tira ${(f.geral * 100).toFixed(0)}% da tarifa da fatura (${f.faturas.toLocaleString("pt-BR")} faturas de ${meses[0].slice(5)}/${meses[0].slice(0, 4)} a ${competencia.slice(5)}/${competencia.slice(0, 4)}); o resto é Fio B, ICMS e encargos que ficam na conta.`,
        });
      }
    } catch (e) {
      avisosFoto.push({ texto: `Fator da economia líquida indisponível (${e instanceof Error ? e.message.slice(0, 80) : "falha"}): economia pela tarifa cheia.` });
    }
  }
  avisos.unshift(...avisosFoto, ...avisos0);
  // previsão por tipo (sigla no nome) × local (UF da distribuidora); ver previsao-tipo.ts
  const prev = preverInjecaoPorTipo(linhas, competencia, HORIZONTE_PREVISAO_TELA, usinas);
  const previsao: EntradaDoBanco["previsao"] = [];
  for (const u of entrada?.usinas ?? []) {
    const p = prev.get(Number(u.id));
    if (!p) continue;
    previsao.push({ ...p, nome: u.nome });
    if (p.meses.length) u.injetadaPrevistaKwh = p.meses.slice(0, HORIZONTE_PREVISAO).map((m) => Math.round(m.previstaKwh));
  }
  if (base !== competenciaPedida && !fechada)
    avisos.unshift({ texto: `Sem UCs guardadas para ${competenciaPedida.slice(5)}/${competenciaPedida.slice(0, 4)}: rateio, média de injeção e previsão calculados com a foto de ${base.slice(5)}/${base.slice(0, 4)}.` });
  const ultima = ucs.reduce<Date | null>((m, u) => (!m || u.atualizado_em > m ? u.atualizado_em : m), null);
  const vigente = fotoVigente(usinas, ucs);
  return { entrada, competencia: competenciaPedida, competenciaDados: base, disponiveis, avisos, atualizadoEm: ultima ? ultima.toISOString() : null, previsao, empresa, empresas, foto: vigente, fatorLiquido: fatorLiq };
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

export interface CandidataImportada {
  instalacao: string;
  apelido?: string | null;
  distribuidora: string;
  uf?: string | null;
  classe?: string | null;
  compensavel_kwh_mes: number;
  consumo_kwh_mes?: number | null;
  saldo_kwh: number;
}

/**
 * Troca a base de UCs candidatas da competência (base de faturas do mês) pela enviada.
 * Só grava no banco da Aferi (rateio_ucs_candidatas); a base não é tocado.
 */
export async function importarCandidatas(
  competencia: string,
  fonte: string,
  ucs: CandidataImportada[],
  empresaDaBase: string = EMPRESA_PADRAO,
): Promise<{ gravadas: number; empresa: string }> {
  const sql = banco();
  if (!sql) throw new SemBanco();
  const empresa = empresaPedida(empresaDaBase);
  if (empresa === TODAS_EMPRESAS) throw new Error("a base de UCs candidatas é de uma empresa");
  const dia = `${competencia}-01`;
  const porInst = new Map<string, Record<string, string | number | null>>();
  for (const u of ucs) {
    const inst = u.instalacao.trim();
    if (!inst) continue;
    porInst.set(inst, {
      empresa,
      competencia: dia,
      instalacao: inst,
      apelido: u.apelido?.trim() || null,
      distribuidora: u.distribuidora.trim(),
      uf: u.uf?.trim() || null,
      classe: u.classe?.trim() || null,
      compensavel_kwh_mes: Math.max(0, u.compensavel_kwh_mes || 0),
      consumo_kwh_mes: u.consumo_kwh_mes ?? null,
      saldo_kwh: u.saldo_kwh || 0,
      fonte,
    });
  }
  const linhas = [...porInst.values()];
  await sql.begin(async (tx) => {
    await tx`delete from rateio_ucs_candidatas where empresa = ${empresa} and competencia = ${dia}`;
    for (let i = 0; i < linhas.length; i += 500) await tx`insert into rateio_ucs_candidatas ${tx(linhas.slice(i, i + 500))}`;
  });
  return { gravadas: linhas.length, empresa };
}

/** Bases de UCs candidatas guardadas: competência, fonte e quantas UCs por distribuidora. */
export async function resumoCandidatas() {
  const sql = banco();
  if (!sql) throw new SemBanco();
  const rows = await sql<{ empresa: string; competencia: Date; fonte: string; distribuidora: string; ucs: number; sem_saldo: number; compensavel_kwh_mes: number }[]>`
    select empresa, competencia, max(fonte) as fonte, distribuidora, count(*)::int as ucs, count(*) filter (where saldo_kwh <= 0)::int as sem_saldo,
           sum(compensavel_kwh_mes)::float8 as compensavel_kwh_mes
      from rateio_ucs_candidatas group by empresa, competencia, distribuidora order by empresa, competencia desc, ucs desc`;
  return rows.map((r) => ({ ...r, competencia: mes(r.competencia) }));
}

/**
 * Acompanhamento do último rateio salvo: o plano de saldo de cada usina contra o saldo real das fotos
 * da base guardadas depois dele (sem o sinal, como o export Unidade Rateio GD).
 */
export async function acompanhamentoDoUltimoRateio(): Promise<{ plano: PlanoSalvo | null; linhas: LinhaAcomp[]; atual: string | null }> {
  const sql = banco();
  if (!sql) throw new SemBanco();
  const [c] = await sql<{ id: number; competencia: Date; params: Record<string, unknown> | null; usinas: PlanoUsina[] | null }[]>`
    select id, competencia, resultado->'params' as params,
           (select jsonb_agg(jsonb_build_object('id', u->'id', 'nome', u->'nome', 'saldoPlanejadoKwh', u->'saldoPlanejadoKwh',
                                                'proximoRateio', u->'proximoRateio', 'mesesParaZerar', u->'mesesParaZerar', 'horizonteMeses', u->'horizonteMeses'))
              from jsonb_array_elements(resultado->'usinas') u) as usinas
      from rateio_gd_ciclos order by criado_em desc limit 1`;
  if (!c) return { plano: null, linhas: [], atual: null };
  const plano: PlanoSalvo = {
    id: Number(c.id),
    competencia: mes(c.competencia),
    mesesAteVigencia: Number(c.params?.mesesAteVigencia ?? 1) || 0,
    usinas: (c.usinas ?? []).map((u) => ({ ...u, id: String(u.id) })),
  };
  const ids = plano.usinas.map((u) => Number(u.id)).filter((n) => Number.isFinite(n));
  const reais = ids.length
    ? await sql<SaldoReal[]>`
        select id_usina, to_char(competencia, 'YYYY-MM') as competencia, sum(abs(saldo_kwh))::float8 as saldo_kwh
          from base_rateio_uc
         where competencia > ${`${plano.competencia}-01`} and id_usina in ${sql(ids)}
         group by 1, 2`
    : [];
  const [{ ultima } = { ultima: null }] = await sql<{ ultima: Date | null }[]>`select max(competencia) as ultima from base_rateio_uc`;
  const atual = ultima ? mes(ultima) : plano.competencia;
  return { plano, linhas: acompanhar(plano, reais, atual), atual };
}
