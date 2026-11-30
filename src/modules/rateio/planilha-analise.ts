/**
 * Modelo "Análise de Rateios" (11/26), o que a equipe usa hoje, preenchido pelo sistema.
 *
 * Diferenças para o modelo anterior: cada linha do cabeçalho tem os próprios meses ("Meses c/
 * Dados": contratada e gerada no período inteiro, injetada só nos meses com fatura lida, consumo
 * de todos os meses com dado), as fórmulas usam a coluna E (médias por mês) e a aba "Notas" lista as UCs
 * com novo rateio zero e as sem consumo compensável com saldo.
 *
 * O rateio continua sendo o do otimizador: as UCs que ele retira ficam com M = 0 (como o analista
 * faz à mão), o "Máximo Compensável" (M8) é o ótimo para essas fórmulas e as colunas R e S trazem
 * o percentual proposto pelo sistema e a ação de cada UC.
 */
import type ExcelJS from "exceljs";
import { cabecalhoModelo } from "./planilha-modelo";
import { injecaoMensal } from "./engine";
import { sugerirMaximoPlanilha } from "./otimo-cobertura";
import type { CabecalhoAnalise, CandidataAvaliada, LinhaRateio, Parametros, ResultadoUsina, Usina } from "./types";

const PRIMEIRA = 17;
const ULTIMA_MODELO = 180;
const MESES = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
const ACAO = { manter: "Manter", aumentar: "Aumentar", reduzir: "Reduzir", retirar: "Retirar", incluir: "Incluir" } as const;
const NOTA = { name: "Calibri", size: 8, italic: true, color: { argb: "FF6B7280" } };

async function carregarModelo(): Promise<ExcelJS.Workbook> {
  const [{ MODELO_ANALISE_BASE64 }, mod] = await Promise.all([import("./modelo-analise-base64"), import("exceljs")]);
  const X = (mod as unknown as { default?: typeof ExcelJS }).default ?? (mod as unknown as typeof ExcelJS);
  const wb = new X.Workbook();
  await wb.xlsx.load(bytes(MODELO_ANALISE_BASE64).buffer as ArrayBuffer);
  return wb;
}

function bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Modelo novo em branco, para baixar. */
export async function modeloAnaliseEmBranco(): Promise<Blob> {
  const { MODELO_ANALISE_BASE64 } = await import("./modelo-analise-base64");
  return new Blob([bytes(MODELO_ANALISE_BASE64) as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

const dataUtc = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}/.test(iso) ? new Date(`${iso.slice(0, 7)}-01T12:00:00Z`) : null);
const rotulo = (comp: string) => MESES[Number(comp.slice(5, 7)) - 1] ?? comp;

/**
 * Cabeçalho no formato do modelo novo. Vem pronto do robô ou da planilha importada; sem ele, sai
 * dos dados da usina (mesmo número de meses em todas as linhas, como no modelo anterior).
 */
export function cabecalhoAnalise(u: Usina): CabecalhoAnalise & { estimados: Set<string> } {
  if (u.cabecalhoAnalise) return { ...u.cabecalhoAnalise, estimados: new Set() };
  const c = cabecalhoModelo(u);
  const consumo = [...c.consumo].reverse();
  return {
    inicio: c.inicio ?? "",
    fim: c.fim ?? "",
    mesesPeriodo: c.meses,
    contratada: c.contratada ?? 0,
    gerada: c.gerada ?? 0,
    injetada: c.injetada ?? 0,
    mesesInjetada: c.meses,
    consumo: consumo.map((x) => ({ competencia: x.competencia, kwh: x.kwh })),
    mesesConsumo: consumo.length,
    estimados: new Set(consumo.filter((x) => x.estimado).map((x) => x.competencia)),
  };
}

/** Valores das fórmulas L..Q de uma UC, para a aba Notas (que guarda números, como o analista faz). */
function colunasCalculadas(l: LinhaRateio, zerada: boolean, queima: boolean, m8: number, somaM: number, injMedia: number) {
  const g = Math.max(0, l.saldoKwh);
  const h = Math.max(0, l.compensavelKwh);
  const L = g > 0 && queima ? g * 0.3 : 0;
  const M = zerada ? 0 : L > h ? h * m8 : h - L;
  const N = somaM > 0 ? M / somaM : 0;
  const O = N * injMedia;
  const P = g > 0 ? h - O : 0;
  return { L, M, N, O, P, Q: O + P };
}

export async function preencherAnalise(u: Usina, r: ResultadoUsina, candidatas: CandidataAvaliada[], p: Parametros): Promise<Blob> {
  const wb = await carregarModelo();
  const ws = wb.getWorksheet("Análise do Rateio") ?? wb.worksheets[0];
  const cab = cabecalhoAnalise(u);

  // --- cabeçalho
  ws.getCell("A3").value = u.nome || r.usinaNome;
  const ini = dataUtc(cab.inicio);
  const fim = dataUtc(cab.fim);
  if (ini) ws.getCell("C4").value = ini;
  if (fim) ws.getCell("E4").value = fim;
  if (cab.contratada) {
    ws.getCell("C6").value = Math.round(cab.contratada);
    ws.getCell("D6").value = cab.mesesPeriodo || null;
  } else ws.getCell("C6").note = "Falta a energia contratada (Estimada do Orange).";
  if (cab.gerada) {
    ws.getCell("C7").value = Math.round(cab.gerada);
    ws.getCell("D7").value = cab.mesesPeriodo || null;
  }
  if (cab.injetada) {
    ws.getCell("C8").value = Math.round(cab.injetada);
    ws.getCell("D8").value = cab.mesesInjetada || null;
  }
  // consumo das UCs (S4:T12, do mês mais recente para o mais antigo); a média usa os últimos meses
  const consumo = cab.consumo.slice(0, 9);
  consumo.forEach((c, i) => {
    ws.getCell(4 + i, 19).value = rotulo(c.competencia);
    ws.getCell(4 + i, 20).value = Math.round(c.kwh * 100) / 100;
    if (cab.estimados.has(c.competencia)) {
      const nota = ws.getCell(4 + i, 21);
      nota.value = "estimado (UCs)";
      nota.font = NOTA;
    }
  });
  // consumo médio = soma de todos os meses com consumo ÷ quantos são (D9); a tabela tem 9 linhas
  const comConsumo = cab.consumo.filter((c) => c.kwh > 0);
  const nCons = Math.max(1, Math.min(cab.mesesConsumo || comConsumo.length || 1, comConsumo.length || 1));
  if (nCons <= 9) ws.getCell("C9").value = { formula: `SUM(T4:T${3 + nCons})` };
  else {
    ws.getCell("C9").value = Math.round(comConsumo.slice(0, nCons).reduce((a, c) => a + c.kwh, 0) * 100) / 100;
    const nota = ws.getCell("U12");
    nota.value = `C9 soma os ${nCons} meses; a tabela mostra os 9 mais recentes`;
    nota.font = NOTA;
  }
  ws.getCell("D9").value = nCons;
  // máximo compensável: ótimo para estas fórmulas, com as UCs retiradas pelo sistema zeradas
  const sug = sugerirMaximoPlanilha(u, r, p, u.maximoCompensavelPlanilha, { zerarRetiradas: true });
  const m8 = sug ? sug.cobertura : 0;
  ws.getCell("M8").value = sug ? m8 : null;
  const n8 = ws.getCell("N8");
  const mantido = sug != null && u.maximoCompensavelPlanilha != null && Math.abs(u.maximoCompensavelPlanilha - sug.cobertura) < 1e-9 && !sug.semEfeito;
  n8.value = !sug ? "não calculado: falta a injeção da usina" : sug.semEfeito ? "calculado: máx. compensável efetivo do sistema" : mantido ? "mantido: rende o mesmo que o ótimo" : "calculado: ótimo para estas fórmulas";
  n8.font = NOTA;
  ws.getCell("E13").value = Math.round(r.indicadores.compensavelAgregado);
  if (fim) ws.getCell("F13").value = `Base ${cab.fim.slice(5, 7)}/${cab.fim.slice(2, 4)}`;
  if (u.demanda) {
    if (u.demanda.contratadaKw != null) ws.getCell("N4").value = u.demanda.contratadaKw;
    if (u.demanda.registradaKw != null) ws.getCell("N5").value = u.demanda.registradaKw;
    if (u.demanda.despesaUltrapassagem != null) ws.getCell("N6").value = u.demanda.despesaUltrapassagem;
  }

  // --- UCs (A..J), fórmulas do modelo (L..Q) e colunas do sistema (R, S)
  const todas = [...r.linhas.filter((l) => l.origem === "atual"), ...r.linhas.filter((l) => l.origem === "nova")].sort((a, b) => b.compensavelKwh - a.compensavelKwh);
  const ultima = Math.max(ULTIMA_MODELO, PRIMEIRA + todas.length - 1);
  const formulas = (n: number): [number, string][] => [
    [12, `IF(G${n}>0,IF($E$10+$E$13>$E$8,G${n}*30%,0),0)`],
    [13, `IF(L${n}>H${n},H${n}*$M$8,H${n}-L${n})`],
    [14, `IFERROR(M${n}/$M$15,0)`],
    [15, `N${n}*$K$16`],
    [16, `IF(G${n}>0,H${n}-O${n},0)`],
    [17, `O${n}+P${n}`],
  ];
  for (let n = ULTIMA_MODELO + 1; n <= ultima; n++) {
    const base = ws.getRow(ULTIMA_MODELO);
    const row = ws.getRow(n);
    for (let c = 1; c <= 17; c++) row.getCell(c).style = base.getCell(c).style;
    for (const [c, f] of formulas(n)) row.getCell(c).value = { formula: f };
  }
  for (const c of [6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17]) {
    const col = String.fromCharCode(64 + c);
    ws.getCell(15, c).value = { formula: `SUM(${col}${PRIMEIRA}:${col}${ultima})` };
  }
  const cabStyle = ws.getCell(16, 17).style;
  for (const [c, t] of [
    [18, "Rateio proposto (sistema) %"],
    [19, "Ação"],
  ] as const) {
    const h = ws.getCell(16, c);
    h.value = t;
    h.style = cabStyle;
  }
  ws.getColumn(18).width = 16;
  ws.getColumn(19).width = 11;
  const casas = p.casasDecimais > 0 ? `0.${"0".repeat(p.casasDecimais)}` : "0";
  ws.getCell(15, 18).value = { formula: `SUM(R${PRIMEIRA}:R${ultima})` };
  ws.getCell(15, 18).numFmt = casas;

  todas.forEach((l, i) => {
    const n = PRIMEIRA + i;
    const row = ws.getRow(n);
    row.getCell(1).value = l.usina || u.nome || r.usinaNome;
    row.getCell(2).value = l.idUnidade ? Number(l.idUnidade) || l.idUnidade : null;
    row.getCell(3).value = l.instalacao;
    row.getCell(4).value = l.apelido || null;
    row.getCell(5).value = l.subgrupo || null;
    row.getCell(6).value = l.pctAtual;
    row.getCell(7).value = Math.round(l.saldoKwh * 100) / 100;
    row.getCell(8).value = Math.round(l.compensavelKwh * 100) / 100;
    row.getCell(9).value = l.compensavelKwh > 0 ? Math.round((l.saldoKwh / l.compensavelKwh) * 100) / 100 : 0;
    row.getCell(10).value = Math.round(l.compensadoKwh * 100) / 100;
    // UC que o sistema retira: novo rateio zero na fórmula (M = 0), como o analista faz
    if (l.acao === "retirar") row.getCell(13).value = 0;
    row.getCell(18).value = l.pctProposto;
    row.getCell(18).numFmt = casas;
    row.getCell(19).value = ACAO[l.acao];
  });

  // --- Notas: UCs com novo rateio zero e UCs sem consumo compensável com saldo
  const no = wb.getWorksheet("Notas");
  if (no) {
    const injMedia = injecaoMensal(u);
    const compTotal = todas.reduce((a, l) => a + Math.max(0, l.compensavelKwh), 0);
    const queima = compTotal + r.indicadores.compensavelAgregado > injMedia;
    const brutos = todas.map((l) => colunasCalculadas(l, l.acao === "retirar", queima, m8, 1, injMedia));
    const somaM = brutos.reduce((a, b) => a + b.M, 0);
    const calc = todas.map((l) => colunasCalculadas(l, l.acao === "retirar", queima, m8, somaM, injMedia));
    const zero = todas.map((l, i) => ({ l, c: calc[i] })).filter((x) => x.c.M <= 0);
    const semConsumo = todas.map((l, i) => ({ l, c: calc[i] })).filter((x) => x.l.compensavelKwh <= 0 && x.l.saldoKwh > 0);
    const estiloDados = (linha: number) => no.getRow(linha);
    const escrever = (inicio: number, itens: typeof zero, estiloDe: number) => {
      itens.forEach(({ l, c }, i) => {
        const row = no.getRow(inicio + i);
        const base = estiloDados(estiloDe);
        for (let k = 1; k <= 17; k++) row.getCell(k).style = base.getCell(k).style;
        const v: (string | number | null)[] = [l.usina || u.nome || r.usinaNome, l.idUnidade ? Number(l.idUnidade) || l.idUnidade : null, l.instalacao, l.apelido || null, l.subgrupo || null, l.pctAtual, Math.round(l.saldoKwh * 100) / 100, Math.round(l.compensavelKwh * 100) / 100, l.compensavelKwh > 0 ? Math.round((l.saldoKwh / l.compensavelKwh) * 100) / 100 : 0, Math.round(l.compensadoKwh * 100) / 100, null, c.L, c.M, c.N, c.O, c.P, c.Q];
        v.forEach((x, k) => (row.getCell(k + 1).value = x));
      });
    };
    escrever(4, zero, 4);
    const total = 4 + zero.length;
    no.getCell(total, 1).value = "Total";
    no.getCell(total, 7).value = zero.length ? { formula: `SUM(G4:G${total - 1})` } : 0;
    no.getCell(total, 8).value = zero.length ? { formula: `SUM(H4:H${total - 1})` } : 0;
    // segundo bloco: título e cabeçalho do modelo nas linhas 14-15; desce se o primeiro for grande
    const t2 = Math.max(14, total + 3);
    if (t2 !== 14)
      for (const [de, para] of [
        [14, t2],
        [15, t2 + 1],
      ] as const) {
        for (let k = 1; k <= 17; k++) {
          const a = no.getCell(de, k);
          const b = no.getCell(para, k);
          b.value = a.value;
          b.style = a.style;
          a.value = null;
        }
      }
    escrever(t2 + 2, semConsumo, 16);
  }

  // --- novas UCs incluídas pelo sistema (quando houver), numa aba simples
  if (candidatas.length) {
    const wn = wb.addWorksheet("Novas UCs");
    const cabecalho = ["N° de Instalação", "Apelido", "Concessionária", "Mês de referência", "Situação", "Ligação", "Mercado", "Usina de destino", "Média kWh", "Consumo mínimo kWh", "Compensável kWh", "Já em usina GD"];
    wn.addRow(cabecalho).font = { bold: true };
    const lista = [...candidatas].sort((a, b) => Number(b.selecionada) - Number(a.selecionada) || b.candidata.compensavelKwh - a.candidata.compensavelKwh);
    for (const c of lista)
      wn.addRow([c.candidata.instalacao, c.candidata.apelido || null, c.candidata.concessionaria || null, c.candidata.mesReferencia || null, c.selecionada ? "Incluída" : c.elegivel ? "Reserva" : "Não elegível", c.candidata.ligacaoOriginal || null, c.candidata.mercado || null, c.usinaDestino ?? null, c.candidata.mediaKwh, c.candidata.consumoMinimoKwh, c.candidata.compensavelKwh, c.candidata.naUsinaGd || null]);
    wn.columns.forEach((col) => (col.width = 18));
  }

  wb.calcProperties = { ...wb.calcProperties, fullCalcOnLoad: true };
  const bruto = await wb.xlsx.writeBuffer();
  // sem o valor guardado junto das fórmulas, Excel, LibreOffice e Google Planilhas recalculam ao abrir
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(bruto);
  for (const nome of Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))) {
    const xml = await zip.file(nome)!.async("string");
    zip.file(nome, xml.replace(/(<\/f>)<v>[^<]*<\/v>/g, "$1"));
  }
  const buf = await zip.generateAsync({ type: "arraybuffer" });
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
