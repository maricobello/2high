/**
 * Carteira fictícia de geração distribuída para o protótipo: usinas, UCs, rateio vigente mês a mês,
 * energia injetada (36 meses), contratos, faturas por UC e UCs candidatas. Nada aqui vem de sistema
 * real: nomes, instalações e números são sorteados com semente fixa, então a mesma data gera sempre
 * a mesma carteira. O formato das linhas é o mesmo que a montagem da entrada (entrada.ts) espera.
 *
 * A carteira traz de propósito os casos que as regras tratam: usina com performance baixa, usina com
 * carga abaixo do mínimo, UC com saldo de mais de 12 meses, UC sem consumo, UC em duas usinas,
 * saldo com sinal trocado, usina sem injeção registrada no ano, mês zerado seguido de mês acumulado
 * e faturas paradas (a mesma fatura repetida com saldo zerado).
 */
import { perfilClimatologico } from "./clima";
import type { LinhaCandidata, LinhaEnergia, LinhaUc, LinhaUsina } from "./entrada";
import { regiaoDaUf, tipoDaUsina, ufDaUsina, type TipoUsina } from "./tipo-usina";

export interface FaturaSimulada {
  id_usina: number;
  instalacao: string;
  /** AAAA-MM */
  competencia: string;
  consumo_kwh: number;
  compensado_kwh: number;
  tarifa_cativo: number;
  saldo_mensal_kwh: number;
  custo_cativo_rs: number;
  fatura_recebida_rs: number;
}

export type UcFoto = LinhaUc & { atualizado_em: Date };

export interface BaseSimulada {
  /** Última competência com foto (AAAA-MM): o mês anterior ao de geração. */
  ultima: string;
  usinas: LinhaUsina[];
  /** Foto do rateio vigente por competência (AAAA-MM). */
  fotos: Map<string, UcFoto[]>;
  /** Energia mensal por usina (competencia AAAA-MM-01). */
  energia: LinhaEnergia[];
  /** Energia contratada (kWh/mês) por usina. */
  contratos: Map<number, number>;
  /** UCs candidatas (sem rateio) por empresa, da última competência. */
  candidatas: Map<string, LinhaCandidata[]>;
  faturas: FaturaSimulada[];
  geradaEm: Date;
}

export const EMPRESAS_SIMULADAS = ["ALFA", "BETA"] as const;
/** Meses com foto do rateio guardada. */
export const MESES_FOTO = 12;
/** Meses de faturas antes da primeira foto (competência já fechada, sem foto). */
const MESES_FATURA_ANTES = 2;
const MESES_ENERGIA = 36;

// ------------------------------------------------------------------ sorteio com semente
function gerador(semente: number) {
  let a = semente >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return {
    u,
    normal,
    entre: (a0: number, b0: number) => a0 + (b0 - a0) * u(),
    inteiro: (a0: number, b0: number) => Math.floor(a0 + (b0 - a0 + 1) * u()),
    escolher: <T>(xs: readonly T[]) => xs[Math.floor(u() * xs.length)],
  };
}

export const somaMes = (c: string, k: number) => {
  const [a, m] = c.split("-").map(Number);
  const t = a * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

// ------------------------------------------------------------------ cadastro fictício
const LUGARES = [
  "SERRA AZUL", "VALE VERDE", "CAMPO ALTO", "LAGOA CLARA", "PEDRA CLARA", "BOA SOMBRA", "RIO MANSO", "SOL POENTE",
  "CHAPADA VIVA", "MORRO DOURADO", "CAMPINA NOVA", "VARZEA LONGA", "BREJO SECO", "COLINA BRANCA", "ESTRELA DO SUL",
  "MIRANTE", "AURORA", "HORIZONTE", "PRIMAVERA", "CRISTAL", "ALVORADA", "SERENO", "BOA BRISA", "TABULEIRO",
  "VEREDA", "CASCALHO", "CANTO VERDE", "PASSO FUNDO NOVO", "LAJEDO", "CAATINGA BELA", "SANTO ROQUE", "MATA CLARA",
];
const GERADORAS = ["SOLARIS", "HELIONOVA", "VENTURA", "AQUARIA", "TERRAVIVA"];
const ROMANOS = ["I", "II", "III", "IV", "V", "VI"];
/** Distribuidoras usadas na carteira fictícia (nomes públicos das concessões) e faixa de tarifa (R$/kWh). */
const CONCESSOES: { nome: string; tarifa: [number, number]; peso: number }[] = [
  { nome: "CEMIG", tarifa: [0.86, 0.98], peso: 5 },
  { nome: "CPFL PAULISTA", tarifa: [0.74, 0.86], peso: 4 },
  { nome: "LIGHT", tarifa: [0.92, 1.06], peso: 4 },
  { nome: "ENEL RJ", tarifa: [0.9, 1.04], peso: 3 },
  { nome: "COELBA", tarifa: [0.8, 0.92], peso: 3 },
  { nome: "CELESC", tarifa: [0.7, 0.82], peso: 2 },
  { nome: "EQUATORIAL GO", tarifa: [0.78, 0.9], peso: 2 },
  { nome: "CELPE", tarifa: [0.82, 0.95], peso: 2 },
];
const SIGLA: Record<Exclude<TipoUsina, "desconhecido">, string> = { solar: "UFV", hidro: "CGH", termica: "UTE", eolica: "EOL" };

interface UsinaSim {
  linha: LinhaUsina;
  tipo: Exclude<TipoUsina, "desconhecido">;
  contratada: number;
  performance: number;
  /** Meses de operação até a última competência. */
  operacao: number;
  semInjecaoNoAno: boolean;
  mesAcumulado: boolean;
  faturasParadas: boolean;
  tarifa: [number, number];
  /** Carga (consumo compensável ÷ contratada) desejada. */
  carga: number;
  fatorLiquido: number;
}

interface UcSim {
  idUsina: number;
  instalacao: string;
  formatada: string;
  apelido: string;
  subgrupo: string;
  base: number;
  sazonal: number;
  fase: number;
  tarifa: number;
  saldo0: number;
  pct: number;
  /** Mês (índice na janela de faturas) em que a UC parou de consumir; -1 = consome sempre. */
  parouEm: number;
  saldoComSinal: boolean;
}

const fmtInst = (d: string) => `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}-${d.slice(8)}`;

function montarCarteira(g: ReturnType<typeof gerador>) {
  const usinas: UsinaSim[] = [];
  const lugares = [...LUGARES];
  let id = 100;
  const pesoTotal = CONCESSOES.reduce((s, c) => s + c.peso, 0);
  const concessao = () => {
    let r = g.u() * pesoTotal;
    for (const c of CONCESSOES) if ((r -= c.peso) <= 0) return c;
    return CONCESSOES[0];
  };
  const quantas: Record<string, number> = { ALFA: 24, BETA: 6 };
  for (const emp of EMPRESAS_SIMULADAS) {
    for (let i = 0; i < quantas[emp]; i++) {
      id++;
      const c = concessao();
      const r = g.u();
      const tipo: UsinaSim["tipo"] = r < 0.8 ? "solar" : r < 0.9 ? "hidro" : r < 0.95 ? "termica" : "eolica";
      const lugar = lugares.splice(g.inteiro(0, lugares.length - 1), 1)[0] ?? `LOCAL ${id}`;
      const romano = g.escolher(ROMANOS);
      const sigla = SIGLA[tipo];
      const nome = `${emp} ${g.escolher(GERADORAS)} ${c.nome} ${sigla} ${lugar} ${romano}`;
      const titulo = lugar.toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase());
      const apelido = `${emp.slice(0, 3)}${String(id).padStart(3, "0")}_${sigla} - ${titulo} ${ROMANOS.indexOf(romano) + 1}`;
      const contratada = Math.round((tipo === "solar" ? g.entre(60_000, 320_000) : g.entre(180_000, 520_000)) / 100) * 100;
      usinas.push({
        linha: { id_usina: id, nome, apelido, distribuidora: c.nome },
        tipo,
        contratada,
        performance: g.u() < 0.18 ? g.entre(0.62, 0.78) : g.entre(0.86, 1.12),
        operacao: g.u() < 0.25 ? g.inteiro(14, 30) : MESES_ENERGIA + 12,
        semInjecaoNoAno: false,
        mesAcumulado: false,
        faturasParadas: false,
        tarifa: c.tarifa,
        carga: g.u() < 0.15 ? g.entre(0.75, 0.88) : g.entre(1, 1.18),
        fatorLiquido: g.entre(0.72, 0.8),
      });
    }
  }
  // casos de qualidade de dados, sempre na empresa padrão
  const alfa = usinas.filter((u) => u.linha.nome!.startsWith("ALFA ") && u.tipo === "solar");
  alfa[2].semInjecaoNoAno = true;
  alfa[5].mesAcumulado = true;
  alfa[8].faturasParadas = true;
  return usinas;
}

function montarUcs(g: ReturnType<typeof gerador>, usinas: UsinaSim[]): UcSim[] {
  const ucs: UcSim[] = [];
  const usadas = new Set<string>();
  const novaInst = () => {
    let d = "";
    do d = String(g.inteiro(1_000_000_000, 9_999_999_999)).padStart(10, "0");
    while (usadas.has(d));
    usadas.add(d);
    return d;
  };
  let seq = 0;
  for (const us of usinas) {
    const uf = ufDaUsina(us.linha.distribuidora) ?? "XX";
    const emp = us.linha.nome!.split(" ")[0];
    const alvo = us.contratada * us.carga;
    const doUsina: UcSim[] = [];
    let soma = 0;
    while (soma < alvo) {
      const grande = g.u() < 0.08;
      const base = grande ? g.entre(9_000, 40_000) : Math.exp(g.normal() * 0.55 + Math.log(2_200));
      const d = novaInst();
      seq++;
      const r = g.u();
      // saldo inicial em meses de consumo: maioria baixo; alguns acima de 12 meses (devem zerar)
      const meses = r < 0.45 ? 0 : r < 0.85 ? g.entre(0.2, 3) : r < 0.96 ? g.entre(3, 10) : g.entre(13, 24);
      doUsina.push({
        idUsina: us.linha.id_usina,
        instalacao: g.u() < 0.3 ? `00${d}` : d,
        formatada: fmtInst(d),
        apelido: `${emp} ${grande ? "CENTRO DE DADOS" : g.u() < 0.5 ? "LOJA" : "ANTENA"} ${uf}${String(seq).padStart(4, "0")}`,
        subgrupo: grande ? "A4" : "B3",
        base,
        sazonal: g.entre(0.04, 0.22),
        fase: g.entre(0, 2 * Math.PI),
        tarifa: Math.round(g.entre(us.tarifa[0], us.tarifa[1]) * 1e5) / 1e5,
        saldo0: base * meses,
        pct: 0,
        parouEm: g.u() < 0.02 ? g.inteiro(4, 10) : -1,
        saldoComSinal: g.u() < 0.3,
      });
      soma += base;
    }
    // rateio vigente: proporcional ao consumo com distorção (o rateio "de planilha" que o motor melhora)
    const pesos = doUsina.map((u) => u.base * Math.exp(g.normal() * 0.35));
    const tot = pesos.reduce((a, b) => a + b, 0);
    let resto = 100;
    doUsina.forEach((u, i) => {
      u.pct = i === doUsina.length - 1 ? Math.round(resto * 100) / 100 : Math.max(0.01, Math.round((pesos[i] / tot) * 10000) / 100);
      resto -= u.pct;
    });
    if (doUsina[doUsina.length - 1].pct <= 0) doUsina[doUsina.length - 1].pct = 0.01;
    ucs.push(...doUsina);
  }
  return ucs;
}

/** Fator sazonal médio 1 do consumo da UC no mês (1–12). */
const consumoDoMes = (u: UcSim, mes: number, ruido: number) => Math.max(0, u.base * (1 + u.sazonal * Math.sin(((mes - 1) / 12) * 2 * Math.PI + u.fase)) * ruido);
const disponibilidade = (u: UcSim) => (u.subgrupo === "A4" ? 0 : 100);

let cache: { chave: string; base: BaseSimulada } | null = null;

/** Carteira fictícia completa, com a última foto no mês anterior a `hoje`. */
export function baseSimulada(hoje: Date = new Date()): BaseSimulada {
  const ultima = somaMes(`${hoje.getUTCFullYear()}-${String(hoje.getUTCMonth() + 1).padStart(2, "0")}`, -1);
  if (cache?.chave === ultima) return cache.base;
  const g = gerador(20_261);
  const usinas = montarCarteira(g);
  const ucs = montarUcs(g, usinas);
  const porId = new Map(usinas.map((u) => [u.linha.id_usina, u]));

  // ---- energia mensal (36 meses até a última foto, mais 12 de estimada futura)
  const energia: LinhaEnergia[] = [];
  const injecao = new Map<string, number>();
  const anoUltima = ultima.slice(0, 4);
  for (const us of usinas) {
    const uf = ufDaUsina(us.linha.distribuidora);
    const tipo = tipoDaUsina(us.linha.nome).tipo;
    const perfil = perfilClimatologico(tipo, regiaoDaUf(uf), uf).perfil;
    const sigma = us.tipo === "solar" ? 0.07 : us.tipo === "hidro" ? 0.22 : us.tipo === "eolica" ? 0.14 : 0.05;
    let ar = 0;
    let guardado = 0;
    for (let k = -(MESES_ENERGIA - 1); k <= 12; k++) {
      const c = somaMes(ultima, k);
      const m = Number(c.slice(5));
      const estimada = Math.round(us.contratada * perfil[m - 1]);
      let injetada: number | null = null;
      if (k <= 0) {
        ar = (us.tipo === "hidro" ? 0.73 : 0.66) * ar + g.normal() * sigma;
        const anos = (MESES_ENERGIA + k) / 12;
        const operando = MESES_ENERGIA + k > MESES_ENERGIA - us.operacao;
        injetada = operando ? Math.round(estimada * us.performance * Math.exp(ar) * (1 - 0.005 * anos)) : 0;
        if (us.semInjecaoNoAno && c.slice(0, 4) === anoUltima) {
          injecao.set(`${us.linha.id_usina}|${c}`, injetada);
          injetada = 0;
        } else injecao.set(`${us.linha.id_usina}|${c}`, injetada);
        // mês sem leitura seguido do acumulado (dois meses na mesma fatura)
        if (us.mesAcumulado && k === -4) {
          guardado = injetada;
          injetada = 0;
        } else if (us.mesAcumulado && k === -3) injetada += guardado;
      }
      energia.push({ id_usina: us.linha.id_usina, competencia: `${c}-01`, injetada_kwh: injetada, estimada_kwh: estimada });
    }
  }

  // ---- SCEE mês a mês por UC: faturas e fotos
  const inicioFatura = somaMes(ultima, -(MESES_FOTO - 1) - MESES_FATURA_ANTES);
  const meses = Array.from({ length: MESES_FOTO + MESES_FATURA_ANTES }, (_, i) => somaMes(inicioFatura, i));
  const primeiraFoto = somaMes(ultima, -(MESES_FOTO - 1));
  const fotos = new Map<string, UcFoto[]>();
  const faturas: FaturaSimulada[] = [];
  const historico = new Map<UcSim, { comp: number[]; compensado: number[] }>();
  const saldo = new Map<UcSim, number>(ucs.map((u) => [u, u.saldo0]));
  const ultimaFatura = new Map<UcSim, FaturaSimulada>();
  meses.forEach((c, idx) => {
    const m = Number(c.slice(5));
    const foto: UcFoto[] = [];
    for (const u of ucs) {
      const us = porId.get(u.idUsina)!;
      const gerada = injecao.get(`${u.idUsina}|${c}`) ?? 0;
      const parou = u.parouEm >= 0 && idx >= u.parouEm;
      const consumo = parou ? 0 : Math.round(consumoDoMes(u, m, Math.exp(g.normal() * 0.06)));
      const compensavel = Math.max(0, consumo - disponibilidade(u));
      const credito = (u.pct / 100) * gerada;
      const s0 = saldo.get(u)!;
      const compensado = Math.min(credito + s0, compensavel);
      const s1 = s0 + credito - compensado;
      saldo.set(u, s1);
      const h = historico.get(u) ?? { comp: [], compensado: [] };
      h.comp.push(compensavel);
      h.compensado.push(compensado);
      historico.set(u, h);
      const parada = us.faturasParadas && idx >= meses.length - 2 && !u.instalacao.endsWith("7");
      const anterior = ultimaFatura.get(u);
      const fat: FaturaSimulada =
        parada && anterior
          ? { ...anterior, competencia: c, saldo_mensal_kwh: 0 }
          : {
              id_usina: u.idUsina,
              instalacao: u.instalacao,
              competencia: c,
              consumo_kwh: consumo,
              compensado_kwh: Math.round(compensado),
              tarifa_cativo: u.tarifa,
              saldo_mensal_kwh: Math.round(s1),
              custo_cativo_rs: Math.round(consumo * u.tarifa * 100) / 100,
              fatura_recebida_rs: Math.round((consumo * u.tarifa - compensado * u.tarifa * us.fatorLiquido) * 100) / 100,
            };
      ultimaFatura.set(u, fat);
      faturas.push(fat);
      if (c < primeiraFoto) continue;
      const ultimos = (xs: number[]) => xs.slice(-12);
      const media = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
      const saldoFoto = parada ? 0 : Math.round(s1);
      foto.push({
        id_usina: u.idUsina,
        instalacao: u.instalacao,
        instalacao_formatada: u.formatada,
        apelido: u.apelido,
        subgrupo: u.subgrupo,
        percentual: u.pct,
        saldo_kwh: u.saldoComSinal ? -saldoFoto : saldoFoto,
        consumo_compensavel_medio_kwh: Math.round(media(ultimos(h.comp))),
        rs_kwh: u.tarifa,
        consumo_compensavel_mes_kwh: compensavel,
        energia_total_consumida_kwh: consumo,
        consumo_compensado_medio_kwh: Math.round(media(ultimos(h.compensado))),
        atualizado_em: new Date(Date.UTC(Number(c.slice(0, 4)), m, 6, 12)),
      });
    }
    if (c >= primeiraFoto) fotos.set(c, foto);
  });

  // ---- UC em duas usinas da mesma concessão (cadastro duplicado): entra também na foto de outra usina
  const porConcessao = new Map<string, UsinaSim[]>();
  for (const us of usinas) {
    const k = `${us.linha.nome!.split(" ")[0]}|${us.linha.distribuidora}`;
    porConcessao.set(k, [...(porConcessao.get(k) ?? []), us]);
  }
  const pares = [...porConcessao.values()].filter((l) => l.length > 1).slice(0, 3);
  for (const [a, b] of pares) {
    const copiar = ucs.filter((u) => u.idUsina === a.linha.id_usina).slice(0, 2);
    for (const foto of fotos.values()) {
      for (const u of copiar) {
        const linha = foto.find((f) => f.instalacao === u.instalacao && f.id_usina === u.idUsina);
        if (linha) foto.push({ ...linha, id_usina: b.linha.id_usina, instalacao: u.formatada, percentual: 0.5 });
      }
    }
  }

  // ---- UCs candidatas (sem rateio), da última competência, por empresa
  const candidatas = new Map<string, LinhaCandidata[]>();
  for (const emp of EMPRESAS_SIMULADAS) {
    const dists = [...new Set(usinas.filter((u) => u.linha.nome!.startsWith(`${emp} `)).map((u) => u.linha.distribuidora!))];
    const linhas: LinhaCandidata[] = [];
    const n = emp === "ALFA" ? 140 : 30;
    for (let i = 0; i < n; i++) {
      const dist = dists[i % dists.length];
      const d = String(g.inteiro(1_000_000_000, 9_999_999_999));
      const comp = Math.round(Math.exp(g.normal() * 0.5 + Math.log(2_500)));
      linhas.push({
        instalacao: d,
        apelido: `${emp} LOJA ${ufDaUsina(dist) ?? "XX"}${String(9000 + i)}`,
        distribuidora: dist,
        classe: "B3",
        compensavel_kwh_mes: comp,
        saldo_kwh: g.u() < 0.85 ? 0 : Math.round(comp * g.entre(1, 6)),
      });
    }
    candidatas.set(emp, linhas);
  }

  const base: BaseSimulada = {
    ultima,
    usinas: usinas.map((u) => u.linha),
    fotos,
    energia,
    contratos: new Map(usinas.map((u) => [u.linha.id_usina, u.contratada])),
    candidatas,
    faturas,
    geradaEm: new Date(),
  };
  cache = { chave: ultima, base };
  return base;
}

/** Mês fechado anterior ao atual (AAAA-MM): competência padrão das telas e do MCP. */
export function competenciaAnterior(hoje: Date = new Date()): string {
  return somaMes(`${hoje.getUTCFullYear()}-${String(hoje.getUTCMonth() + 1).padStart(2, "0")}`, -1);
}

/** Resumo da carteira simulada (para a tela e o MCP). */
export function resumoSimulado() {
  const b = baseSimulada();
  const ucs = b.fotos.get(b.ultima) ?? [];
  return {
    ultima_foto: b.ultima,
    competencias: [...b.fotos.keys()].sort(),
    empresas: EMPRESAS_SIMULADAS.map((e) => ({ nome: e, usinas: b.usinas.filter((u) => u.nome?.startsWith(`${e} `)).length })),
    ucs_na_ultima_foto: ucs.length,
    faturas: b.faturas.length,
  };
}
