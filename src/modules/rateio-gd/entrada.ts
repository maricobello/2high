/**
 * Monta a entrada do motor de rateio (Rust/wasm, engine/rateio-core) a partir do que o robô
 * guardou da base no Supabase (tabelas base_*, migration 0007). Função pura: testável sem banco.
 *
 * Regras (skill de rateio ALFA):
 *  - gerada/injetada = média mensal da injeção na base, de janeiro até a competência base,
 *    mostrando o período; mês zerado seguido de mês acumulado conta como fatura acumulada
 *    (entra no denominador). Sem injeção registrada: 0 (o motor sinaliza).
 *  - contratada = tabela de contratos da ALFA (rateio_contratos, "tabela do Analista"); sem
 *    contrato na tabela, a média da energia estimada da base no mesmo período. Divergência
 *    > 5% entre a tabela e a base vira aviso para conferir o cadastro na base.
 *  - saldo = foto da tela Unidade Rateio GD na competência; negativo é crédito com o sinal da distribuidora e vale sem o sinal (no motor).
 *  - UCs novas só da base de faturas do mês (rateio_ucs_candidatas, importada na Aferi): entram
 *    sem usina; o motor só aloca as sem saldo, na usina da mesma concessão que precisa de carga.
 *    Candidata que já está no rateio da base (qualquer usina) fica de fora: nenhuma UC em 2 usinas.
 *  - Faturas por UC (base_faturas, linhas do Relatório Gerencial da foto): UC sem média na base
 *    (UC nova) usa o compensável do mês ou o compensado da fatura, em vez de sair como "sem consumo";
 *    UC com rateio fora do relatório do mês, sem consumo no mês e sem histórico = sem fatura (zera);
 *    com histórico fica (fatura atrasada?), com aviso;
 *    tarifa da economia = tarifa cativo da fatura (a da lista do rateio não é tarifa cativo).
 *  - Usina sem o bloco Energia na Gestão de Usinas (ex.: locação): a contratada vem da energia
 *    estimada do Relatório Gerencial do mesmo base (MWh → kWh) e a gerada da energia compensada
 *    nele; a injetada fica 0 para o motor usar o proxy 100% da gerada e sinalizar (V12).
 */
import { distribuidoraCanonica, distribuidoraDoNome } from "./distribuidora";
import { empresaDoNome } from "./empresa";

export interface LinhaUsina {
  id_usina: number;
  nome: string | null;
  apelido: string | null;
  distribuidora: string | null;
}

export interface LinhaEnergia {
  id_usina: number;
  /** AAAA-MM-01 */
  competencia: string;
  injetada_kwh: number | null;
  estimada_kwh: number | null;
}

/** Totais do Relatório Gerencial da usina na competência (base_relatorio_gerencial). */
export interface LinhaGerencial {
  id_usina: number;
  /** AAAA-MM-01 */
  competencia: string;
  /** NrGeracaoEstimada do relatório, em kWh (o base dá em MWh). */
  estimada_kwh: number | null;
  compensado_kwh: number | null;
  /** consumo das faturas das UCs da usina no mês (kWh): referência para conferir o compensável */
  consumo_kwh?: number | null;
}

/** Σ compensável das UCs da usina mais de 3× acima (ou abaixo) do consumo das faturas do mês: conferir na base. */
export const FATOR_DIVERGENCIA_FATURAS = 3;

/** UC candidata da base de faturas (rateio_ucs_candidatas). */
export interface LinhaCandidata {
  instalacao: string;
  apelido: string | null;
  distribuidora: string;
  classe: string | null;
  compensavel_kwh_mes: number | null;
  saldo_kwh: number | null;
}

export interface LinhaUc {
  id_usina: number;
  instalacao: string;
  instalacao_formatada: string | null;
  apelido: string | null;
  subgrupo: string | null;
  percentual: number | null;
  saldo_kwh: number | null;
  consumo_compensavel_medio_kwh: number | null;
  rs_kwh: number | null;
  /** referências para conferir a média (opcionais): compensável do mês, energia consumida, compensado médio */
  consumo_compensavel_mes_kwh?: number | null;
  energia_total_consumida_kwh?: number | null;
  consumo_compensado_medio_kwh?: number | null;
}

/** Fatura da UC na competência da foto (base_faturas: linha do Relatório Gerencial da base). */
export interface LinhaFatura {
  id_usina: number;
  instalacao: string;
  consumo_kwh: number | null;
  compensado_kwh: number | null;
  tarifa_cativo: number | null;
}

/** Tarifa cativo da fatura plausível (R$/kWh): fora disso vale a da lista do rateio. */
const TARIFA_FATURA_MIN = 0.3;
const TARIFA_FATURA_MAX = 2.5;

/** Média acima de 20× o maior consumo de referência da UC (e de 10 MWh/mês) é implausível: dado corrompido na base. */
export const FATOR_COMPENSAVEL_IMPLAUSIVEL = 20;
const COMPENSAVEL_MIN_CONFERIDO = 10_000;

/**
 * Consumo compensável médio da UC para o cálculo. A base às vezes traz a média corrompida (ex.: UC B3 de
 * 8,9 MWh/mês com média de 1.774 MWh/mês); aí vale o maior entre o compensável do mês e o compensado médio.
 * Só no nosso cálculo: nada muda na base.
 */
export function compensavelDaUc(u: LinhaUc, fatura?: LinhaFatura | null): { kwh: number; corrigido: boolean; motivo?: "implausivel" | "sem_media" } {
  const media = Math.max(0, Number(u.consumo_compensavel_medio_kwh) || 0);
  const mes = Math.max(0, Number(u.consumo_compensavel_mes_kwh) || 0);
  const total = Math.max(0, Number(u.energia_total_consumida_kwh) || 0);
  const compensado = Math.max(0, Number(u.consumo_compensado_medio_kwh) || 0);
  const fatConsumo = Math.max(0, Number(fatura?.consumo_kwh) || 0);
  const fatCompensado = Math.max(0, Number(fatura?.compensado_kwh) || 0);
  const ref = Math.max(mes, total, compensado, fatConsumo);
  if (media > COMPENSAVEL_MIN_CONFERIDO && ref > 0 && media > FATOR_COMPENSAVEL_IMPLAUSIVEL * ref) {
    // vale o compensável do mês ou o compensado; sem nenhum dos dois, o consumo do mês (a UC consome: não zera)
    const usado = Math.max(mes, compensado, fatCompensado) || Math.max(total, fatConsumo);
    return { kwh: usado, corrigido: true, motivo: "implausivel" };
  }
  // sem média na base (UC nova, sem histórico), mas consumiu no mês: não é "sem consumo compensável"
  if (media <= 0) {
    const doMes = mes > 0 ? mes : fatCompensado;
    if (doMes > 0) return { kwh: doMes, corrigido: true, motivo: "sem_media" };
  }
  return { kwh: media, corrigido: false };
}

export interface EntradaMotor {
  competencia: string;
  usinas: {
    id: string;
    nome: string;
    distribuidora: string;
    cliente: string;
    contratadaKwhMes: number;
    geradaMediaKwh: number;
    injetadaMediaKwh: number;
    periodoMedia: string;
    potenciaKw: number;
    modalidade: string;
    titularCnpjRaiz: string;
    /** Injeção prevista mês a mês a partir do mês seguinte (kWh); vazio = média. */
    injetadaPrevistaKwh?: number[];
    /** Meses do período com a fatura da usina lida na base (injeção registrada) × meses do período. */
    faturaUsina?: { meses: number; periodo: number };
  }[];
  ucs: {
    instalacao: string;
    apelido: string;
    /** null = UC nova da base de faturas. */
    usinaId: string | null;
    pctAtual: number;
    saldoKwh: number;
    compensavelKwhMes: number;
    distribuidora: string;
    ativa: boolean;
    temFatura: boolean;
    subgrupo: string;
    tarifaRsKwh: number;
    fixaZero: boolean;
    titularCnpjRaiz: string;
    /** Compensável estimado mês a mês (faturas por UC, 6 meses até a foto); null = mês sem fatura. */
    historicoCompensavelKwh?: (number | null)[];
  }[];
  params?: Record<string, unknown>;
}

export interface AvisoEntrada {
  usina?: string;
  texto: string;
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const n = (v: unknown) => {
  const x = typeof v === "string" ? Number(v) : (v as number);
  return typeof x === "number" && Number.isFinite(x) ? x : 0;
};
const r2 = (v: number) => Math.round(v * 100) / 100;
/** Instalação só com dígitos e sem zeros à esquerda (mesma UC em grafias diferentes). */
export const chaveUc = (s: string) => String(s || "").replace(/\D/g, "").replace(/^0+/, "");
const mwhTxt = (kwh: number) => (kwh / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 });

/** "jan–nov/26" (ou "nov/26" com um mês só). */
export function rotuloPeriodo(inicio: string, fim: string): string {
  const [ai, mi] = inicio.split("-").map(Number);
  const [af, mf] = fim.split("-").map(Number);
  const f = `${MESES[mf - 1]}/${String(af).slice(2)}`;
  if (ai === af && mi === mf) return f;
  return ai === af ? `${MESES[mi - 1]}–${f}` : `${MESES[mi - 1]}/${String(ai).slice(2)}–${f}`;
}

/**
 * Média mensal de janeiro até a base, do primeiro ao último mês com injeção. Mês zerado (ou sem linha) no meio
 * só conta se vier seguido de fatura acumulada (≥ 1,4× a mediana); sem isso é falta de leitura na base e fica
 * fora da média (`semLeitura`), como na projeção.
 */
export function mediaDoPeriodo(linhas: LinhaEnergia[], competencia: string) {
  const fim = competencia.slice(0, 7);
  const ini = `${fim.slice(0, 4)}-01`;
  const doPeriodo = linhas
    .map((l) => ({ ...l, mes: l.competencia.slice(0, 7) }))
    .filter((l) => l.mes >= ini && l.mes <= fim)
    .sort((a, b) => a.mes.localeCompare(b.mes));
  const comInjecao = doPeriodo.filter((l) => l.injetada_kwh != null);
  if (!comInjecao.length) {
    const est = doPeriodo.filter((l) => l.estimada_kwh != null);
    return { injetada: 0, contratada: est.length ? est.reduce((s, l) => s + n(l.estimada_kwh), 0) / est.length : 0, periodo: "", meses: 0, semLeitura: 0 };
  }
  // começa no primeiro mês com injeção > 0 (antes disso a usina não injetava), salvo fatura
  // acumulada: mês zerado seguido de um mês bem acima dos seguintes (≥ 1,4× a mediana) entra junto
  const positivos = comInjecao.filter((l) => n(l.injetada_kwh) > 0);
  let primeiro = positivos[0]?.mes ?? comInjecao[0].mes;
  const anterior = comInjecao.filter((l) => l.mes < primeiro).at(-1);
  const resto = positivos.slice(1).map((l) => n(l.injetada_kwh)).sort((x, y) => x - y);
  const med = resto.length ? resto[Math.floor((resto.length - 1) / 2)] : 0;
  if (anterior && n(anterior.injetada_kwh) === 0 && med > 0 && n(positivos[0].injetada_kwh) >= 1.4 * med) primeiro = anterior.mes;
  // zeros no fim (fatura ainda não lida) não entram na média
  const ultimo = (positivos.at(-1) ?? comInjecao[comInjecao.length - 1]).mes;
  const [a1, m1] = primeiro.split("-").map(Number);
  const [a2, m2] = ultimo.split("-").map(Number);
  const janela = doPeriodo.filter((l) => l.mes >= primeiro && l.mes <= ultimo);
  // mês a mês da janela (mês sem linha = zerado); o zerado só conta se o mês seguinte for fatura acumulada
  const porMes = new Map(janela.map((l) => [l.mes, n(l.injetada_kwh)]));
  const todos = Array.from({ length: (a2 - a1) * 12 + (m2 - m1) + 1 }, (_, i) => {
    const t = a1 * 12 + (m1 - 1) + i;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
  });
  const pos = todos.map((m) => porMes.get(m) ?? 0).filter((v) => v > 0).sort((x, y) => x - y);
  const medJanela = pos.length ? pos[Math.floor((pos.length - 1) / 2)] : 0;
  let meses = 0;
  let semLeitura = 0;
  todos.forEach((m, i) => {
    if ((porMes.get(m) ?? 0) > 0) return void meses++;
    let j = i + 1;
    while (j < todos.length && (porMes.get(todos[j]) ?? 0) === 0) j++;
    const acumulada = j < todos.length && medJanela > 0 && (porMes.get(todos[j]) ?? 0) >= 1.4 * medJanela;
    if (acumulada || m === primeiro) meses++;
    else semLeitura++;
  });
  const injetada = janela.reduce((s, l) => s + n(l.injetada_kwh), 0) / Math.max(1, meses);
  const est = janela.filter((l) => l.estimada_kwh != null);
  const contratada = est.length ? est.reduce((s, l) => s + n(l.estimada_kwh), 0) / est.length : 0;
  return { injetada, contratada, periodo: rotuloPeriodo(primeiro, ultimo), meses, semLeitura };
}

/** Foto com menos de 90% das usinas das fotos recentes da empresa = coleta ainda em andamento. */
export const COBERTURA_MINIMA_FOTO = 0.9;

/**
 * Competência da foto do rateio: a mais recente até a pedida que tem as usinas da empresa. Uma foto nova
 * ainda incompleta (coleta em andamento: menos de 90% das usinas das 3 fotos mais recentes) é pulada.
 * Devolve também as usinas das fotos recentes que não estão na foto escolhida.
 */
export function escolherFoto(
  cobertura: Map<string, Set<number>>,
  pedida: string,
): { base: string | null; pulada: { competencia: string; usinas: number; esperadas: number } | null; faltando: number[] } {
  const candidatas = [...cobertura.keys()].filter((c) => c <= pedida && (cobertura.get(c)?.size ?? 0) > 0).sort().reverse();
  if (!candidatas.length) return { base: null, pulada: null, faltando: [] };
  const recentes = candidatas.slice(0, 3);
  const esperadas = Math.max(...recentes.map((c) => cobertura.get(c)!.size));
  const base = recentes.find((c) => cobertura.get(c)!.size >= COBERTURA_MINIMA_FOTO * esperadas) ?? candidatas[0];
  const pulada = base !== candidatas[0] ? { competencia: candidatas[0], usinas: cobertura.get(candidatas[0])!.size, esperadas } : null;
  const naBase = cobertura.get(base)!;
  const vistas = new Set(recentes.flatMap((c) => [...cobertura.get(c)!]));
  return { base, pulada, faltando: [...vistas].filter((id) => !naBase.has(id)).sort((a, b) => a - b) };
}

/** Percentual da base em p.p. (0–100): se a usina soma ≤ 1,5, veio em fração. */
export function emPontosPercentuais(ucs: LinhaUc[]): Map<number, number> {
  const soma = new Map<number, number>();
  for (const u of ucs) soma.set(u.id_usina, (soma.get(u.id_usina) ?? 0) + n(u.percentual));
  const fator = new Map<number, number>();
  // fração soma ~1 (até 1,5 com sobra de cadastro); em p.p. soma ~100
  for (const [id, s] of soma) fator.set(id, s > 0 && s <= 1.5 ? 100 : 1);
  return fator;
}

export function montarEntrada(
  competencia: string,
  usinas: LinhaUsina[],
  energia: LinhaEnergia[],
  ucs: LinhaUc[],
  gerencial: LinhaGerencial[] = [],
  /** Energia contratada (kWh/mês) pela tabela de contratos, por id da usina. */
  contratos: Map<number, number> = new Map(),
  /** Base de UCs candidatas (faturas do mês) e o rótulo dela, para as UCs novas. */
  candidatas: { linhas: LinhaCandidata[]; rotulo: string } = { linhas: [], rotulo: "" },
  /** Faturas por UC da competência da foto (base_faturas). */
  faturas: LinhaFatura[] = [],
  /** Energia compensada nas faturas das UCs da usina, média dos meses com compensação no ano (kWh/mês e período). */
  compensadoFaturas: Map<number, { kwh: number; periodo: string }> = new Map(),
): { entrada: EntradaMotor; avisos: AvisoEntrada[] } {
  const avisos: AvisoEntrada[] = [];
  const comUcs = new Set(ucs.map((u) => u.id_usina));
  const porUsina = new Map<number, LinhaEnergia[]>();
  for (const e of energia) porUsina.set(e.id_usina, [...(porUsina.get(e.id_usina) ?? []), e]);
  const fim = competencia.slice(0, 7);
  const gerDoAno = new Map<number, LinhaGerencial[]>();
  for (const g of gerencial) {
    const m = g.competencia.slice(0, 7);
    if (m < `${fim.slice(0, 4)}-01` || m > fim) continue;
    gerDoAno.set(g.id_usina, [...(gerDoAno.get(g.id_usina) ?? []), g]);
  }
  const lista = usinas.filter((u) => comUcs.has(u.id_usina));
  // UC de usina que não está no cadastro: cria a usina com o id, para não sumir do rateio
  for (const id of comUcs) if (!lista.some((u) => u.id_usina === id)) lista.push({ id_usina: id, nome: `Usina ${id}`, apelido: null, distribuidora: null });

  const distr = new Map<number, string>();
  const saida: EntradaMotor["usinas"] = lista
    .sort((a, b) => (a.apelido || a.nome || "").localeCompare(b.apelido || b.nome || "", "pt-BR"))
    .map((u) => {
      const nome = (u.apelido || u.nome || `Usina ${u.id_usina}`).trim();
      const d = (u.distribuidora || "").trim() || distribuidoraDoNome(u.nome || "");
      distr.set(u.id_usina, d);
      const m = mediaDoPeriodo(porUsina.get(u.id_usina) ?? [], competencia);
      const ger = gerDoAno.get(u.id_usina) ?? [];
      const media = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
      const meses = ger.map((g) => g.competencia.slice(0, 7)).sort();
      const periodoGer = meses.length ? rotuloPeriodo(meses[0], meses[meses.length - 1]) : "";
      let gerada = m.injetada;
      let injetada = m.injetada;
      let periodo = m.periodo;
      const estGer = media(ger.filter((g) => n(g.estimada_kwh) > 0).map((g) => n(g.estimada_kwh)));
      const contratadabase = m.contratada || estGer;
      const contrato = n(contratos.get(u.id_usina));
      let contratada = contratadabase;
      if (contrato > 0) {
        contratada = contrato;
        if (contratadabase > 0 && Math.abs(contratadabase / contrato - 1) > 0.05)
          avisos.push({ usina: nome, texto: `contratada = tabela de contratos (${mwhTxt(contrato)} MWh/mês); a base tem ${mwhTxt(contratadabase)} MWh/mês: conferir o cadastro na base.` });
      } else if (!m.contratada) {
        if (estGer > 0) avisos.push({ usina: nome, texto: `sem o bloco Energia na Gestão de Usinas: contratada = energia estimada do Relatório Gerencial da base (${periodoGer}).` });
        else avisos.push({ usina: nome, texto: "sem energia contratada na tabela de contratos nem na base: o motor aponta contrato zerado." });
      }
      // sem injeção no ano: sem linha na base ou só meses zerados
      if (!m.meses || !(m.injetada > 0)) {
        const comp = media(ger.filter((g) => n(g.compensado_kwh) > 0).map((g) => n(g.compensado_kwh)));
        if (comp > 0) {
          // sem injeção na base: gerada = energia compensada (o que chegou às UCs); o motor usa 100% da gerada e sinaliza o proxy
          gerada = comp;
          injetada = 0;
          periodo = periodoGer;
          avisos.push({ usina: nome, texto: `sem injeção no bloco Energia da base: gerada estimada pela energia compensada do Relatório Gerencial (${periodoGer}), injetada = proxy 100% da gerada.` });
        } else if ((compensadoFaturas.get(u.id_usina)?.kwh ?? 0) > 0) {
          // nem Relatório Gerencial: gerada = soma do compensado nas faturas das UCs (piso da geração; o excedente vira saldo)
          const cf = compensadoFaturas.get(u.id_usina)!;
          gerada = cf.kwh;
          injetada = 0;
          periodo = cf.periodo;
          avisos.push({ usina: nome, texto: `sem injeção na base no ano: gerada estimada pela energia compensada nas faturas das UCs (${cf.periodo}), injetada = proxy 100% da gerada. Confira a geração com a distribuidora.` });
        } else avisos.push({ usina: nome, texto: "sem injeção registrada na base no ano: rode a coleta ou confira a Gestão de Usinas." });
      }
      if (m.semLeitura > 0)
        avisos.push({ usina: nome, texto: `${m.semLeitura} mês(es) com injeção zerada na base sem fatura acumulada depois (falta de leitura): fora da média de injeção (${m.meses} meses com leitura em ${m.periodo}).` });
      if (!d) avisos.push({ usina: nome, texto: "sem distribuidora na base nem no nome da usina: fica fora de transferências de UCs." });
      return {
        id: String(u.id_usina),
        nome,
        distribuidora: d,
        cliente: /\bTIM\b/i.test(`${u.nome} ${u.apelido}`) ? "ALFA" : empresaDoNome(u.nome),
        contratadaKwhMes: r2(contratada),
        geradaMediaKwh: r2(gerada),
        injetadaMediaKwh: r2(injetada),
        periodoMedia: periodo,
        faturaUsina: m.meses ? { meses: m.meses, periodo: m.meses + m.semLeitura } : { meses: 0, periodo: 0 },
        potenciaKw: 0,
        modalidade: "autoconsumo_remoto",
        titularCnpjRaiz: "",
      };
    });

  const fator = emPontosPercentuais(ucs);
  const nomeUsina = new Map(saida.map((x) => [Number(x.id), x.nome]));
  // faturas da foto por usina e instalação (mesma UC em grafias diferentes: sem zeros à esquerda)
  const fatPorUc = new Map<string, LinhaFatura>();
  const usinasComFatura = new Set<number>();
  for (const f of faturas) {
    fatPorUc.set(`${f.id_usina}|${chaveUc(f.instalacao)}`, f);
    usinasComFatura.add(f.id_usina);
  }
  const faturaDa = (u: LinhaUc) => fatPorUc.get(`${u.id_usina}|${chaveUc(u.instalacao)}`) ?? null;
  type Conta = { n: number; base: number; usado: number };
  const conta = () => new Map<number, Conta>();
  const corrigidas = conta();
  const semMedia = conta();
  const semFatura = conta();
  const faturaAtrasada = conta();
  const somar = (m: Map<number, Conta>, id: number, base: number, usado: number) => {
    const k = m.get(id) ?? { n: 0, base: 0, usado: 0 };
    m.set(id, { n: k.n + 1, base: k.base + base, usado: k.usado + usado });
  };
  let tarifasDaFatura = 0;
  const porUc = ucs.map((u) => {
    const f = faturaDa(u);
    const c = compensavelDaUc(u, f);
    if (c.motivo === "implausivel") somar(corrigidas, u.id_usina, n(u.consumo_compensavel_medio_kwh), c.kwh);
    if (c.motivo === "sem_media" && n(u.percentual) > 0) somar(semMedia, u.id_usina, 0, c.kwh);
    // fora das faturas do mês: a usina tem o relatório do mês, a UC tem rateio, não aparece nele e não consumiu no mês.
    // Sem histórico (sem média) = sem fatura (zera). Com histórico, a fatura pode estar só atrasada: fica, com aviso.
    const foraDasFaturas =
      n(u.percentual) > 0 && usinasComFatura.has(u.id_usina) && !f && n(u.energia_total_consumida_kwh) <= 0 && n(u.consumo_compensavel_mes_kwh) <= 0;
    const temFatura = !(foraDasFaturas && c.kwh <= 0);
    if (!temFatura) somar(semFatura, u.id_usina, 0, 0);
    else if (foraDasFaturas) somar(faturaAtrasada, u.id_usina, c.kwh, 0);
    const tf = n(f?.tarifa_cativo);
    const tarifa = tf >= TARIFA_FATURA_MIN && tf <= TARIFA_FATURA_MAX ? tf : n(u.rs_kwh);
    if (tarifa === tf && tf > 0) tarifasDaFatura++;
    return { kwh: c.kwh, temFatura, tarifa };
  });
  const compensavel = porUc.map((x) => x.kwh);
  const nomeDe = (id: number) => nomeUsina.get(id) ?? String(id);
  for (const [id, k] of corrigidas)
    avisos.push({
      usina: nomeDe(id),
      texto: `${k.n} UC(s) com consumo compensável médio implausível na base (${mwhTxt(k.base)} MWh/mês, mais de ${FATOR_COMPENSAVEL_IMPLAUSIVEL}× o consumo da própria UC): no cálculo vale o compensável do mês ou o compensado médio (${mwhTxt(k.usado)} MWh/mês); conferir na base.`,
    });
  for (const [id, k] of semMedia)
    avisos.push({
      usina: nomeDe(id),
      texto: `${k.n} UC(s) sem média de consumo compensável na base (UC sem histórico), mas com consumo no mês: no cálculo vale o compensável do mês ou o compensado da fatura (${mwhTxt(k.usado)} MWh/mês), em vez de zerar por falta de consumo.`,
    });
  for (const [id, k] of semFatura)
    avisos.push({
      usina: nomeDe(id),
      texto: `${k.n} UC(s) com rateio sem fatura em ${competencia.slice(5, 7)}/${competencia.slice(0, 4)} (fora do Relatório Gerencial, sem consumo no mês e sem histórico): saem como "sem fatura"; conferir na base.`,
    });
  for (const [id, k] of faturaAtrasada)
    avisos.push({
      usina: nomeDe(id),
      texto: `${k.n} UC(s) com rateio fora das faturas de ${competencia.slice(5, 7)}/${competencia.slice(0, 4)} e sem consumo no mês, mas com histórico (${mwhTxt(k.base)} MWh/mês): mantidas (fatura atrasada?); conferir na base.`,
    });
  if (faturas.length)
    avisos.push({
      texto: `Faturas por UC de ${competencia.slice(5, 7)}/${competencia.slice(0, 4)}: ${usinasComFatura.size} usina(s) e ${faturas.length.toLocaleString("pt-BR")} UC(s) conferidas; ${tarifasDaFatura.toLocaleString("pt-BR")} UC(s) com a tarifa cativo da fatura na economia.`,
    });
  else if (ucs.length)
    avisos.push({ texto: `Sem faturas por UC de ${competencia.slice(5, 7)}/${competencia.slice(0, 4)} no banco: sem a conferência UC a UC (tarifa cativo e "sem fatura"); a coleta diária as guarda.` });
  // validação pelas faturas: Σ compensável usado no cálculo (UCs com rateio) × consumo das faturas da competência
  const consumoFaturas = new Map(gerencial.filter((g) => g.competencia.slice(0, 7) === competencia && n(g.consumo_kwh) > 0).map((g) => [g.id_usina, n(g.consumo_kwh)]));
  const somaComp = new Map<number, number>();
  ucs.forEach((u, i) => {
    if (n(u.percentual) > 0) somaComp.set(u.id_usina, (somaComp.get(u.id_usina) ?? 0) + compensavel[i]);
  });
  for (const [id, fat] of consumoFaturas) {
    const comp = somaComp.get(id) ?? 0;
    if (comp > 0 && (comp > FATOR_DIVERGENCIA_FATURAS * fat || fat > FATOR_DIVERGENCIA_FATURAS * comp))
      avisos.push({
        usina: nomeUsina.get(id) ?? String(id),
        texto: `consumo compensável das UCs (${mwhTxt(comp)} MWh/mês, média da base) ${comp > fat ? "acima" : "abaixo"} de ${FATOR_DIVERGENCIA_FATURAS}× o consumo das faturas de ${competencia.slice(5)}/${competencia.slice(0, 4)} (${mwhTxt(fat)} MWh): conferir as médias e as faturas na base.`,
      });
  }
  // uma grafia por UC: a mesma instalação escrita de jeitos diferentes em usinas diferentes ("0001234567" e
  // "1.234.567") vira a mesma string, para o motor achar a duplicidade (nenhuma UC em 2 usinas)
  const grafiaDe = (u: LinhaUc) => u.instalacao_formatada?.trim() || u.instalacao;
  const grafias = new Map<string, Set<string>>();
  for (const u of ucs) {
    const k = chaveUc(u.instalacao) || grafiaDe(u);
    grafias.set(k, (grafias.get(k) ?? new Set()).add(grafiaDe(u)));
  }
  const grafiaUnica = new Map([...grafias].map(([k, g]) => [k, [...g].sort()[0]]));
  const unificadas = [...grafias.values()].filter((g) => g.size > 1).length;
  if (unificadas)
    avisos.push({ texto: `${unificadas.toLocaleString("pt-BR")} UC(s) com a instalação escrita de jeitos diferentes entre usinas: tratadas como a mesma UC (nenhuma UC com rateio em 2 usinas).` });
  const saidaUcs: EntradaMotor["ucs"] = ucs.map((u, i) => ({
    instalacao: grafiaUnica.get(chaveUc(u.instalacao) || grafiaDe(u)) ?? grafiaDe(u),
    apelido: (u.apelido || "").trim(),
    usinaId: String(u.id_usina),
    pctAtual: Math.round(n(u.percentual) * (fator.get(u.id_usina) ?? 1) * 10000) / 10000,
    saldoKwh: n(u.saldo_kwh),
    compensavelKwhMes: compensavel[i],
    distribuidora: distr.get(u.id_usina) ?? "",
    ativa: true,
    temFatura: porUc[i].temFatura,
    subgrupo: (u.subgrupo || "").trim(),
    tarifaRsKwh: porUc[i].tarifa,
    fixaZero: false,
    titularCnpjRaiz: "",
  }));

  // UCs novas: candidatas da base de faturas nas concessões que têm usina; fora as que já estão no rateio
  if (candidatas.linhas.length) {
    const noRateio = new Set(ucs.map((u) => chaveUc(u.instalacao)));
    // canônica → grafia usada nas usinas (o motor casa a UC nova com a usina pela distribuidora)
    const concessoes = new Map(saida.filter((u) => u.distribuidora).map((u) => [distribuidoraCanonica(u.distribuidora), u.distribuidora]));
    let foraConcessao = 0;
    let jaNoRateio = 0;
    const vistas = new Set<string>();
    for (const c of candidatas.linhas) {
      const chave = chaveUc(c.instalacao);
      const d = distribuidoraCanonica(c.distribuidora);
      if (!chave || vistas.has(chave)) continue;
      vistas.add(chave);
      if (noRateio.has(chave)) {
        jaNoRateio++;
        continue;
      }
      if (!concessoes.has(d)) {
        foraConcessao++;
        continue;
      }
      saidaUcs.push({
        instalacao: c.instalacao.trim(),
        apelido: (c.apelido || "").trim(),
        usinaId: null,
        pctAtual: 0,
        saldoKwh: n(c.saldo_kwh),
        compensavelKwhMes: n(c.compensavel_kwh_mes),
        distribuidora: concessoes.get(d)!,
        ativa: true,
        temFatura: true,
        subgrupo: (c.classe || "").trim(),
        tarifaRsKwh: 0,
        fixaZero: false,
        titularCnpjRaiz: "",
      });
    }
    const entram = saidaUcs.filter((u) => u.usinaId === null).length;
    avisos.push({
      texto: `UCs novas: ${entram.toLocaleString("pt-BR")} candidatas da base de faturas (${candidatas.rotulo}) nas concessões das usinas; ${jaNoRateio.toLocaleString("pt-BR")} já estão no rateio da base e ${foraConcessao.toLocaleString("pt-BR")} são de concessões sem usina desta empresa. O motor só inclui as sem saldo, na usina da concessão que precisa de carga.`,
    });
  }

  return { entrada: { competencia: competencia.slice(0, 7), usinas: saida, ucs: saidaUcs }, avisos };
}
