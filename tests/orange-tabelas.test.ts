import { afterEach, describe, expect, it, vi } from "vitest";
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
// grava em memória no lugar do banco (mantém os conversores de verdade)
const gravadas: { tabela: string; linhas: Record<string, unknown>[] }[] = [];
vi.mock("@/modules/orange/tabelas", async (original) => ({
  ...(await original<typeof import("@/modules/orange/tabelas")>()),
  gravarTabela: async (tabela: string, linhas: Record<string, unknown>[]) => (gravadas.push({ tabela, linhas }), linhas.length),
}));

import { ClienteOrange, conferirSomenteLeitura, ErroOrange } from "@/modules/orange/cliente";
import { coletar } from "@/modules/orange/coleta";
import { lerUcs, lerUsinas, linhasGerencial } from "@/modules/orange/gd";
import { dataCompetencia, linhasFaturas, linhasGeracao, linhasRateio, linhasUsinas, sqlUpsert } from "@/modules/orange/tabelas";

const USINAS = { data: [{ Id_Usina: 10, Tx_NomeUsina: "UFV IBITITA", Tx_Apelido: "IBT", DistribuidoraNome: "COELBA" }] };
const UCS = {
  data: [
    { id_Usina: 10, Id_Empresa: 1, Nr_Numero_Instalacao: "7001234", Tx_Apelido: "BA-0001", Tx_SubGrupo: "B3", Nr_Percentual: 60, Nr_Saldo_Kwh: 1200, Nr_MediaConsumoCompensavel_Kwh: 3000, Nr_MediaEnergiaCompensada_Kwh: 2900, Nr_RsKwh: 0.88 },
    { id_Usina: 10, Id_Empresa: 2, Nr_Numero_Instalacao: "7005678", Tx_Apelido: "BA-0002", Tx_SubGrupo: "B3", Nr_Percentual_F: "40,00", Nr_Saldo_Kwh_F: "1.500,50" },
  ],
};
// modelo TIM (40): custo cativo = consumo × tarifa; custo GD = fatura da usina + locação + O&M + terreno
const LISTA_TIM = {
  data: {
    list: [
      {
        TipoRemuneracaoVariavel: 40,
        aaData: [{ Id_Empresa: 1, Nr_Instalacao: "7001234", Tx_Apelido: "BA-0001", PercentualRateioCompetencia: 60, NrEnergiaTotalConsumida: 1000, NrEnergiaCompensada: 900, NrSaldoMensal: 30, NrTarifaCativo: 0.9, NrFaturaRecebida: 100, NrFaturaUsina: 200, Locacao: 50, OperacaoManutencao: 25, AluguelTerreno: 5 }],
      },
      {
        TipoRemuneracaoVariavel: 46,
        aaData: [{ Id_Empresa: 2, Nr_Instalacao: "7005678", Tx_Apelido: "BA-0002", PercentualRateioCompetencia: 40, NrEnergiaTotalConsumida: 2050, NrEnergiaCompensada: 2000, NrSaldoMensal: 50, NrFaturaSimulada: 1800, NrFaturaRecebida: 200, NrEconomiaUC: 250, Nr_DespesaTotal_Final: 1350 }],
      },
    ],
  },
};
const PAINEL = { "Resumo.09/2026.Injetada": "12.345,6", "Resumo.09/2026.Estimada": 13000, "Resumo.10/2026.Injetada": 11000, "Resumo.10/2026.Compensada": "10.500", "Resumo.PERÍODO.Estimada": 99, "serie:Geração realizada": 5 };

describe("Orange somente leitura", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("bloqueia ações que gravam no Orange e deixa passar as consultas", () => {
    for (const [rota, metodo] of [
      ["/GestaoUsinaGD/AprovarVersao", "GET"],
      ["/GestaoUsinaGD/abrircadeado", "GET"],
      ["/GestaoUsinaGD/RecalcularEnergia", "POST"],
      ["/Fatura/Salvar", "POST"],
      ["/Fatura/Upload", "POST"],
      ["/AuditoriaFatura/EnviarToken", "POST"],
      ["/CadastroUsinaGD/Editar", "POST"],
    ])
      expect(() => conferirSomenteLeitura(rota, metodo), rota).toThrow(ErroOrange);
    for (const [rota, metodo] of [
      ["/Login/Login", "POST"],
      ["/unidaderateiogd/getpercentualrateiobyidsusina", "POST"],
      ["/GestaoUsinaGD/Filtrar", "POST"],
      ["/GestaoUsinaGD/List", "GET"],
      ["/CadastroUsinaGD/Editar/10", "GET"],
      ["/Fatura/Listar", "GET"],
    ])
      expect(() => conferirSomenteLeitura(rota, metodo), rota).not.toThrow();
  });

  it("o cliente recusa a gravação antes de chamar o Orange", async () => {
    const fetchFalso = vi.fn();
    vi.stubGlobal("fetch", fetchFalso);
    await expect(new ClienteOrange().pedir("/Fatura/Salvar", { method: "POST", body: "x" })).rejects.toThrow(/somente leitura/);
    expect(fetchFalso).not.toHaveBeenCalled();
  });
});

describe("tabelas do Orange", () => {
  it("monta as linhas de usinas, rateio (com saldo) e geração por competência", () => {
    const usinas = lerUsinas(USINAS);
    expect(linhasUsinas(usinas)).toEqual([{ id_usina: 10, nome: "UFV IBITITA", apelido: "IBT", distribuidora: "COELBA" }]);
    const rateio = linhasRateio(lerUcs(UCS, usinas), "2026-10");
    expect(rateio[1]).toMatchObject({ id_usina: 10, competencia: "2026-10-01", instalacao: "7005678", percentual: 40, saldo_kwh: 1500.5, rs_kwh: null });
    expect(linhasGeracao(10, PAINEL)).toEqual([
      { id_usina: 10, competencia: "2026-09-01", injetada_kwh: 12345.6, estimada_kwh: 13000, compensada_kwh: null },
      { id_usina: 10, competencia: "2026-10-01", injetada_kwh: 11000, estimada_kwh: null, compensada_kwh: 10500 },
    ]);
    expect(linhasGeracao(10, undefined)).toEqual([]);
    expect(dataCompetencia("2026-01")).toBe("2026-01-01");
  });

  it("faturas UC a UC pela regra de cada modelo do relatório", () => {
    const linhas = linhasGerencial(LISTA_TIM);
    const f = linhasFaturas(10, "2026-10", "TIM S.A.", [...linhas, linhas[0]]);
    expect(f).toHaveLength(2); // UC repetida entra uma vez
    // TIM: cativo 1000 × 0,9 = 900; GD 200 + 50 + 25 + 5 = 280; economia 900 − 100 − 280 = 520
    expect(f[0]).toMatchObject({ instalacao: "7001234", modelo: 40, cliente: "TIM S.A.", custo_cativo_rs: 900, fatura_recebida_rs: 100, custo_gd_rs: 280, economia_rs: 520, saldo_mensal_kwh: 30 });
    // outros modelos: campos do próprio relatório
    expect(f[1]).toMatchObject({ instalacao: "7005678", modelo: 46, custo_cativo_rs: 1800, fatura_recebida_rs: 200, custo_gd_rs: 1350, economia_rs: 250 });
  });

  it("gera um upsert parametrizado pela chave da tabela", () => {
    const { texto, valores } = sqlUpsert("orange_rateio", [
      { id_usina: 10, competencia: "2026-10-01", instalacao: "1", saldo_kwh: 5 },
      { id_usina: 10, competencia: "2026-10-01", instalacao: "2", saldo_kwh: null },
    ]);
    expect(texto).toBe(
      "insert into orange_rateio (id_usina, competencia, instalacao, saldo_kwh) values ($1, $2, $3, $4), ($5, $6, $7, $8) on conflict (id_usina, competencia, instalacao) do update set saldo_kwh = excluded.saldo_kwh, atualizado_em = now()",
    );
    expect(valores).toEqual([10, "2026-10-01", "1", 5, 10, "2026-10-01", "2", null]);
  });

  it("a coleta grava usinas, rateio, faturas e geração", async () => {
    guardado.clear();
    gravadas.length = 0;
    const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
    const cliente = {
      texto: async () => ({ url: "/GestaoUsinaGD/Index", status: 200, html: `<div data-main-form-filter data-url="/GestaoUsinaGD/Filtrar"></div>` }),
      pedir: async (c: string) => {
        if (c.startsWith("/cadastrousinagd/usinausuario")) return resp(USINAS);
        if (c.startsWith("/unidaderateiogd/")) return resp(UCS);
        if (c.startsWith("/gestaousinagd/resumoprocessamentocompetencia")) return resp({ data: { Nr_Status: 2 } });
        if (c.startsWith("/GestaoUsinaGD/GetClientesUsina/")) return resp({ data: [{ Id: 7, Titulo: "TIM S.A." }] });
        if (c.startsWith("/GestaoUsinaGD/List")) return resp(LISTA_TIM);
        if (c.startsWith("/GestaoUsinaGD/Filtrar")) return resp({ data: { Resumo: { "09/2026": { Injetada: 1000, Estimada: 1100 } } } });
        throw new Error(`não esperado: ${c}`);
      },
    } as unknown as ClienteOrange;
    const ind = await coletar(null, "2026-10", { cliente });
    const por = (t: string) => gravadas.filter((g) => g.tabela === t).flatMap((g) => g.linhas);
    expect(por("orange_usinas")).toHaveLength(1);
    expect(por("orange_rateio").map((l) => l.instalacao)).toEqual(["7001234", "7005678"]);
    expect(por("orange_faturas")).toHaveLength(2);
    expect(por("orange_geracao")).toEqual([{ id_usina: 10, competencia: "2026-09-01", injetada_kwh: 1000, estimada_kwh: 1100, compensada_kwh: null }]);
    expect(ind.tabelas).toEqual({ orange_usinas: 1, orange_rateio: 2, orange_faturas: 2, orange_geracao: 1 });
    // a usina sempre vai antes (chave estrangeira das outras tabelas)
    expect(gravadas[0].tabela).toBe("orange_usinas");
  });
});
