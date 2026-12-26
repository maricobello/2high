import "server-only";
/**
 * Entrada do motor a partir da carteira simulada (simulado.ts) e gravação dos rateios calculados
 * (tabela rateio_gd_ciclos, migration 0008). O protótipo não lê nenhum sistema externo.
 */
import { anexarHistorico, chaveInstalacao, mesesAte, type ConsumoMes } from "./estabilidade";
import { baseSimulada } from "./simulado";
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
import { escolherFoto, montarEntrada, type AvisoEntrada, type EntradaMotor, type LinhaEnergia, type LinhaCandidata, type LinhaFatura, type LinhaGerencial, type LinhaUsina } from "./entrada";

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
  const dados = baseSimulada();
  const nomeDe = new Map(dados.usinas.map((u) => [u.id_usina, u.nome]));
  // fotos guardadas por competência, só com as usinas da empresa (foto de outra empresa não conta)
  const cobertura = new Map<string, Set<number>>();
  const nomeDoId = new Map<number, string>();
  for (const [c, ucsDaFoto] of dados.fotos) {
    for (const u of ucsDaFoto) {
      const nome = nomeDe.get(u.id_usina) ?? null;
      if (!daEmpresa(nome, empresa)) continue;
      cobertura.set(c, (cobertura.get(c) ?? new Set()).add(u.id_usina));
      nomeDoId.set(u.id_usina, nome ?? `Usina ${u.id_usina}`);
    }
  }
  const disponiveis = [...cobertura.keys()].sort().reverse();
  const foto = escolherFoto(cobertura, competenciaPedida);
  // competência fechada antes da primeira foto: percentuais da foto seguinte, saldo das faturas do mês
  const fechada = !foto.base ? fotoPosterior(cobertura, competenciaPedida) : null;
  const base = foto.base ?? fechada;
  if (!base)
    return { entrada: null, competencia: competenciaPedida, competenciaDados: null, disponiveis, avisos: [], atualizadoEm: null, previsao: [], empresa, empresas: [] };
  const avisosFoto: AvisoEntrada[] = [{ texto: "Protótipo com dados simulados: carteira fictícia, sem ligação com sistemas reais." }];
  const mmaa = (c: string) => `${c.slice(5)}/${c.slice(0, 4)}`;
  if (foto.pulada)
    avisosFoto.push({
      texto: `A foto de ${mmaa(foto.pulada.competencia)} ainda está incompleta (${foto.pulada.usinas} de ${foto.pulada.esperadas} usinas): o rateio usa a foto de ${mmaa(base)}.`,
    });
  if (foto.faltando.length)
    avisosFoto.push({
      texto: `${foto.faltando.length} usina(s) da empresa sem UCs na foto de ${mmaa(base)} (ficam fora do rateio): ${foto.faltando.slice(0, 6).map((id) => nomeDoId.get(id)).join("; ")}${foto.faltando.length > 6 ? "…" : ""}.`,
    });
  // O rateio é sempre o da foto: competência pedida sem foto própria (ex.: mês futuro) usa a foto mais recente,
  // inclusive para a média de injeção (senão a média de um ano sem dados daria injetada 0).
  const competencia = fechada ? competenciaPedida : base;
  const dia = `${competencia}-01`;
  const ano = competencia.slice(0, 4);

  // usinas com UCs na foto; o rateio é de uma empresa por vez
  const ucsDaBase = dados.fotos.get(base) ?? [];
  const naFoto = new Set(ucsDaBase.map((u) => u.id_usina));
  const todas: LinhaUsina[] = dados.usinas.filter((u) => naFoto.has(u.id_usina));
  const empresas = contarEmpresas(todas.map((u) => u.nome));
  const usinas = todas.filter((u) => daEmpresa(u.nome, empresa));
  const ids = new Set(usinas.map((u) => u.id_usina));
  const ucs = ucsDaBase.filter((u) => ids.has(u.id_usina)).map((u) => ({ ...u }));
  const linhas: LinhaEnergia[] = dados.energia.filter(
    (e) => ids.has(e.id_usina) && e.competencia >= `${somaMeses(competencia, -24)}-01` && e.competencia <= `${somaMeses(competencia, HORIZONTE_PREVISAO_TELA)}-01`,
  );
  // média (Jan..competência) como no rateio; histórico de 24 meses para a previsão sazonal
  const doAno = linhas.filter((l) => l.competencia >= `${ano}-01-01` && l.competencia <= dia);
  const ger: LinhaGerencial[] = [];
  const contratos = new Map([...dados.contratos].filter(([id]) => ids.has(id)));
  // UCs novas: base de UCs candidatas da empresa (com "todas as empresas" não entra)
  const candidatas: { linhas: LinhaCandidata[]; rotulo: string } = { linhas: [], rotulo: "" };
  const avisos0: AvisoEntrada[] = [];
  if (ids.size && empresa !== TODAS_EMPRESAS) {
    candidatas.linhas = dados.candidatas.get(empresa) ?? [];
    candidatas.rotulo = `faturas ${mmaa(dados.ultima)}`;
  } else if (ids.size) {
    // sem o CNPJ do titular nos dois lados, juntar empresas mandaria UC de uma para usina de outra
    const n = [...dados.candidatas.values()].reduce((s, l) => s + l.length, 0);
    if (n) avisos0.push({ texto: `Todas as empresas: ${n.toLocaleString("pt-BR")} UCs novas ficam de fora (só entram no rateio de cada empresa, mesmo titular). Escolha uma empresa para incluí-las.` });
  }
  const faturasDe = (de: string, ate: string) => dados.faturas.filter((f) => ids.has(f.id_usina) && f.competencia >= de && f.competencia <= ate);
  // faturas por UC da foto: tarifa, "sem fatura" e UC sem média
  const faturasMes = faturasDe(competencia, competencia);
  const faturas: LinhaFatura[] = faturasMes.map((f) => ({
    id_usina: f.id_usina,
    instalacao: f.instalacao,
    consumo_kwh: f.consumo_kwh,
    compensado_kwh: f.compensado_kwh,
    tarifa_cativo: f.tarifa_cativo,
  }));
  // compensado nas faturas das UCs por usina e mês (ano até a competência): geração das usinas sem injeção registrada
  const porMes = new Map<string, { id_usina: number; c: string; kwh: number }>();
  for (const f of faturasDe(`${ano}-01`, competencia)) {
    const k = `${f.id_usina}|${f.competencia}`;
    const l = porMes.get(k) ?? { id_usina: f.id_usina, c: f.competencia, kwh: 0 };
    l.kwh += f.compensado_kwh;
    porMes.set(k, l);
  }
  const compensadoFaturas = mediaCompensado([...porMes.values()].filter((l) => l.kwh > 0));
  const { entrada, avisos } = montarEntrada(competencia, usinas, doAno, ucs, ger, contratos, candidatas, faturas, compensadoFaturas);
  if (fechada && entrada) {
    const saldos: SaldoFatura[] = faturasMes.map((f) => ({ id_usina: f.id_usina, instalacao: f.instalacao, saldo_kwh: f.saldo_mensal_kwh }));
    const t = saldoDasFaturas(entrada.ucs, saldos);
    avisos0.push({
      texto: `Competência ${mmaa(competenciaPedida)} já fechada e anterior à primeira foto guardada: percentuais vigentes da foto de ${mmaa(fechada)}, saldo das faturas de ${mmaa(competenciaPedida)} (${t.trocadas.toLocaleString("pt-BR")} UCs; ${t.semFatura.toLocaleString("pt-BR")} sem fatura no mês ficam com o saldo da foto).`,
    });
  }
  // faturas paradas (fatura repetida e saldo zerado): vale o último saldo conhecido de cada UC
  const desdeParada = new Map<number, string>();
  const meses = mesesAte(competencia);
  const doPeriodo = faturasDe(meses[0], competencia);
  if (entrada) {
    const hist: FaturaMes[] = doPeriodo.map((f) => ({ id_usina: f.id_usina, instalacao: f.instalacao, competencia: f.competencia, consumo_kwh: f.consumo_kwh, saldo_kwh: f.saldo_mensal_kwh }));
    const paradas = detectarFaturasParadas(hist, competencia);
    for (const p of paradas) desdeParada.set(p.idUsina, p.desde);
    const repostos = reporSaldo(entrada.ucs, paradas);
    const nome = new Map(entrada.usinas.map((u) => [Number(u.id), u.nome]));
    for (const p of paradas) {
      const mwh = Math.round((repostos.get(p.idUsina) ?? 0) / 1000);
      avisos0.push({
        usina: nome.get(p.idUsina) ?? String(p.idUsina),
        texto:
          mwh > 0
            ? `Faturas paradas desde ${mmaa(p.desde)} (a mesma fatura repetida, saldo zerado): usado o saldo de ${mmaa(p.ultimoBom)} das UCs (+${mwh.toLocaleString("pt-BR")} MWh). Confirme com a distribuidora antes de pedir o rateio.`
            : `Faturas repetidas desde ${mmaa(p.desde)} (mesmo consumo mês a mês): confira a leitura com a distribuidora.`,
      });
    }
  }
  // histórico de consumo por UC (6 meses até a foto): cenário Estável e comparação em R$ no motor
  if (entrada) {
    const maior = new Map<string, ConsumoMes>();
    for (const f of doPeriodo) {
      if (desdeParada.has(f.id_usina) && f.competencia >= desdeParada.get(f.id_usina)!) continue;
      const k = `${chaveInstalacao(f.instalacao)}|${f.competencia}`;
      const v = maior.get(k);
      if (!v || f.consumo_kwh > v.v) maior.set(k, { k: chaveInstalacao(f.instalacao), c: f.competencia, v: f.consumo_kwh });
    }
    const consumos = [...maior.values()];
    const { comHistorico } = anexarHistorico(entrada.ucs, consumos, meses);
    const nMeses = new Set(consumos.map((x) => x.c)).size;
    avisosFoto.push({
      texto: `Histórico de consumo para o cenário Estável: ${comHistorico.toLocaleString("pt-BR")} UC(s) com faturas em ${nMeses} de ${meses.length} meses (${mmaa(meses[0])} a ${mmaa(competencia)}).`,
    });
  }
  // economia líquida: tarifa × fração que cada kWh compensado tira de fato da fatura (Fio B, ICMS e encargos
  // medidos nas faturas dos 6 meses até a foto; ver fator-liquido.ts). Mesmo fator para todas as UCs da usina,
  // então não muda quem recebe crédito, só o valor em R$.
  let fatorLiq: number | null = null;
  if (entrada) {
    const somasPorUsina = new Map<number, SomaFaturasUsina>();
    for (const f of doPeriodo) {
      if (!(f.compensado_kwh > 0 && f.custo_cativo_rs > 0 && f.fatura_recebida_rs >= 0 && f.tarifa_cativo >= 0.3 && f.tarifa_cativo <= 2.5)) continue;
      const s = somasPorUsina.get(f.id_usina) ?? { id_usina: f.id_usina, faturas: 0, reducao_rs: 0, bruto_rs: 0 };
      s.faturas++;
      s.reducao_rs += f.custo_cativo_rs - f.fatura_recebida_rs;
      s.bruto_rs += f.tarifa_cativo * f.compensado_kwh;
      somasPorUsina.set(f.id_usina, s);
    }
    const f = fatorLiquido([...somasPorUsina.values()]);
    if (f.geral != null) {
      fatorLiq = f.geral;
      for (const u of entrada.ucs) if (u.tarifaRsKwh > 0) u.tarifaRsKwh = Math.round(u.tarifaRsKwh * (f.porUsina.get(Number(u.usinaId)) ?? f.geral) * 1e5) / 1e5;
      avisosFoto.push({
        texto: `Economia líquida: cada kWh compensado tira ${(f.geral * 100).toFixed(0)}% da tarifa da fatura (${f.faturas.toLocaleString("pt-BR")} faturas de ${mmaa(meses[0])} a ${mmaa(competencia)}); o resto é Fio B, ICMS e encargos que ficam na conta.`,
      });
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
    avisos.unshift({ texto: `Sem UCs guardadas para ${mmaa(competenciaPedida)}: rateio, média de injeção e previsão calculados com a foto de ${mmaa(base)}.` });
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
  return acompanhamentoDoPlano(plano);
}

/** Saldo real (fotos simuladas depois do rateio salvo) × planejado, sem banco: serve ao site e ao aplicativo offline. */
export function acompanhamentoDoPlano(plano: PlanoSalvo): { plano: PlanoSalvo; linhas: LinhaAcomp[]; atual: string } {
  const ids = new Set(plano.usinas.map((u) => Number(u.id)).filter((n) => Number.isFinite(n)));
  // saldo "real" = fotos simuladas dos meses depois do rateio salvo (sem o sinal)
  const dados = baseSimulada();
  const reais: SaldoReal[] = [];
  for (const [c, ucsDaFoto] of dados.fotos) {
    if (c <= plano.competencia) continue;
    const soma = new Map<number, number>();
    for (const u of ucsDaFoto) if (ids.has(u.id_usina)) soma.set(u.id_usina, (soma.get(u.id_usina) ?? 0) + Math.abs(u.saldo_kwh ?? 0));
    for (const [id_usina, saldo_kwh] of soma) reais.push({ id_usina, competencia: c, saldo_kwh });
  }
  const atual = dados.ultima > plano.competencia ? dados.ultima : plano.competencia;
  return { plano, linhas: acompanhar(plano, reais, atual), atual };
}
