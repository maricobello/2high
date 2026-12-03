import "server-only";
/**
 * Leitura dos dados de GD do Orange pelos mesmos endereços que as telas usam (só consulta):
 *  - usinas do usuário ............ GET  /cadastrousinagd/usinausuario
 *  - UCs do rateio (Unidade Rateio) POST /unidaderateiogd/getpercentualrateiobyidsusina {usinaIds, competencia}
 *  - Relatório Gerencial ........... GET  /GestaoUsinaGD/GetClientesUsina/{id} e /GestaoUsinaGD/List
 *
 * Nunca chama ações de gravação do Orange (aprovar versão, recalcular, abrir cadeado, importar…).
 */
import { ClienteOrange, ErroOrange } from "./cliente";

export interface UsinaGd {
  id: number;
  nome: string;
  apelido: string;
  distribuidora: string;
}

export interface UcRateio {
  usinaId: number;
  usina: string;
  idUnidade: string;
  instalacao: string;
  apelido: string;
  subgrupo: string;
  pct: number;
  saldoKwh: number;
  compensavelKwh: number;
  compensadoKwh: number;
  rsKwh: number;
}

export interface TotaisGerencial {
  ucs: number;
  consumoKwh: number;
  compensadoKwh: number;
  saldoKwh: number;
  custoCativoRs: number;
  faturaRecebidaRs: number;
  economiaRs: number;
  custoGdRs: number;
}

export interface LinhaGerencial {
  id: string;
  nova: string;
  antiga: string;
  apelido: string;
  pct: number;
  consumoKwh: number;
  compensadoKwh: number;
  tarifa: number;
  minimoRs: number;
  /** Modelo do relatório (TipoRemuneracaoVariavel). */
  modelo: number | null;
  saldoMensalKwh: number;
  /** Custo cativo: fatura simulada (ou consumo × tarifa cativo no modelo TIM). */
  custoCativoRs: number;
  faturaRecebidaRs: number;
  custoGdRs: number;
  economiaRs: number;
}

export interface GerencialUsina {
  usinaId: number;
  usina: string;
  competencia: string;
  cliente: string;
  status: "ok" | "nao_processado" | "sem_dados";
  totais: TotaisGerencial;
  /** Modelos de relatório do Orange (TipoRemuneracaoVariavel) presentes na usina. */
  regras?: number[];
  /** Soma de cada coluna numérica do relatório (para conferir com a tela do Orange). */
  somas?: Record<string, number>;
  /** Bloco Energia da tela Gestão de Usinas (12 meses até a competência). */
  painel?: Record<string, number | string>;
  painelErro?: string;
  /** Rateio automático feito pelo robô (mesmo cálculo da tela do Rateio GD). */
  rateio?: { ucs: number; metodo: string; status: string; compensadoAtualKwh: number; compensadoPropostoKwh: number; ganhoKwhAno: number; cargaContratoPct: number | null; saldoFinalAtualKwh: number; saldoFinalPropostoKwh: number; avisos: string[]; chave: string };
  rateioErro?: string;
}

type Obj = Record<string, unknown>;

/** "1.234,56" / "R$ 1.234,56" / 1234.56 → número. */
export function numeroOrange(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v !== "string") return 0;
  const s = v.replace(/R\$|%|kwh/gi, "").replace(/\s/g, "");
  if (!s || s === "-" || s === "--") return 0;
  // formato brasileiro: "1.234,56"; sem vírgula, "3.239.006" e "400.000" são milhares ("0.880" segue decimal)
  const milhar = /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s);
  const n = s.includes(",") || milhar ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s);
  return Number.isFinite(n) ? n : 0;
}

const campo = (o: Obj, ...nomes: string[]): unknown => {
  for (const n of nomes) if (o[n] != null && o[n] !== "") return o[n];
  return undefined;
};
// primeiro valor diferente de zero entre os nomes: o Orange às vezes manda o campo numérico
// zerado e o valor certo só na versão formatada (_F)
const num = (o: Obj, ...nomes: string[]) => {
  for (const n of nomes) {
    const v = numeroOrange(o[n]);
    if (v !== 0) return v;
  }
  return 0;
};
const txt = (o: Obj, ...nomes: string[]) => String(campo(o, ...nomes) ?? "").trim();

/** MM/AAAA a partir de AAAA-MM. */
export const mesAno = (competencia: string) => {
  const [a, m] = competencia.split("-");
  return `${m}/${a}`;
};

async function pedirJson(c: ClienteOrange, caminho: string, init: RequestInit = {}): Promise<Obj> {
  const res = await c.pedir(caminho, { ...init, headers: { Accept: "application/json, text/javascript, */*", "X-Requested-With": "XMLHttpRequest", ...(init.headers as Record<string, string>) } });
  const tipo = res.headers.get("content-type") ?? "";
  const corpo = await res.text();
  if (!res.ok) throw new ErroOrange(`Orange respondeu ${res.status} em ${caminho.split("?")[0]}.`);
  if (!/json/i.test(tipo) && /<html|id="loginform"/i.test(corpo)) throw new ErroOrange(`O Orange devolveu uma página em vez de dados em ${caminho.split("?")[0]} (sessão expirada?).`);
  try {
    return JSON.parse(corpo) as Obj;
  } catch {
    throw new ErroOrange(`Resposta inesperada do Orange em ${caminho.split("?")[0]}.`);
  }
}

const lista = (j: Obj): Obj[] => {
  const d = (j.data ?? j) as unknown;
  return Array.isArray(d) ? (d as Obj[]) : [];
};

export function lerUsinas(j: Obj): UsinaGd[] {
  const vistos = new Map<number, UsinaGd>();
  for (const r of lista(j)) {
    const id = Number(campo(r, "Id_Usina", "id_Usina", "IdUsina"));
    if (!Number.isFinite(id) || vistos.has(id)) continue;
    vistos.set(id, { id, nome: txt(r, "Tx_NomeUsina", "NomeUsina", "Tx_Nome"), apelido: txt(r, "Tx_Apelido"), distribuidora: txt(r, "DistribuidoraApelido", "DistribuidoraNome") });
  }
  return [...vistos.values()];
}

export async function listarUsinas(c: ClienteOrange): Promise<UsinaGd[]> {
  return lerUsinas(await pedirJson(c, "/cadastrousinagd/usinausuario"));
}

export function lerUcs(j: Obj, usinas: UsinaGd[]): UcRateio[] {
  const nomes = new Map(usinas.map((u) => [u.id, u.nome]));
  return lista(j)
    .map((r) => {
      const usinaId = Number(campo(r, "id_Usina", "Id_Usina"));
      return {
        usinaId,
        usina: nomes.get(usinaId) ?? txt(r, "Tx_NomeUsina"),
        idUnidade: txt(r, "Id_Empresa"),
        instalacao: txt(r, "Nr_Numero_Instalacao", "Nr_Instalacao"),
        apelido: txt(r, "Tx_Apelido"),
        subgrupo: txt(r, "Tx_SubGrupo"),
        pct: num(r, "Nr_Percentual", "Nr_Percentual_F"),
        saldoKwh: num(r, "Nr_Saldo_Kwh", "Nr_Saldo_Kwh_F"),
        compensavelKwh: num(r, "Nr_MediaConsumoCompensavel_Kwh", "Nr_MediaConsumoCompensavel_Kwh_F"),
        compensadoKwh: num(r, "Nr_MediaEnergiaCompensada_Kwh", "Nr_MediaEnergiaCompensada_Kwh_F"),
        rsKwh: num(r, "Nr_RsKwh", "Nr_RsKwh_F"),
      };
    })
    .filter((u) => u.instalacao && /\d/.test(u.instalacao));
}

/** UCs do rateio (tela Unidade Rateio GD) das usinas, na competência AAAA-MM. */
export async function ucsDoRateio(c: ClienteOrange, usinas: UsinaGd[], competencia: string): Promise<UcRateio[]> {
  if (!usinas.length) return [];
  const j = await pedirJson(c, "/unidaderateiogd/getpercentualrateiobyidsusina", {
    method: "POST",
    body: JSON.stringify({ usinaIds: usinas.map((u) => u.id), competencia: mesAno(competencia) }),
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
  return lerUcs(j, usinas);
}

const linhasDoRelatorio = (j: Obj): Obj[] => {
  const d = (j.data ?? {}) as Obj;
  const grupos = Array.isArray(d.list) ? (d.list as Obj[]) : [];
  return grupos.flatMap((g) => (Array.isArray(g.aaData) ? (g.aaData as Obj[]) : []));
};

/** Modelos de relatório da TIM no Orange (TipoRemuneracaoVariavel 40 a 43). */
export const REGRAS_TIM = new Set([40, 41, 42, 43]);

/** Custo cativo, fatura recebida, custo da GD e economia de uma linha, pela regra do modelo (ver somarGerencial). */
function valoresDaLinha(r: Obj, tim: boolean) {
  const recebida = num(r, "NrFaturaRecebida");
  if (tim) {
    const cativo = num(r, "NrEnergiaTotalConsumida") * num(r, "NrTarifaCativo", "NrTarifaDefault");
    const gd = num(r, "NrFaturaUsina") + num(r, "Locacao") + num(r, "OperacaoManutencao") + num(r, "AluguelTerreno");
    return { cativo, recebida, gd, economia: cativo - recebida - gd };
  }
  return { cativo: num(r, "NrFaturaSimulada"), recebida, gd: num(r, "Nr_DespesaTotal_Final"), economia: num(r, "NrEconomiaUC") };
}

const gruposDoRelatorio = (j: Obj): Obj[] => {
  const d = (j.data ?? {}) as Obj;
  return Array.isArray(d.list) ? (d.list as Obj[]) : [];
};

export function linhasGerencial(j: Obj): LinhaGerencial[] {
  return gruposDoRelatorio(j)
    .flatMap((g) => {
      const modelo = Number.isFinite(Number(g.TipoRemuneracaoVariavel)) ? Number(g.TipoRemuneracaoVariavel) : null;
      const tim = modelo != null && REGRAS_TIM.has(modelo);
      return (Array.isArray(g.aaData) ? (g.aaData as Obj[]) : []).map((r) => {
        const v = valoresDaLinha(r, tim);
        return {
          id: txt(r, "Id_Empresa", "Id"),
          nova: txt(r, "UnidadeConsumidoraNova", "UnidadeConsumidora", "Nr_Instalacao"),
          antiga: txt(r, "UnidadeConsumidoraAntiga"),
          apelido: txt(r, "Tx_Apelido"),
          pct: num(r, "PercentualRateioCompetencia"),
          consumoKwh: num(r, "NrEnergiaTotalConsumida"),
          compensadoKwh: num(r, "NrEnergiaCompensada"),
          tarifa: num(r, "NrTarifaCativo", "NrTarifaDefault"),
          minimoRs: num(r, "NrValorConsumoMinimo"),
          modelo,
          saldoMensalKwh: num(r, "NrSaldoMensal"),
          custoCativoRs: v.cativo,
          faturaRecebidaRs: v.recebida,
          custoGdRs: v.gd,
          economiaRs: v.economia,
        };
      });
    })
    .filter((l) => /\d/.test(l.nova));
}

/**
 * Totais do Relatório Gerencial. No modelo TIM o Orange não traz custo cativo nem economia prontos:
 * custo cativo = consumo × tarifa cativo; custo GD = demanda (fatura da usina) + arrendamento + O&M;
 * economia = custo cativo − (fatura recebida + custo GD). Nos demais modelos, os campos do próprio relatório.
 */
/**
 * Soma de cada campo numérico da lista Unidade Rateio GD de uma usina numa competência (para achar o
 * "total por competência" que compõe o consumo mensal). Campos formatados (_F) só entram quando o
 * campo numérico não vem.
 */
export async function somasUnidadeRateio(c: ClienteOrange, u: UsinaGd, competencia: string): Promise<Record<string, number>> {
  const j = await pedirJson(c, "/unidaderateiogd/getpercentualrateiobyidsusina", {
    method: "POST",
    body: JSON.stringify({ usinaIds: [u.id], competencia: mesAno(competencia) }),
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
  const somas: Record<string, number> = {};
  for (const r of lista(j)) {
    if (Number(campo(r, "id_Usina", "Id_Usina")) !== u.id) continue;
    for (const [k, v] of Object.entries(r)) {
      if (/^id|_id$|^Id_|Instalacao|Percentual|RsKwh|ZerarSaldo/i.test(k)) continue;
      const base = k.replace(/_F$/, "");
      if (k !== base && r[base] != null && numeroOrange(r[base]) !== 0) continue;
      if (typeof v === "number" || (typeof v === "string" && NUMERICO.test(v))) somas[base] = (somas[base] ?? 0) + numeroOrange(v);
    }
  }
  return Object.fromEntries(Object.entries(somas).map(([k, v]) => [k, Math.round(v * 100) / 100]));
}

export function somarGerencial(j: Obj): TotaisGerencial {
  const t: TotaisGerencial = { ucs: 0, consumoKwh: 0, compensadoKwh: 0, saldoKwh: 0, custoCativoRs: 0, faturaRecebidaRs: 0, economiaRs: 0, custoGdRs: 0 };
  for (const g of gruposDoRelatorio(j)) {
    const tim = REGRAS_TIM.has(Number(g.TipoRemuneracaoVariavel));
    for (const r of Array.isArray(g.aaData) ? (g.aaData as Obj[]) : []) {
      t.ucs++;
      const v = valoresDaLinha(r, tim);
      t.consumoKwh += num(r, "NrEnergiaTotalConsumida");
      t.compensadoKwh += num(r, "NrEnergiaCompensada");
      t.saldoKwh += num(r, "NrSaldoMensal");
      t.faturaRecebidaRs += v.recebida;
      t.custoCativoRs += v.cativo;
      t.custoGdRs += v.gd;
      t.economiaRs += v.economia;
    }
  }
  return t;
}

const NUMERICO = /^\s*-?(R\$\s*)?-?[\d.]+(,\d+)?\s*%?\s*$/;

/** Total de cada coluna numérica (números ou textos como "1.234,56"), arredondado a centavos. */
export function somasGerencial(j: Obj): Record<string, number> {
  const somas: Record<string, number> = {};
  for (const r of linhasDoRelatorio(j)) {
    for (const [k, v] of Object.entries(r)) {
      if (/^id|_id$|^Id_|^Nr_Instalacao$|Instalacao|^HiddenOrder$/i.test(k)) continue;
      if (typeof v === "number" || (typeof v === "string" && NUMERICO.test(v))) somas[k] = (somas[k] ?? 0) + numeroOrange(v);
    }
  }
  return Object.fromEntries(Object.entries(somas).slice(0, 120).map(([k, v]) => [k, Math.round(v * 100) / 100]));
}

export function regrasGerencial(j: Obj): number[] {
  const d = (j.data ?? {}) as Obj;
  const grupos = Array.isArray(d.list) ? (d.list as Obj[]) : [];
  return [...new Set(grupos.map((g) => Number(g.TipoRemuneracaoVariavel)).filter((n) => Number.isFinite(n)))];
}

/** Relatório Gerencial da usina na competência: totais de consumo, compensado e economia (e as linhas UC a UC). */
export interface VersaoRelatorio {
  id: string;
  titulo: string;
  aprovado: boolean;
  aprovadoEm: string | null;
  aprovadoPor: string | null;
}

/** Versões do Relatório Gerencial que a tela lista (aprovadas têm usuário de aprovação). */
export function versoesRelatorio(j: Obj): VersaoRelatorio[] {
  const d = (j.data ?? {}) as Obj;
  const vs = Array.isArray(d.relatoriosGerencial) ? (d.relatoriosGerencial as Obj[]) : [];
  return vs
    .map((v) => ({
      id: txt(v, "Id"),
      titulo: txt(v, "Title", "Titulo"),
      aprovado: v.Id_Usuario_Aprovacao != null && v.Id_Usuario_Aprovacao !== "",
      aprovadoEm: txt(v, "Dt_UpdateDate_F") || null,
      aprovadoPor: txt(v, "Tx_NomeUsuarioAprovacao") || null,
    }))
    .filter((v) => v.id);
}

async function clienteDaUsina(c: ClienteOrange, u: UsinaGd) {
  const clientes = lista(await pedirJson(c, `/GestaoUsinaGD/GetClientesUsina/${u.id}`)).map((r) => ({ id: txt(r, "Id"), titulo: txt(r, "Titulo", "Tx_Nome") }));
  return clientes.find((x) => /tim/i.test(x.titulo)) ?? clientes[0] ?? null;
}

/**
 * Relatório Gerencial da usina na competência: totais de consumo, compensado e economia (e as linhas
 * UC a UC). Com `soAprovado`, usa a versão aprovada mais recente (e devolve status "sem_aprovado" se
 * não houver).
 */
export async function gerencialDaUsina(
  c: ClienteOrange,
  u: UsinaGd,
  competencia: string,
  opcoes: { soAprovado?: boolean } = {},
): Promise<GerencialUsina & { linhas: LinhaGerencial[]; versao?: VersaoRelatorio | null }> {
  const ma = mesAno(competencia);
  const vazio = somarGerencial({});
  const base = { usinaId: u.id, usina: u.nome, competencia, cliente: "" };
  const resumo = await pedirJson(c, `/gestaousinagd/resumoprocessamentocompetencia?${new URLSearchParams({ id_usina: String(u.id), competencia: ma })}`);
  const st = (resumo.data as Obj | null)?.Nr_Status;
  if (st != null && Number(st) !== 2) return { ...base, status: "nao_processado", totais: vazio, linhas: [] };
  const cli = await clienteDaUsina(c, u);
  if (!cli) return { ...base, status: "sem_dados", totais: vazio, linhas: [] };
  const params = { ClienteId: cli.id, UsinaId: String(u.id), Competencia: ma };
  let j = await pedirJson(c, `/GestaoUsinaGD/List?${new URLSearchParams(params)}`);
  let versao: VersaoRelatorio | null = null;
  if (opcoes.soAprovado) {
    const aprovadas = versoesRelatorio(j).filter((v) => v.aprovado);
    versao = aprovadas.sort((a, b) => Number(b.id) - Number(a.id))[0] ?? null;
    if (!versao) return { ...base, cliente: cli.titulo, status: "sem_dados", totais: vazio, linhas: [], versao: null };
    j = await pedirJson(c, `/GestaoUsinaGD/List?${new URLSearchParams({ ...params, relatorioGerencialId: versao.id })}`);
  }
  const totais = somarGerencial(j);
  return { ...base, cliente: cli.titulo, status: totais.ucs ? "ok" : "sem_dados", totais, regras: regrasGerencial(j), somas: somasGerencial(j), linhas: linhasGerencial(j), versao };
}

/** Competência mais recente (até `meses` para trás a partir de `ate`) com Relatório Gerencial aprovado. */
export async function ultimoRelatorioAprovado(c: ClienteOrange, u: UsinaGd, ate: string, meses = 6) {
  let [a, m] = ate.split("-").map(Number);
  for (let i = 0; i < meses; i++) {
    const comp = `${a}-${String(m).padStart(2, "0")}`;
    const g = await gerencialDaUsina(c, u, comp, { soAprovado: true });
    if (g.status === "ok" && g.versao) return g;
    m -= 1;
    if (m === 0) {
      m = 12;
      a -= 1;
    }
  }
  return null;
}

async function excel() {
  const mod = await import("exceljs");
  return (mod as unknown as { default?: typeof import("exceljs") }).default ?? (mod as unknown as typeof import("exceljs"));
}

/** Planilha no formato do Relatório Gerencial GD (o rateio lê o consumo total e as UCs). */
export async function planilhaGerencial(usina: string, competencia: string, linhas: LinhaGerencial[]): Promise<Buffer> {
  const X = await excel();
  const wb = new X.Workbook();
  const ws = wb.addWorksheet("Relatório Gerencial");
  ws.addRow([`Relatório Gerencial GD - Usina: ${usina} (Competência: ${mesAno(competencia)})`]);
  ws.addRow(["ID", "Instalação Nova", "Instalação Antiga", "Empresa", "Rateio (%)", "Consumo da UC (kWh)", "Energia Compensada (kWh)", "Tarifa Cativo (R$/kWh)", "Consumo Mínimo (R$)"]);
  for (const l of linhas) ws.addRow([l.id, l.nova, l.antiga, l.apelido, l.pct, l.consumoKwh, l.compensadoKwh, l.tarifa || null, l.minimoRs || null]);
  ws.addRow(["", "", "", "TOTAL", linhas.reduce((a, l) => a + l.pct, 0), linhas.reduce((a, l) => a + l.consumoKwh, 0), linhas.reduce((a, l) => a + l.compensadoKwh, 0), null, null]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Planilha no formato da tela "Unidade Rateio GD" (o rateio importa direto). */
export async function planilhaUcs(ucs: UcRateio[]): Promise<Buffer> {
  const X = await excel();
  const wb = new X.Workbook();
  const ws = wb.addWorksheet("Unidade Rateio GD");
  ws.addRow(["Nome da Usina", "ID da Unidade", "N° de Instalação", "Apelido da Unidade", "Subgrupo", "% do Rateio", "Saldo kWh", "Consumo Compensável kWh", "Consumo Compensado kWh", "R$/kWh"]);
  for (const u of ucs) ws.addRow([u.usina, u.idUnidade, u.instalacao, u.apelido, u.subgrupo, u.pct, u.saldoKwh, u.compensavelKwh, u.compensadoKwh, u.rsKwh || null]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------------------------------------------------------------------------
// Bloco "Energia" da tela Gestão de Usinas de GD (contratada, injetada, gerada, compensada, saldos)

export interface FiltroGestao {
  url: string;
  campos: Record<string, string>;
}

const attr = (tag: string, nome: string) => new RegExp(`${nome}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] ?? "";

/** Lê, na página /GestaoUsinaGD/Index, o endereço do filtro principal e os campos escondidos. */
export function lerFiltroGestao(html: string): FiltroGestao | null {
  const tag = /<[^>]*data-main-form-filter[^>]*>/i.exec(html)?.[0];
  const url = tag ? attr(tag, "data-url") : "";
  if (!url) return null;
  const campos: Record<string, string> = {};
  for (const nome of ["geracaoGD", "ViewType"]) {
    const i = new RegExp(`<input[^>]*(?:name|id)=["']${nome}["'][^>]*>`, "i").exec(html)?.[0];
    if (i) campos[nome] = attr(i, "value");
  }
  return { url, campos };
}

/** Campos simples (números e textos curtos) da resposta, para conferência e mapeamento. */
export function camposSimples(o: unknown, prefixo = "", out: Record<string, number | string> = {}, prof = 0): Record<string, number | string> {
  if (!o || typeof o !== "object" || prof > 2) return out;
  for (const [k, v] of Object.entries(o as Obj)) {
    const chave = prefixo ? `${prefixo}.${k}` : k;
    if (typeof v === "number") out[chave] = v;
    else if (typeof v === "string" && v.length <= 40 && /\d/.test(v)) out[chave] = v;
    else if (v && typeof v === "object" && !Array.isArray(v)) camposSimples(v, chave, out, prof + 1);
    if (Object.keys(out).length >= 150) break;
  }
  return out;
}

/** Bloco Energia da usina no período (MM/AAAA a MM/AAAA), como a tela Gestão de Usinas mostra. */
export async function painelDaUsina(c: ClienteOrange, u: UsinaGd, inicio: string, fim: string, filtro: FiltroGestao): Promise<Record<string, number | string>> {
  const corpo = new URLSearchParams({
    ...filtro.campos,
    DataI: mesAno(inicio),
    DataF: mesAno(fim),
    EmpresaId: String(u.id),
    EmpresasidJson: "[]",
    PerfisIdJson: "[]",
    OutrosIdJson: "[]",
    Telemetria: "false",
    ConsideraFaturaSimulada: "false",
  });
  const j = await pedirJson(c, filtro.url, { method: "POST", body: corpo.toString(), headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" } });
  if (j.success === false) throw new ErroOrange(`Gestão de Usinas: ${String(j.message ?? "sem dados")}`);
  const d = (j.data ?? {}) as Obj;
  const out = camposSimples(d);
  const series = ((d.MainChart as Obj | undefined)?.Series ?? {}) as Record<string, { Value?: number }[]>;
  for (const [nome, pontos] of Object.entries(series)) if (Array.isArray(pontos)) out[`serie:${nome}`] = Math.round(pontos.reduce((a, p) => a + (Number(p?.Value) || 0), 0) * 100) / 100;
  const cat = (d.MainChart as Obj | undefined)?.Category;
  if (Array.isArray(cat)) out["serie:meses"] = cat.length;
  return out;
}

export async function filtroGestao(c: ClienteOrange): Promise<FiltroGestao> {
  const { html } = await c.texto("/GestaoUsinaGD/Index");
  const f = lerFiltroGestao(html);
  if (!f) throw new ErroOrange("Não achei o filtro da tela Gestão de Usinas de GD.");
  return f;
}

export interface PeriodoUsina {
  /** AAAA-MM do primeiro e do último mês com injeção registrada. */
  inicio: string;
  fim: string;
  /** Meses com injeção registrada no Orange (os demais não têm fatura da usina lida). */
  meses: number;
  /** kWh nos meses considerados. */
  injetada: number;
  gerada: number;
  /** Energia estimada do contrato nos meses considerados (usada como contratada). */
  contratada: number;
  fonteContratada: "estimada";
}

export interface PeriodoAnalise {
  /** AAAA-MM do início do período da análise (janeiro do ano da base, em regra). */
  inicio: string;
  /** AAAA-MM da base. */
  fim: string;
  mesesPeriodo: number;
  /** Σ Estimada de todos os meses do período (contrato). */
  contratada: number;
  injetada: number;
  mesesInjetada: number;
  /** Meses com injeção (AAAA-MM). */
  mesesComInjecao: string[];
}

/**
 * Período no padrão da "Análise de Rateios" (11/26): de janeiro do ano da base até a base (como a
 * equipe faz). Se a usina começou depois de janeiro, começa no primeiro mês com dados; se o ano da
 * base ainda não tem injeção lida, volta aos 12 meses até a base. Contratada e gerada no período
 * inteiro; injetada só nos meses com fatura da usina lida.
 */
export function periodoAnalise(painel: Record<string, number | string> | undefined, base: string): PeriodoAnalise | null {
  if (!painel) return null;
  const est = new Map<string, number>();
  const inj = new Map<string, number>();
  for (const [k, v] of Object.entries(painel)) {
    const m = /^Resumo\.(\d{2})\/(\d{4})\.(Injetada|Estimada)$/.exec(k);
    if (!m) continue;
    const comp = `${m[2]}-${m[1]}`;
    if (comp > base) continue;
    (m[3] === "Injetada" ? inj : est).set(comp, numeroOrange(v));
  }
  const comInjecao = [...inj.entries()].filter(([, v]) => v > 0).map(([c]) => c).sort();
  if (!comInjecao.length) return null;
  const janeiro = `${base.slice(0, 4)}-01`;
  const comDados = [...new Set([...comInjecao, ...[...est.entries()].filter(([, v]) => v > 0).map(([c]) => c)])].sort();
  const doAno = comInjecao.filter((c) => c >= janeiro);
  // ano da base com injeção lida: de janeiro (ou do 1º mês com dados, se a usina começou depois)
  const inicio = doAno.length ? (comDados.find((c) => c >= janeiro) ?? janeiro) : comInjecao[0];
  const mesesComInjecao = comInjecao.filter((c) => c >= inicio);
  const [ai, mi] = inicio.split("-").map(Number);
  const [af, mf] = base.split("-").map(Number);
  const mesesPeriodo = (af - ai) * 12 + (mf - mi) + 1;
  const contratada = [...est.entries()].filter(([c]) => c >= inicio && c <= base).reduce((a, [, v]) => a + Math.max(0, v), 0);
  const injetada = mesesComInjecao.reduce((a, c) => a + inj.get(c)!, 0);
  return { inicio, fim: base, mesesPeriodo, contratada, injetada, mesesInjetada: mesesComInjecao.length, mesesComInjecao };
}

/** Energia compensada de cada mês no bloco Energia (só meses com valor), do mais antigo ao mais novo. */
export function compensadaDoPainel(painel: Record<string, number | string> | undefined): { comp: string; kwh: number }[] {
  if (!painel) return [];
  const meses: { comp: string; kwh: number }[] = [];
  for (const [k, v] of Object.entries(painel)) {
    const m = /^Resumo\.(\d{2})\/(\d{4})\.Compensada$/.exec(k);
    const kwh = m ? numeroOrange(v) : 0;
    if (m && kwh > 0) meses.push({ comp: `${m[2]}-${m[1]}`, kwh });
  }
  return meses.sort((a, b) => a.comp.localeCompare(b.comp));
}

/**
 * Período da usina a partir do bloco Energia da Gestão de Usinas, em kWh, só com os meses em que
 * o Orange tem injeção registrada (meses sem fatura da usina lida aparecem com zero e distorceriam
 * a média). Os totais "Energia…Total" da tela vêm em MWh; aqui usamos as séries mensais em kWh.
 */
export function periodoDoPainel(painel: Record<string, number | string> | undefined): PeriodoUsina | null {
  if (!painel) return null;
  const meses: { comp: string; inj: number; est: number }[] = [];
  for (const [k, v] of Object.entries(painel)) {
    const m = /^Resumo\.(\d{2})\/(\d{4})\.Injetada$/.exec(k);
    if (!m) continue;
    const inj = numeroOrange(v);
    if (inj <= 0) continue;
    meses.push({ comp: `${m[2]}-${m[1]}`, inj, est: numeroOrange(painel[`Resumo.${m[1]}/${m[2]}.Estimada`]) });
  }
  if (!meses.length) return null;
  meses.sort((a, b) => a.comp.localeCompare(b.comp));
  const injetada = meses.reduce((a, x) => a + x.inj, 0);
  const contratada = meses.reduce((a, x) => a + x.est, 0);
  // geração só vem somada no período: proporcional à estimada dos meses considerados
  const geradaPeriodo = numeroOrange(painel["serie:Geração realizada"]);
  const estimadaPeriodo = numeroOrange(painel["Resumo.PERÍODO.Estimada"]) || numeroOrange(painel["serie:Geração estimada"]);
  // geração do período proporcional à Estimada dos meses usados; a usina não injeta mais do que gera,
  // então a injeção é o piso (a proporção subestima quando os meses com fatura lida são os de sol forte)
  const gerada = Math.max(geradaPeriodo > 0 && estimadaPeriodo > 0 ? (geradaPeriodo * contratada) / estimadaPeriodo : 0, injetada);
  return { inicio: meses[0].comp, fim: meses[meses.length - 1].comp, meses: meses.length, injetada, gerada: Math.round(gerada), contratada, fonteContratada: "estimada" };
}
