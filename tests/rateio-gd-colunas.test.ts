import { describe, expect, it } from "vitest";
import { ErroPlanilha, ErroSemUsinas, lerPlanilha } from "../public/rateio-gd/planilha.js";

// Coluna com título que o app não conhece: a pessoa escolhe qual é, entre as colunas livres do arquivo. Dados fictícios.
type Celula = string | number;
type Aba = Celula[][];
type Escolhas = Parameters<typeof lerPlanilha>[2];
const COMP = "2026-11";
const usinas = (): Aba => [
  ["Usina", "Distribuidora", "Contratada", "Gerada média"],
  ["UFV CEDRO", "LIGHT", 30000, 28000],
  ["UFV OPALA", "LIGHT", 20000, 21000],
];
const ucs = (): Aba => [
  ["Instalação", "Usina", "% do Rateio", "Saldo", "Consumo compensável"],
  ["771001", "UFV CEDRO", 60, 900, 12000],
  ["771002", "UFV CEDRO", 40, 0, 9000],
  ["772001", "UFV OPALA", 100, 5400, 18000],
];
/** Troca títulos da aba: { "Saldo": "Saldo final" }. */
const com = (aba: Aba, troca: Record<string, string>): Aba => [aba[0].map((t) => troca[t] ?? t), ...aba.slice(1)];
const mais = (aba: Aba, titulo: string, valores: Celula[]): Aba => aba.map((l, i) => [...l, i ? (valores[i - 1] ?? "") : titulo]);
const abas = (u: Aba, c: Aba, nomes = ["Usinas", "UCs"]) => [{ nome: "carteira.xlsx", abas: [{ nome: nomes[0], matriz: u }, { nome: nomes[1], matriz: c }] }];
const ler = (u: Aba, c: Aba, escolhas?: Escolhas, nomes?: string[]) => lerPlanilha(abas(u, c, nomes), COMP, escolhas);
function recusa(ler: () => unknown): ErroPlanilha {
  try {
    ler();
  } catch (e) {
    if (e instanceof ErroPlanilha) return e;
    throw e;
  }
  throw new Error("a planilha devia ter sido recusada");
}
const item = (r: { conferencia: { codigo: string; detalhe: string }[] }, codigo: string) => r.conferencia.find((x) => x.codigo === codigo);
const opcoes = (e: ErroPlanilha, campo: string) => e.faltas.find((f) => f.campo === campo)?.opcoes.map((o) => o.rotulo);

describe("coluna que falta: o que oferecer", () => {
  it("as colunas livres da aba, com um exemplo do que há nelas", () => {
    const e = recusa(() => ler(usinas(), com(mais(ucs(), "Obs", ["ok", "", "ver"]), { Saldo: "Saldo final (kWh)" })));
    expect(e.faltas).toEqual([
      { aba: "UCs", tipo: "UCs", campo: "saldoKwh", coluna: "saldo", aceitos: ["saldo", "saldo de créditos"], opcoes: [{ titulo: "saldo final kwh", rotulo: "Saldo final (kWh)", exemplo: "900" }] },
    ]);
  });

  it("só o que pode ser a coluna: número onde é número, com dígito onde é instalação, e nada de coluna vazia", () => {
    let c = com(ucs(), { Instalação: "Conta contrato", Saldo: "Banco" });
    c = mais(mais(mais(c, "Loja", ["Centro", "Norte", "Sul"]), "Vazia", []), "Energia (kWh)", [1, 2, 3]);
    const e = recusa(() => ler(usinas(), c));
    expect(opcoes(e, "saldoKwh")).toEqual(["Conta contrato", "Banco", "Energia (kWh)"]);
    expect(opcoes(e, "instalacao")).toEqual(["Conta contrato", "Banco"]); // com kWh no título é energia, não instalação
  });

  it("coluna já usada, de dado pessoal ou de título repetido não é oferecida", () => {
    let c = com(ucs(), { "Consumo compensável": "Consumo" });
    c = mais(mais(mais(mais(c, "Telefone", [2133334444]), "CPF/CNPJ", ["12.345.678/0001-95"]), "Consumo", [7]), "Titular", ["ALFA S.A."]);
    const e = recusa(() => ler(usinas(), c));
    expect(opcoes(e, "compensavelKwhMes")).toEqual(["Consumo"]);
    expect(e.faltas[0].opcoes[0].exemplo).toBe("12.000");
  });

  it("exemplo é só número: texto da planilha pode ser nome de pessoa", () => {
    const c = com(mais(ucs(), "Vínculo", ["Xavantino", "", ""]), { Usina: "Planta" });
    const e = recusa(() => ler(usinas(), c));
    expect(e.faltas[0].opcoes).toEqual([{ titulo: "planta", rotulo: "Planta", exemplo: "" }, { titulo: "vinculo", rotulo: "Vínculo", exemplo: "" }]);
    const longo = recusa(() => ler(usinas(), com(ucs(), { Instalação: "Conta contrato", ...{} }).map((l, i) => (i ? [`98765432${i}00`, ...l.slice(1)] : l))));
    expect(longo.faltas[0].opcoes).toEqual([{ titulo: "conta contrato", rotulo: "Conta contrato", exemplo: "" }]);
  });

  it("arquivo sem linha de títulos não vira opção com dado de pessoa", () => {
    const c: Aba = [["Maria da Silva", "529.982.247-25", "fulano@exemplo.com.br", 10], ["José Pereira", "111.444.777-35", "", 20]];
    expect(JSON.stringify(recusa(() => ler(usinas(), c)).faltas)).not.toMatch(/Maria|982|fulano|Pereira/);
  });
});

describe("coluna que falta: com a escolha feita", () => {
  const troca = { Instalação: "Conta contrato", Saldo: "Saldo final (MWh)" };

  it("lê pela coluna escolhida, converte MWh e diz na validação o que foi escolhido", () => {
    const r = ler(com(usinas(), { Contratada: "Contrato" }), com(ucs(), troca), { Usinas: { contratadaKwhMes: "contrato" }, UCs: { instalacao: "conta contrato", saldoKwh: "saldo final mwh" } });
    expect(r.usinas.map((u) => u.contratadaKwhMes)).toEqual([30000, 20000]);
    expect(r.ucs.map((u) => [u.instalacao, u.saldoKwh])).toEqual([["771001", 900000], ["771002", 0], ["772001", 5400000]]);
    expect(item(r, "P19")).toMatchObject({ severidade: "info", detalhe: "Usinas: Contrato = contratada · UCs: Conta contrato = instalação, Saldo final (MWh) = saldo" });
    expect(item(r, "P07")).toBeUndefined();
  });

  it("vale o título inteiro: entre a coluna em kWh e a em MWh, a que foi escolhida", () => {
    const c = mais(com(ucs(), { Saldo: "Banco (MWh)" }), "Banco (kWh)", [901, 1, 5401]);
    expect(ler(usinas(), c, { UCs: { saldoKwh: "banco kwh" } }).ucs.map((u) => u.saldoKwh)).toEqual([901, 1, 5401]);
    expect(ler(usinas(), c, { UCs: { saldoKwh: "banco mwh" } }).ucs.map((u) => u.saldoKwh)).toEqual([900000, 0, 5400000]);
  });

  it("escolha de um tipo de aba não mexe no outro, e a que não existe no arquivo não resolve", () => {
    const c = com(ucs(), { Saldo: "Contrato" });
    expect(recusa(() => ler(usinas(), c, { Usinas: { contratadaKwhMes: "contrato" } })).faltas.map((f) => f.campo)).toEqual(["saldoKwh"]);
    expect(recusa(() => ler(usinas(), c, { UCs: { saldoKwh: "banco" } })).faltas.map((f) => f.campo)).toEqual(["saldoKwh"]);
  });

  it("sem escolha, nada muda: título aceito continua valendo", () => {
    const r = ler(usinas(), ucs(), { UCs: { saldoKwh: "banco" } });
    expect(r.ucs[0].saldoKwh).toBe(900);
    expect(item(r, "P19")).toBeUndefined();
  });
});

describe("coluna que falta é a que identifica a linha", () => {
  const genericas = ["Planilha1", "Planilha2"];

  it("UCs sem a instalação, em aba de nome qualquer: pede a coluna em vez de dizer que não há UCs", () => {
    const c = com(ucs(), { Instalação: "Conta contrato" });
    const e = recusa(() => ler(usinas(), c, {}, genericas));
    expect(e.faltas.map((f) => [f.aba, f.coluna])).toEqual([["UCs (Planilha2)", "instalação"]]);
    expect(ler(usinas(), c, { UCs: { instalacao: "conta contrato" } }, genericas).ucs.map((u) => u.instalacao)).toEqual(["771001", "771002", "772001"]);
  });

  it("usinas sem o nome: pede a coluna em vez dos dados das usinas", () => {
    const u = com(usinas(), { Usina: "Projeto" });
    const e = recusa(() => ler(u, ucs(), {}, genericas));
    expect(e.faltas.map((f) => [f.aba, f.coluna])).toEqual([["Usinas (Planilha1)", "nome"]]);
    expect(ler(u, ucs(), { Usinas: { nome: "projeto" } }, genericas).usinas.map((x) => x.nome)).toEqual(["UFV CEDRO", "UFV OPALA"]);
  });

  it("resumo por usina ao lado das UCs não confunde: segue só informado", () => {
    const resumo: Aba = [["Usina", "Rateio", "Saldo", "Consumo compensável"], ["UFV CEDRO", 100, 900, 21000]];
    const r = lerPlanilha([{ nome: "a.xlsx", abas: [{ nome: "Resumo", matriz: resumo }, { nome: "Planilha1", matriz: ucs() }, { nome: "Planilha2", matriz: usinas() }] }], COMP);
    expect(item(r, "P10")?.detalhe).toBe("Resumo");
    expect(item(r, "P09")).toBeUndefined();
  });

  it("a metade completa fica à espera: dá para corrigir só o outro arquivo e incluir", () => {
    const arquivo = (nome: string, matriz: Aba) => ({ nome, abas: [{ nome: "Planilha1", matriz }] });
    const e = recusa(() => lerPlanilha([arquivo("ucs.xlsx", com(ucs(), { Saldo: "Banco" })), arquivo("usinas.xlsx", usinas())], COMP));
    expect(e).toMatchObject({ falta: "UCs", completos: [1] });
    const duas = recusa(() => lerPlanilha([arquivo("ucs.xlsx", com(ucs(), { Saldo: "Banco" })), arquivo("usinas.xlsx", com(usinas(), { Contratada: "Contrato" }))], COMP));
    expect(duas.falta).toBeUndefined();
    expect(duas.faltas.map((f) => f.campo)).toEqual(["contratadaKwhMes", "saldoKwh"]);
  });

  it("só as UCs, completas, continua pedindo os dados das usinas", () => {
    expect(() => lerPlanilha([{ nome: "a.xlsx", abas: [{ nome: "Planilha1", matriz: ucs() }] }], COMP)).toThrow(ErroSemUsinas);
  });
});
