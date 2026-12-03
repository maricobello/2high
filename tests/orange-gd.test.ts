import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/secrets", () => ({ getSecret: async () => null }));
const guardado = new Map<string, Buffer>();
vi.mock("@/modules/storage", () => ({
  storage: () => ({
    save: async (k: string, d: Buffer) => void guardado.set(k, d),
    read: async (k: string) => {
      const d = guardado.get(k);
      if (!d) throw new Error("não existe");
      return d;
    },
    remove: async (k: string) => void guardado.delete(k),
    signedUrl: async () => null,
  }),
}));

import { coletar, filtrarUsinas, resumoEconomia } from "@/modules/orange/coleta";
import { camposSimples, lerFiltroGestao, lerUcs, lerUsinas, linhasGerencial, numeroOrange, planilhaGerencial, planilhaUcs, regrasGerencial, somarGerencial, somasGerencial } from "@/modules/orange/gd";
import { parseRelatorioGerencial, parseUcs } from "@/modules/rateio/grid";
import { lerXlsx } from "@/modules/rateio/xlsx";
import type { ClienteOrange } from "@/modules/orange/cliente";

const USINAS = { data: [{ Id_Usina: 10, Tx_NomeUsina: "UFV IBITITA", Tx_Apelido: "IBT", DistribuidoraNome: "COELBA" }, { Id_Usina: 20, Tx_NomeUsina: "UFV ALTO DO PAJEU I", Tx_Apelido: "", DistribuidoraNome: "CELPE" }, { Id_Usina: 10, Tx_NomeUsina: "UFV IBITITA" }] };
const UCS = {
  data: [
    { id_Usina: 10, Id_Empresa: 1, Nr_Numero_Instalacao: "7001234", Tx_Apelido: "BA-0001", Tx_SubGrupo: "B3", Nr_Percentual: 60, Nr_Saldo_Kwh: 1200, Nr_MediaConsumoCompensavel_Kwh: 3000, Nr_MediaEnergiaCompensada_Kwh: 2900, Nr_RsKwh: 0.88 },
    { id_Usina: 10, Id_Empresa: 2, Nr_Numero_Instalacao: "7005678", Tx_Apelido: "BA-0002", Tx_SubGrupo: "B3", Nr_Percentual_F: "40,00", Nr_Saldo_Kwh_F: "1.500,50", Nr_MediaConsumoCompensavel_Kwh_F: "2.000,00", Nr_MediaEnergiaCompensada_Kwh_F: "1.950,00" },
    { id_Usina: 20, Id_Empresa: 3, Nr_Numero_Instalacao: "3009999", Tx_Apelido: "PE-0001", Tx_SubGrupo: "B1", Nr_Percentual: 100, Nr_Saldo_Kwh: 0, Nr_MediaConsumoCompensavel_Kwh: 500, Nr_MediaEnergiaCompensada_Kwh: 480 },
  ],
};
const LISTA = {
  data: {
    tabelaAtual: true,
    list: [
      {
        TipoRemuneracaoVariavel: 46,
        aaData: [
          { Id_Empresa: 1, Nr_Instalacao: "7001234", Tx_Apelido: "BA-0001", PercentualRateioCompetencia: 60, NrEnergiaTotalConsumida: 3100, NrEnergiaCompensada: 3000, NrSaldoMensal: 100, NrFaturaSimulada: 2700, NrFaturaRecebida: 300, NrEconomiaUC: 400, Nr_DespesaTotal_Final: 2000, NrTarifaCativo: 0.87 },
          { Id_Empresa: 2, Nr_Instalacao: "7005678", Tx_Apelido: "BA-0002", PercentualRateioCompetencia: 40, NrEnergiaTotalConsumida: 2050, NrEnergiaCompensada: 2000, NrSaldoMensal: 50, NrFaturaSimulada: 1800, NrFaturaRecebida: 200, NrEconomiaUC: 250, Nr_DespesaTotal_Final: 1350, NrTarifaCativo: 0.87 },
        ],
      },
    ],
    validacoes: [],
    cargasRemovidas: [],
  },
};

describe("dados de GD do Orange", () => {
  it("lê números do Orange (formatados ou não)", () => {
    expect(numeroOrange("1.234,56")).toBeCloseTo(1234.56);
    expect(numeroOrange("R$ 2.000,00")).toBe(2000);
    expect(numeroOrange(12.5)).toBe(12.5);
    expect(numeroOrange("-")).toBe(0);
    // sem vírgula: grupos de 3 depois do ponto são milhares; "0.880" segue decimal
    expect(numeroOrange("3.239.006")).toBe(3239006);
    expect(numeroOrange("400.000")).toBe(400000);
    expect(numeroOrange("0.880")).toBeCloseTo(0.88);
    expect(numeroOrange("12.5")).toBe(12.5);
  });

  it("lê usinas sem repetir e UCs do rateio com valores formatados", () => {
    const usinas = lerUsinas(USINAS);
    expect(usinas.map((u) => u.id)).toEqual([10, 20]);
    const ucs = lerUcs(UCS, usinas);
    expect(ucs).toHaveLength(3);
    expect(ucs[1]).toMatchObject({ usina: "UFV IBITITA", pct: 40, saldoKwh: 1500.5, compensavelKwh: 2000, compensadoKwh: 1950 });
  });

  it("soma o Relatório Gerencial (economia, compensado, consumo)", () => {
    const t = somarGerencial(LISTA);
    expect(t).toMatchObject({ ucs: 2, consumoKwh: 5150, compensadoKwh: 5000, economiaRs: 650, custoCativoRs: 4500 });
    expect(linhasGerencial(LISTA)[0]).toMatchObject({ nova: "7001234", consumoKwh: 3100, tarifa: 0.87 });
    // modelo TIM (linha real da Ibotirama 10/2026): custo cativo = consumo × tarifa; economia = cativo − (recebida + demanda + arrendamento)
    const tim = somarGerencial({ data: { list: [{ TipoRemuneracaoVariavel: 41, aaData: [{ NrEnergiaTotalConsumida: 3749, NrTarifaDefault: 0.94502, NrFaturaSimulada: 0, NrFaturaRecebida: 1579.09, NrFaturaUsina: 1011.99, Locacao: 2823.6 }] }] } });
    expect(tim.custoCativoRs).toBeCloseTo(3542.88, 1);
    expect(tim.custoGdRs).toBeCloseTo(3835.59, 2);
    expect(tim.economiaRs).toBeCloseTo(3542.88 - 1579.09 - 3835.59, 1);
    const somas = somasGerencial({ data: { list: [{ TipoRemuneracaoVariavel: 41, aaData: [{ Id: 1, NrFaturaSimulada: "3.542,86", Locacao: 2823.6, Tx_Apelido: "X" }, { Id: 2, NrFaturaSimulada: "531,10", Locacao: 235.3 }] }] } });
    expect(somas).toEqual({ NrFaturaSimulada: 4073.96, Locacao: 3058.9 });
    expect(regrasGerencial({ data: { list: [{ TipoRemuneracaoVariavel: 41, aaData: [] }] } })).toEqual([41]);
  });

  it("gera planilhas que o rateio importa como estão", async () => {
    const usinas = lerUsinas(USINAS);
    const ucs = lerUcs(UCS, usinas).filter((u) => u.usinaId === 10);
    const [aba] = await lerXlsx(new Uint8Array(await planilhaUcs(ucs)).buffer);
    const lidas = parseUcs(aba.grid);
    expect(lidas?.map((u) => [u.instalacao, u.pctAtual, u.compensavelKwh, u.saldoKwh])).toEqual([
      ["7001234", 60, 3000, 1200],
      ["7005678", 40, 2000, 1500.5],
    ]);
    const [rel] = await lerXlsx(new Uint8Array(await planilhaGerencial("UFV IBITITA", "2026-10", linhasGerencial(LISTA))).buffer);
    const r = parseRelatorioGerencial(rel.grid);
    expect(r).toMatchObject({ usina: "UFV IBITITA", competencia: "2026-10", consumoTotal: 5150 });
    expect(r?.ucs).toHaveLength(2);
  });

  it("filtra usinas por nome ou id", () => {
    const usinas = lerUsinas(USINAS);
    expect(filtrarUsinas(usinas, ["pajeu"]).map((u) => u.id)).toEqual([20]);
    expect(filtrarUsinas(usinas, ["10"]).map((u) => u.id)).toEqual([10]);
    expect(filtrarUsinas(usinas, [])).toHaveLength(2);
  });
});

describe("coleta automática", () => {
  function clienteFalso(chamadas: string[], statusPajeu = 2) {
    const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json; charset=utf-8" } });
    return {
      pedir: async (caminho: string, init: RequestInit = {}) => {
        chamadas.push(`${init.method ?? "GET"} ${caminho.split("?")[0]}`);
        if (caminho.startsWith("/cadastrousinagd/usinausuario")) return resp(USINAS);
        if (caminho.startsWith("/unidaderateiogd/getpercentualrateiobyidsusina")) {
          expect(JSON.parse(String(init.body))).toEqual({ usinaIds: [10, 20], competencia: "10/2026" });
          return resp(UCS);
        }
        if (caminho.startsWith("/gestaousinagd/resumoprocessamentocompetencia")) return resp({ data: { Nr_Status: caminho.includes("id_usina=20") ? statusPajeu : 2 } });
        if (caminho.startsWith("/GestaoUsinaGD/GetClientesUsina/")) return resp({ data: [{ Id: 5, Titulo: "OUTRO" }, { Id: 7, Titulo: "TIM S.A." }] });
        if (caminho.startsWith("/GestaoUsinaGD/List")) {
          expect(caminho).toContain("ClienteId=7");
          return resp(LISTA);
        }
        throw new Error(`não esperado: ${caminho}`);
      },
    } as unknown as ClienteOrange;
  }

  it("baixa UCs e Relatório Gerencial só com endereços de consulta e soma a economia", async () => {
    guardado.clear();
    const chamadas: string[] = [];
    const ind = await coletar(null, "2026-10", { cliente: clienteFalso(chamadas, 1) });
    expect(chamadas.every((c) => /^(GET|POST) \/(cadastrousinagd\/usinausuario|unidaderateiogd\/getpercentualrateiobyidsusina|gestaousinagd\/resumoprocessamentocompetencia|GestaoUsinaGD\/(GetClientesUsina\/\d+|List))$/.test(c))).toBe(true);
    expect(ind.arquivos.filter((a) => a.tipo === "ucs").map((a) => a.usina)).toEqual(["UFV IBITITA", "UFV ALTO DO PAJEU I"]);
    expect(ind.gerencial?.find((g) => g.usinaId === 20)?.status).toBe("nao_processado");
    expect(resumoEconomia(ind)).toMatchObject({ usinas: 1, economiaRs: 650, compensadoKwh: 5000 });
    expect([...guardado.keys()]).toContain("orange/coletas/2026-10/UFV_IBITITA_relatorio_2026-10.xlsx");

    // segunda execução: não baixa as UCs de novo e só relê a usina que faltava
    const chamadas2: string[] = [];
    const ind2 = await coletar(null, "2026-10", { cliente: clienteFalso(chamadas2, 2) });
    expect(chamadas2.some((c) => c.includes("unidaderateiogd"))).toBe(false);
    expect(chamadas2.filter((c) => c.includes("/List"))).toHaveLength(1);
    expect(resumoEconomia(ind2)).toMatchObject({ usinas: 2, economiaRs: 1300 });
  });

  it("para dentro do tempo e deixa o resto pendente", async () => {
    guardado.clear();
    const ind = await coletar(null, "2026-10", { cliente: clienteFalso([]), orcamentoMs: -1 });
    expect(ind.pendentes).toBe(2);
    expect(ind.pendentesUcs).toBe(2);
    // a rodada seguinte, com tempo, completa tudo
    const ind2 = await coletar(null, "2026-10", { cliente: clienteFalso([]) });
    expect(ind2).toMatchObject({ pendentes: 0, pendentesUcs: 0 });
    expect(ind2.arquivos.filter((a) => a.tipo === "ucs")).toHaveLength(2);
  });
});

describe("coleta com o banco fora do ar", () => {
  it("devolve a economia e avisa, sem quebrar", async () => {
    guardado.clear();
    const { storage } = await import("@/modules/storage");
    const s = storage() as unknown as { save: (k: string, d: Buffer) => Promise<void> };
    const original = s.save;
    const mod = await import("@/modules/storage");
    vi.spyOn(mod, "storage").mockReturnValue({ ...(storage() as object), save: async () => { throw new Error("tenant not found"); } } as never);
    const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
    const cliente = {
      pedir: async (c: string) =>
        c.startsWith("/cadastrousinagd") ? resp(USINAS) : c.startsWith("/unidaderateiogd") ? resp(UCS) : c.startsWith("/gestaousinagd/resumo") ? resp({ data: { Nr_Status: 2 } }) : c.startsWith("/GestaoUsinaGD/GetClientesUsina") ? resp({ data: [{ Id: 7, Titulo: "TIM" }] }) : resp(LISTA),
    } as unknown as ClienteOrange;
    const ind = await coletar(null, "2026-10", { cliente });
    expect(resumoEconomia(ind).economiaRs).toBe(1300);
    expect(ind.erros.some((e) => /banco/.test(e))).toBe(true);
    vi.restoreAllMocks();
    void original;
  });
});

describe("filtro de usinas", () => {
  it("ignora acento, caixa e o prefixo UFV, e não confunde I com II", () => {
    const u = [
      { id: 1, nome: "UFV IBITITA", apelido: "", distribuidora: "" },
      { id: 2, nome: "UFV ALTO DO PAJEU I", apelido: "", distribuidora: "" },
      { id: 3, nome: "UFV ALTO DO PAJEU II", apelido: "", distribuidora: "" },
    ];
    expect(filtrarUsinas(u, ["Ibititá"]).map((x) => x.id)).toEqual([1]);
    expect(filtrarUsinas(u, ["Alto do Pajeú I"]).map((x) => x.id)).toEqual([2]);
    expect(filtrarUsinas(u, ["alto do pajeu"]).map((x) => x.id)).toEqual([2, 3]);
  });
});

describe("tela Gestão de Usinas de GD", () => {
  it("acha o endereço do filtro e os campos escondidos na página", () => {
    const html = `<form data-main-form-filter data-url="/GestaoUsinaGD/Buscar" data-showload="true"><input type="hidden" id="geracaoGD" name="geracaoGD" value="1"><input type="hidden" name="ViewType" value="2"></form>`;
    expect(lerFiltroGestao(html)).toEqual({ url: "/GestaoUsinaGD/Buscar", campos: { geracaoGD: "1", ViewType: "2" } });
    expect(lerFiltroGestao("<form></form>")).toBeNull();
  });
  it("guarda só números e textos curtos da resposta", () => {
    expect(camposSimples({ EnergiaInjetada: 3239006, EnergiaInjetadaContratada_F: "3.744.000", Nome: "UFV X", Sub: { Saldo: 10 }, Lista: [1, 2] })).toEqual({ EnergiaInjetada: 3239006, EnergiaInjetadaContratada_F: "3.744.000", "Sub.Saldo": 10 });
  });
});

describe("rateio automático na coleta", () => {
  it("lê o período do bloco Energia", async () => {
    const { periodoDoPainel } = await import("@/modules/orange/gd");
    // dados reais (Pajeú I): injeção só em 4 dos 12 meses; totais da tela em MWh
    const per = periodoDoPainel({ EnergiaInjetadaTotal: 1835.344, "Resumo.01/2026.Injetada": 461889, "Resumo.01/2026.Estimada": 358419, "Resumo.02/2026.Injetada": 0, "Resumo.02/2026.Estimada": 323733, "Resumo.06/2026.Injetada": 355738, "Resumo.06/2026.Estimada": 346857, "Resumo.08/2026.Injetada": 480283, "Resumo.08/2026.Estimada": 358419, "Resumo.09/2026.Injetada": 537434, "Resumo.09/2026.Estimada": 346857, "Resumo.PERÍODO.Estimada": 4273178, "serie:Geração realizada": 5352742 });
    expect(per).toMatchObject({ inicio: "2026-01", fim: "2026-09", meses: 4, injetada: 1835344, contratada: 1410552 });
    // proporcional à Estimada (1.766.910) ficaria abaixo da injeção: a injeção é o piso
    expect(Math.round((5352742 * 1410552) / 4273178)).toBeLessThan(per!.injetada);
    expect(per!.gerada).toBe(per!.injetada);
    expect(periodoDoPainel({ Nome: 1 })).toBeNull();
  });

  it("faz o rateio de cada usina com UCs, relatório e dados da usina", async () => {
    guardado.clear();
    const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
    const cliente = {
      texto: async () => ({ url: "/GestaoUsinaGD/Index", status: 200, html: `<div data-main-form-filter data-url="/GestaoUsinaGD/Filtrar"></div><input type="hidden" name="geracaoGD" value="1">` }),
      pedir: async (c: string) =>
        c.startsWith("/cadastrousinagd") ? resp(USINAS)
        : c.startsWith("/unidaderateiogd") ? resp(UCS)
        : c.startsWith("/gestaousinagd/resumo") ? resp({ data: { Nr_Status: 2 } })
        : c.startsWith("/GestaoUsinaGD/GetClientesUsina") ? resp({ data: [{ Id: 7, Titulo: "TIM" }] })
        : c.startsWith("/GestaoUsinaGD/Filtrar") ? resp({ success: true, data: { Resumo: Object.fromEntries(["01","02","03","04","05","06","07","08","09","10","11","12"].map((m) => [`${m}/2026`, { Injetada: 5000, Estimada: 6000 }])) } })
        : resp(LISTA),
    } as unknown as ClienteOrange;
    const ind = await coletar(null, "2026-10", { cliente });
    const ibt = ind.gerencial?.find((g) => g.usinaId === 10);
    expect(ibt?.rateioErro).toBeUndefined();
    expect(ibt?.rateio).toMatchObject({ ucs: 2, status: "Optimal" });
    expect(ind.arquivos.some((a) => a.tipo === "rateio" && a.usina === "UFV IBITITA")).toBe(true);
  }, 60000);
});

describe("rateio sob demanda", () => {
  it("busca só a usina escolhida no Orange e devolve o rateio ótimo com a planilha", async () => {
    const { rateioSobDemanda } = await import("@/modules/orange/sob-demanda");
    const chamadas: string[] = [];
    const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
    const cliente = {
      texto: async () => ({ url: "/GestaoUsinaGD/Index", status: 200, html: `<div data-main-form-filter data-url="/GestaoUsinaGD/Filtrar"></div>` }),
      pedir: async (c: string, init: RequestInit = {}) => {
        chamadas.push(c.split("?")[0]);
        if (c.startsWith("/cadastrousinagd")) return resp(USINAS);
        if (c.startsWith("/unidaderateiogd")) {
          expect(JSON.parse(String(init.body)).usinaIds).toEqual([10]);
          return resp(UCS);
        }
        if (c.startsWith("/gestaousinagd/resumo")) return resp({ data: { Nr_Status: 2 } });
        if (c.startsWith("/GestaoUsinaGD/GetClientesUsina")) return resp({ data: [{ Id: 7, Titulo: "TIM" }] });
        if (c.startsWith("/GestaoUsinaGD/Filtrar")) return resp({ success: true, data: { Resumo: Object.fromEntries(["01", "02", "03"].map((m) => [`${m}/2026`, { Injetada: 5000, Estimada: 6000, Compensada: 4800 }])) } });
        return resp(LISTA);
      },
    } as unknown as ClienteOrange;
    const anterior = { usinaId: 10, usina: "UFV IBITITA", competencia: "2025-12", em: "2026-01-05T10:00:00.000Z", chave: "x", ganhoKwhAno: 1000, ucs: 2, status: "Optimal", cargaContratoPct: 80, retirar: 0, compensadoMesPropostoKwh: 5000, compensadoMesAtualKwh: 4500 };
    const r = await rateioSobDemanda(cliente, 10, "2026-10", [anterior]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.resumo).toMatchObject({ ucs: 2, status: "Optimal" });
    expect(r.arquivos.map((a) => a.tipo)).toEqual(["rateio", "ucs", "relatorio"]);
    // período da análise: do 1º mês com injeção (01/2026) até a base (10/2026); injeção em 3 meses
    expect(r.avisos.join(" ")).toMatch(/Injeção média com 3 de 10 meses do período \(01\/2026 a 10\/2026\)/);
    // consumo de todos os meses do período (01 a 10/2026); sem total na Unidade Rateio GD, vale o Relatório Gerencial
    expect(r.consumoCompetencias.map((x) => x.competencia)).toEqual(["2026-10", "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01"]);
    expect(r.consumoCompetencias.every((x) => x.fonte === "relatorio" && x.kwh === 5150)).toBe(true);
    expect(r.periodo?.mesesConsumo).toBe(10);
    expect(r.consumoCompetencias[0].unidadeRateio).toMatchObject({ Nr_Saldo_Kwh: 2700.5, Nr_MediaConsumoCompensavel_Kwh: 5000, Nr_MediaEnergiaCompensada_Kwh: 4850 });
    // a planilha sai no modelo novo e a ferramenta lê de volta os meses de cada linha
    const { importarSheets } = await import("@/modules/rateio/grid");
    const arq = r.arquivos.find((a) => a.tipo === "rateio")!;
    expect(arq.nome).toMatch(/^Analise_Rateio_/);
    const volta = importarSheets(await lerXlsx(new Uint8Array(Buffer.from(arq.base64, "base64")).buffer)).usinas.find((x) => x.ucs.length);
    expect(volta?.cabecalhoAnalise).toMatchObject({ mesesPeriodo: 10, mesesInjetada: 3, injetada: 15000, contratada: 18000 });
    expect(volta?.meses).toBe(3);
    // sem IA configurada no teste: vale o parecer padrão, com os números do cálculo
    expect(r.parecer.fonte).toBe("template");
    expect(r.parecer.texto.length).toBeGreaterThan(50);
    // mudanças: só UCs que mudam, as que saem primeiro, sem dados além do necessário
    expect(r.mudancas.every((m) => m.acao !== "manter")).toBe(true);
    const ordem = r.mudancas.map((m) => (m.acao === "retirar" ? 0 : 1));
    expect(ordem).toEqual([...ordem].sort());
    for (const m of r.mudancas) expect(Object.keys(m).sort()).toEqual(["acao", "apelido", "compensavelKwh", "instalacao", "pctAtual", "pctProposto", "saldoKwh"]);
    // quanto economizou: totais do relatório da base (modelo padrão: economia UC a UC do Orange)
    expect(r.economia).toMatchObject({ competencia: "2026-10", modelo: "padrao", economiaRs: 650, custoCativoRs: 4500, faturaRecebidaRs: 500, compensadoKwh: 5000 });
    // quanto o rateio anterior bateu: 4.800 compensados por mês × 5.000 previstos
    expect(r.acompanhamento).toMatchObject({ base: "2025-12", previstoMesKwh: 5000, semMudancaMesKwh: 4500, realizadoMesKwh: 4800, aderenciaPct: 96 });
    expect(r.acompanhamento?.meses.map((m) => m.comp)).toEqual(["2026-01", "2026-02", "2026-03"]);
    // previsão guardada para o próximo acompanhamento e ganho em R$ pela tarifa das UCs
    expect(r.resumo.compensadoMesPropostoKwh).toBeGreaterThan(0);
    expect(r.resumo.tarifaMediaKwh).toBeCloseTo(0.88);
    expect(r.resumo.ganhoRsAno).toBeCloseTo(r.resumo.ganhoKwhAno * 0.88, -1);
    // lista do rateio da base + totais da Unidade Rateio GD de cada um dos 10 meses do período
    expect(chamadas.filter((x) => x.startsWith("/unidaderateiogd"))).toHaveLength(11);
    const outra = await rateioSobDemanda(cliente, 999, "2026-10");
    expect(outra).toEqual({ ok: false, erro: "Usina não encontrada no Orange para este usuário." });
  }, 60000);
});

describe("acompanhamento do rateio anterior", () => {
  it("compara o previsto do último rateio anterior à base com o compensado nos meses seguintes", async () => {
    const { acompanharAnterior } = await import("@/modules/orange/sob-demanda");
    const { compensadaDoPainel } = await import("@/modules/orange/gd");
    const painel = { "Resumo.08/2026.Compensada": "400.000", "Resumo.09/2026.Compensada": 420000, "Resumo.10/2026.Compensada": 0, "Resumo.07/2026.Compensada": 390000, "Resumo.09/2026.Injetada": 1 };
    expect(compensadaDoPainel(painel)).toEqual([
      { comp: "2026-07", kwh: 390000 },
      { comp: "2026-08", kwh: 400000 },
      { comp: "2026-09", kwh: 420000 },
    ]);
    const h = (competencia: string, em: string, previsto?: number) => ({ usinaId: 1, usina: "U", competencia, em, chave: em, ganhoKwhAno: 0, ucs: 1, status: "Optimal", cargaContratoPct: null, retirar: 0, compensadoMesPropostoKwh: previsto });
    const lista = [h("2026-09", "2026-10-02", 500000), h("2026-07", "2026-08-01", 400000), h("2026-07", "2026-08-03", 410000), h("2026-06", "2026-07-01"), { ...h("2026-05", "2026-06-01", 1), usinaId: 2 }];
    // base 09/2026: o anterior é o mais novo de 07/2026 (o de 09/2026 é o próprio mês)
    const a = acompanharAnterior(lista, 1, "2026-09", painel);
    expect(a).toMatchObject({ base: "2026-07", em: "2026-08-03", previstoMesKwh: 410000, realizadoMesKwh: 410000, aderenciaPct: 100 });
    expect(a?.meses.map((m) => m.comp)).toEqual(["2026-08", "2026-09"]);
    // sem mês compensado depois da base: aguardando
    expect(acompanharAnterior(lista, 1, "2026-10", {})).toMatchObject({ base: "2026-09", realizadoMesKwh: null, aderenciaPct: null });
    // sem rateio anterior com previsão
    expect(acompanharAnterior(lista, 1, "2026-06", painel)).toBeNull();
  });
});

describe("rateio a partir do último Relatório Gerencial aprovado", () => {
  it("acha a competência aprovada mais recente e usa a versão aprovada", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-28T12:00:00Z"));
    const { rateioSobDemanda } = await import("@/modules/orange/sob-demanda");
    const pedidosList: string[] = [];
    const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
    const cliente = {
      texto: async () => ({ url: "/GestaoUsinaGD/Index", status: 200, html: `<div data-main-form-filter data-url="/GestaoUsinaGD/Filtrar"></div>` }),
      pedir: async (c: string, init: RequestInit = {}) => {
        if (c.startsWith("/cadastrousinagd")) return resp(USINAS);
        if (c.startsWith("/unidaderateiogd")) {
          expect(JSON.parse(String(init.body)).competencia).toBe("09/2026");
          return resp(UCS);
        }
        if (c.startsWith("/gestaousinagd/resumo")) return resp({ data: { Nr_Status: 2 } });
        if (c.startsWith("/GestaoUsinaGD/GetClientesUsina")) return resp({ data: [{ Id: 7, Titulo: "TIM" }] });
        if (c.startsWith("/GestaoUsinaGD/Filtrar")) return resp({ success: true, data: { Resumo: { "08/2026": { Injetada: 5000, Estimada: 6000 }, "09/2026": { Injetada: 5200, Estimada: 6000 } } } });
        if (c.startsWith("/GestaoUsinaGD/List")) {
          pedidosList.push(decodeURIComponent(c.split("?")[1]));
          const setembro = c.includes("Competencia=09%2F2026");
          const versoes = setembro ? [{ Id: 50, Title: "v1", Id_Usuario_Aprovacao: 3, Dt_UpdateDate_F: "05/10/2026", Tx_NomeUsuarioAprovacao: "Fulano" }, { Id: 51, Title: "v2", Id_Usuario_Aprovacao: null }] : [{ Id: 60, Title: "v1", Id_Usuario_Aprovacao: null }];
          return resp({ data: { ...LISTA.data, relatoriosGerencial: versoes } });
        }
        return resp({});
      },
    } as unknown as ClienteOrange;
    const r = await rateioSobDemanda(cliente, 10);
    vi.useRealTimers();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.competencia).toBe("2026-09");
    expect(r.avisos[0]).toMatch(/aprovado de 09\/2026 \(aprovado em 05\/10\/2026 por Fulano\)/);
    expect(pedidosList.some((q) => q.includes("relatorioGerencialId=50"))).toBe(true);
    expect(r.resumo.acoes.manter + r.resumo.acoes.aumentar + r.resumo.acoes.reduzir + r.resumo.acoes.retirar).toBe(2);
  }, 60000);
});

describe("histórico de rateios", () => {
  it("guarda planilha e resumo e lista do mais novo para o mais velho", async () => {
    guardado.clear();
    const { guardarRateio, listarRateios } = await import("@/modules/orange/historico-rateios");
    const resumo = { ganhoKwhAno: 1000, ucs: 10, status: "Optimal", cargaContratoPct: 95, acoes: { retirar: 2 } } as never;
    const a = await guardarRateio(1, "UFV A", "2026-09", resumo, Buffer.from("x"));
    const detalhe = { periodo: { mesesPeriodo: 9, mesesInjetada: 5 }, planilha: { injecaoMesKwh: 203741 }, saldoFinalAtualKwh: 1, saldoFinalPropostoKwh: 0, acoes: { retirar: 2 }, sensibilidade: null, qualidade: ["Saldo zero em todas as 12 UCs"], consumoCompetencias: [], avisos: [] } as never;
    const b = await guardarRateio(2, "UFV B", "2026-10", resumo, Buffer.from("y"), detalhe);
    expect(a?.chave).toMatch(/^orange\/coletas\/2026-09\/rateio_UFV_A_\d{14}\.xlsx$/);
    expect((await listarRateios()).map((r) => r.usina)).toEqual(["UFV B", "UFV A"]);
    expect(guardado.get(b!.chave)?.toString()).toBe("y");
    // as entradas do cálculo ficam guardadas para auditar o rateio depois
    expect((await listarRateios())[0].detalhe).toMatchObject({ periodo: { mesesInjetada: 5 }, qualidade: ["Saldo zero em todas as 12 UCs"] });
    expect((await listarRateios())[1].detalhe).toBeUndefined();
  });
});

describe("acompanhamento da carteira", () => {
  it("compara o último rateio de cada usina com o compensado no Orange e soma a economia", async () => {
    guardado.clear();
    const { atualizarCarteira, lerCarteira } = await import("@/modules/orange/acompanhamento-carteira");
    const h = (usinaId: number, usina: string, competencia: string, em: string, previsto?: number) => ({ usinaId, usina, competencia, em, chave: em, ganhoKwhAno: 12000, ganhoRsAno: 10000, ucs: 2, status: "Optimal", cargaContratoPct: 80, retirar: 0, compensadoMesPropostoKwh: previsto, compensadoMesAtualKwh: previsto ? previsto - 500 : undefined });
    // usina 10 tem dois rateios (vale o mais novo); a 20 não tem previsão (fica de fora)
    const rateios = [h(10, "UFV IBITITA", "2026-08", "2026-09-10T10:00:00Z", 5000), h(10, "UFV IBITITA", "2026-06", "2026-07-10T10:00:00Z", 9999), h(20, "UFV ALTO DO PAJEU I", "2026-08", "2026-09-10T10:00:00Z")];
    guardado.set("orange/rateios.json", Buffer.from(JSON.stringify(rateios)));
    const pedidos: string[] = [];
    const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
    const cliente = {
      texto: async () => ({ url: "/GestaoUsinaGD/Index", status: 200, html: `<div data-main-form-filter data-url="/GestaoUsinaGD/Filtrar"></div>` }),
      pedir: async (c: string, init: RequestInit = {}) => {
        pedidos.push(`${init.method ?? "GET"} ${c.split("?")[0]}`);
        if (c.startsWith("/cadastrousinagd")) return resp(USINAS);
        if (c.startsWith("/gestaousinagd/resumo")) return resp({ data: { Nr_Status: 2 } });
        if (c.startsWith("/GestaoUsinaGD/GetClientesUsina")) return resp({ data: [{ Id: 7, Titulo: "TIM" }] });
        if (c.startsWith("/GestaoUsinaGD/Filtrar")) return resp({ success: true, data: { Resumo: { "08/2026": { Injetada: 5000, Compensada: 4000 }, "09/2026": { Injetada: 5200, Compensada: 4900 }, "10/2026": { Injetada: 5100, Compensada: 5100 } } } });
        if (c.startsWith("/GestaoUsinaGD/List")) return resp({ data: { ...LISTA.data, relatoriosGerencial: [{ Id: 70, Title: "v1", Id_Usuario_Aprovacao: 3, Dt_UpdateDate_F: "05/11/2026", Tx_NomeUsuarioAprovacao: "Fulano" }] } });
        return resp({});
      },
    } as unknown as ClienteOrange;
    const c = await atualizarCarteira(cliente, new Date("2026-11-15T12:00:00Z"));
    expect(c.ate).toBe("2026-10");
    expect(c.itens.map((i) => i.usinaId)).toEqual([10]);
    const i = c.itens[0];
    // base 08/2026: meses 09 e 10 → (4.900 + 5.100) ÷ 2 = 5.000 = 100% do previsto
    expect(i.acompanhamento).toMatchObject({ base: "2026-08", previstoMesKwh: 5000, realizadoMesKwh: 5000, aderenciaPct: 100 });
    expect(i.economia).toMatchObject({ competencia: "2026-10", aprovado: true, economiaRs: 650 });
    expect(i.economia?.colunas.map((x) => x.campo)).toContain("NrEconomiaUC");
    expect(c.totais).toMatchObject({ usinas: 1, ganhoRsAno: 10000, economiaRs: 650, aderenciaPct: 100 });
    // só consultas: nada de criar, aprovar ou recalcular no Orange
    expect(pedidos.some((p) => /abrircadeado|aprovarversao|criarversao|Recalcular|Importar|Salvar|Insert|Delete/i.test(p))).toBe(false);
    expect(await lerCarteira()).toMatchObject({ ate: "2026-10", pendentes: 0 });
  }, 60000);

  it("sem tempo, guarda o que leu e deixa o resto na fila", async () => {
    guardado.clear();
    const { atualizarCarteira } = await import("@/modules/orange/acompanhamento-carteira");
    guardado.set("orange/rateios.json", Buffer.from(JSON.stringify([{ usinaId: 10, usina: "UFV IBITITA", competencia: "2026-08", em: "2026-09-10T10:00:00Z", chave: "a", ganhoKwhAno: 1, ucs: 1, status: "Optimal", cargaContratoPct: null, retirar: 0, compensadoMesPropostoKwh: 100 }])));
    const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
    const cliente = {
      texto: async () => ({ url: "/GestaoUsinaGD/Index", status: 200, html: `<div data-main-form-filter data-url="/GestaoUsinaGD/Filtrar"></div>` }),
      pedir: async (c: string) => resp(c.startsWith("/cadastrousinagd") ? USINAS : {}),
    } as unknown as ClienteOrange;
    const c = await atualizarCarteira(cliente, new Date("2026-11-15T12:00:00Z"), -1);
    expect(c.pendentes).toBe(1);
    expect(c.itens).toEqual([]);
  });
});

describe("UCs compartilhadas com outras usinas", () => {
  const USINAS2 = { data: [{ Id_Usina: 10, Tx_NomeUsina: "UFV A", DistribuidoraNome: "CELPE" }, { Id_Usina: 30, Tx_NomeUsina: "UFV B", DistribuidoraNome: "CELPE" }, { Id_Usina: 40, Tx_NomeUsina: "UFV C", DistribuidoraNome: "COELBA" }] };
  const linhaUc = (usina: number, inst: string, pct: number, comp: number) => ({ id_Usina: usina, Id_Empresa: Number(inst.slice(-3)), Nr_Numero_Instalacao: inst, Tx_Apelido: `UC-${inst}`, Tx_SubGrupo: "B3", Nr_Percentual: pct, Nr_Saldo_Kwh: 0, Nr_MediaConsumoCompensavel_Kwh: comp, Nr_MediaEnergiaCompensada_Kwh: comp, Nr_RsKwh: 0.8 });
  const cliente = (outrasUcs: object[], pedidos: string[]) => {
    const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
    return {
      texto: async () => ({ url: "/GestaoUsinaGD/Index", status: 200, html: `<div data-main-form-filter data-url="/GestaoUsinaGD/Filtrar"></div>` }),
      pedir: async (c: string, init: RequestInit = {}) => {
        pedidos.push(`${init.method ?? "GET"} ${c.split("?")[0]} ${init.body ?? ""}`);
        if (c.startsWith("/cadastrousinagd")) return resp(USINAS2);
        if (c.startsWith("/unidaderateiogd")) {
          const ids = JSON.parse(String(init.body)).usinaIds as number[];
          // só as usinas da mesma distribuidora são consultadas
          expect(ids.includes(40)).toBe(false);
          return resp({ data: ids.includes(10) ? [linhaUc(10, "7.001.234", 60, 3000), linhaUc(10, "7005678", 40, 2000)] : outrasUcs });
        }
        if (c.startsWith("/gestaousinagd/resumo")) return resp({ data: { Nr_Status: 2 } });
        if (c.startsWith("/GestaoUsinaGD/GetClientesUsina")) return resp({ data: [{ Id: 7, Titulo: "TIM" }] });
        if (c.startsWith("/GestaoUsinaGD/Filtrar")) return resp({ success: true, data: { Resumo: Object.fromEntries(["01", "02", "03"].map((m) => [`${m}/2026`, { Injetada: 5000, Estimada: 6000 }])) } });
        return resp(LISTA);
      },
    } as unknown as ClienteOrange;
  };

  it("acha a UC que também recebe da outra usina e desconta esse crédito no ganho", async () => {
    const { rateioSobDemanda } = await import("@/modules/orange/sob-demanda");
    const pedidos: string[] = [];
    // a mesma instalação (escrita de outro jeito) está a 50% na UFV B, que injeta 5.000 kWh/mês
    const r = await rateioSobDemanda(cliente([linhaUc(30, "7001234", 50, 3000)], pedidos), 10, "2026-10");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const comum = r.resumo.qualidade.find((q) => q.titulo === "1 UC(s) também estão no rateio de outras usinas");
    expect(comum?.nivel).toBe("atencao");
    expect(comum?.detalhe).toMatch(/UFV B: cerca de 2\.500 kWh\/mês/);
    // o relatório do teste tem saldo e a lista não: também aparece
    expect(r.resumo.qualidade.some((q) => q.titulo === "O Relatório Gerencial tem saldo, a lista do rateio não")).toBe(true);
    expect(r.resumo.sensibilidade?.descontandoOutras).toMatchObject({ ucs: 1, kwhMes: 2500, usinas: ["UFV B"] });
    expect(typeof r.resumo.sensibilidade?.descontandoOutras?.ganhoKwh).toBe("number");
    expect(pedidos.some((p) => /abrircadeado|aprovarversao|criarversao|Recalcular|Importar|Salvar|Insert|Delete/i.test(p))).toBe(false);
  }, 60000);

  it("sem UC em comum: registra que conferiu as outras usinas", async () => {
    const { rateioSobDemanda } = await import("@/modules/orange/sob-demanda");
    const r = await rateioSobDemanda(cliente([linhaUc(30, "9999999", 50, 3000)], []), 10, "2026-10");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.resumo.sensibilidade?.descontandoOutras).toBeUndefined();
    const info = r.resumo.qualidade.find((q) => q.titulo === "Nenhuma UC desta usina está no rateio de outra usina");
    expect(info?.detalhe).toMatch(/nas 1 outras usinas da CELPE/);
  }, 60000);
});

describe("período da análise como a equipe faz", () => {
  it("começa em janeiro do ano da base, conta a injeção só dos meses lidos e o contrato no período todo", async () => {
    const { periodoAnalise } = await import("@/modules/orange/gd");
    // out–dez/2025 com sol forte ficam de fora: a equipe começa em janeiro do ano da base
    const painel: Record<string, number> = {};
    for (const m of ["10", "11", "12"]) Object.assign(painel, { [`Resumo.${m}/2025.Injetada`]: 336000, [`Resumo.${m}/2025.Estimada`]: 220800 });
    for (let m = 1; m <= 9; m++) {
      const mm = String(m).padStart(2, "0");
      painel[`Resumo.${mm}/2026.Estimada`] = 218400;
      painel[`Resumo.${mm}/2026.Injetada`] = [1, 3, 5, 8, 9].includes(m) ? 203740.6 : 0;
    }
    const p = periodoAnalise(painel, "2026-09")!;
    expect(p).toMatchObject({ inicio: "2026-01", mesesPeriodo: 9, mesesInjetada: 5, contratada: 218400 * 9 });
    expect(p.injetada).toBeCloseTo(203740.6 * 5);
    // ano da base ainda sem injeção lida: volta aos 12 meses até a base
    const cedo = periodoAnalise({ "Resumo.11/2025.Injetada": 100, "Resumo.11/2025.Estimada": 90, "Resumo.01/2026.Estimada": 90 }, "2026-01")!;
    expect(cedo).toMatchObject({ inicio: "2025-11", mesesPeriodo: 3, mesesInjetada: 1 });
    // usina que começou no meio do ano: começa no primeiro mês com dados
    const nova = periodoAnalise({ "Resumo.04/2026.Estimada": 50, "Resumo.05/2026.Injetada": 40, "Resumo.05/2026.Estimada": 50 }, "2026-06")!;
    expect(nova).toMatchObject({ inicio: "2026-04", mesesPeriodo: 3, mesesInjetada: 1, contratada: 100 });
  });

  it("o consumo do mês vem da Energia Total Consumida da página Unidade Rateio GD", async () => {
    const { rateioSobDemanda } = await import("@/modules/orange/sob-demanda");
    const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
    const uc = (inst: string, pct: number) => ({ id_Usina: 10, Id_Empresa: 1, Nr_Numero_Instalacao: inst, Tx_Apelido: `UC-${inst}`, Tx_SubGrupo: "B3", Nr_Percentual: pct, Nr_Saldo_Kwh: 0, Nr_Saldo_Kwh_F: "1.633,81", Nr_MediaConsumoCompensavel_Kwh: 3000, Nr_MediaEnergiaCompensada_Kwh: 2800, Nr_EnergiaTotalConsumida_Kwh: 3100.29 });
    const cliente = {
      texto: async () => ({ url: "/GestaoUsinaGD/Index", status: 200, html: `<div data-main-form-filter data-url="/GestaoUsinaGD/Filtrar"></div>` }),
      pedir: async (c: string) => {
        if (c.startsWith("/cadastrousinagd")) return resp(USINAS);
        if (c.startsWith("/unidaderateiogd")) return resp({ data: [uc("7001234", 60), uc("7005678", 40)] });
        if (c.startsWith("/gestaousinagd/resumo")) return resp({ data: { Nr_Status: 2 } });
        if (c.startsWith("/GestaoUsinaGD/GetClientesUsina")) return resp({ data: [{ Id: 7, Titulo: "TIM" }] });
        if (c.startsWith("/GestaoUsinaGD/Filtrar")) return resp({ success: true, data: { Resumo: Object.fromEntries(["01", "02", "03"].map((m) => [`${m}/2026`, { Injetada: 5000, Estimada: 6000 }])) } });
        return resp(LISTA);
      },
    } as unknown as ClienteOrange;
    const r = await rateioSobDemanda(cliente, 10, "2026-10");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.consumoCompetencias[0]).toMatchObject({ fonte: "unidadeRateio", kwh: 6200.58, relatorioKwh: 5150 });
    // saldo só no campo formatado: lido (1.633,81 por UC)
    expect(r.resumo.planilha.saldoKwh).toBe(3268);
  }, 60000);
});

describe("captura no Supabase", () => {
  it("monta as linhas de energia por mês e das UCs do rateio com saldo", async () => {
    const { linhasEnergia, linhasRateio } = await import("@/modules/orange/banco");
    const energia = linhasEnergia(348, { "Resumo.09/2026.Injetada": "203.740,6", "Resumo.09/2026.Estimada": 218400, "Resumo.09/2026.Compensada": 241170, "Resumo.08/2026.Injetada": 0, "serie:Geração realizada": 1 });
    expect(energia).toEqual(
      expect.arrayContaining([
        { id_usina: 348, competencia: "2026-09-01", injetada_kwh: 203740.6, estimada_kwh: 218400, compensada_kwh: 241170 },
        { id_usina: 348, competencia: "2026-08-01", injetada_kwh: 0, estimada_kwh: null, compensada_kwh: null },
      ]),
    );
    const uc = { usinaId: 348, usina: "U", idUnidade: "82614", instalacao: "3.542.844.035-54", apelido: "SP-1", subgrupo: "B3", pct: 1.09, saldoKwh: 35278.72, compensavelKwh: 1261.54, compensadoKwh: 2523.09, rsKwh: 0.9, compensavelMesKwh: 1300, energiaTotalKwh: 1400.5 };
    const linhas = linhasRateio(348, "2026-09", [uc, { ...uc, pct: 2 }]);
    expect(linhas).toHaveLength(1); // a mesma instalação vem uma vez só
    expect(linhas[0]).toMatchObject({ competencia: "2026-09-01", instalacao: "354284403554", instalacao_formatada: "3.542.844.035-54", percentual: 2, saldo_kwh: 35278.72, consumo_compensavel_mes_kwh: 1300, energia_total_consumida_kwh: 1400.5 });
  });

  it("sem banco configurado, não guarda e não reclama", async () => {
    const { gravarCaptura } = await import("@/modules/orange/banco");
    expect(await gravarCaptura({ usinas: [{ id: 1, nome: "U", apelido: "", distribuidora: "X" }] })).toEqual({ linhas: {}, falhas: [] });
  });
});
