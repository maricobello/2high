import { describe, expect, it } from "vitest";
import { acharDuplicados, chaveDuplicidade, compararDuplicados } from "@/modules/rateio-gd/duplicados";

const nome = (id: string) => `U${id}`;

describe("cadastros duplicados na base", () => {
  it("aponta UC com rateio > 0 em duas usinas, com o % de cada uma", () => {
    const d = acharDuplicados(
      [
        { instalacao: "0012345", usinaId: "1", pctAtual: 3 },
        { instalacao: "12.345", usinaId: "2", pctAtual: 1.5 },
        { instalacao: "777", usinaId: "1", pctAtual: 2 },
        { instalacao: "777", usinaId: "2", pctAtual: 0 }, // 0% na outra: não é duplicidade
        { instalacao: "888", usinaId: null, pctAtual: 0 }, // UC nova da base de faturas
      ],
      nome,
    );
    expect(d).toHaveLength(1);
    expect(d[0].chave).toBe("12345");
    expect(d[0].usinas).toEqual([
      { id: "1", nome: "U1", pct: 3 },
      { id: "2", nome: "U2", pct: 1.5 },
    ]);
  });

  it("chave ignora pontuação e zeros à esquerda", () => {
    expect(chaveDuplicidade("0.012.345-6")).toBe("123456");
    expect(chaveDuplicidade("0")).toBe("0");
  });

  it("marca como corrigida só a que sumiu da foto com todas as usinas lidas", () => {
    const aberta = (chave: string, ids: string[]) => ({ chave, instalacao: chave, usinas: ids.map((id) => ({ id, nome: nome(id), pct: 1 })) });
    const abertas = [aberta("1", ["1", "2"]), aberta("2", ["1", "3"]), aberta("3", ["1", "2"])];
    const atuais = [aberta("3", ["1", "2"])];
    // usina 3 não foi lida nesta foto: a duplicidade "2" não conta como corrigida
    const r = compararDuplicados(abertas, atuais, new Set(["1", "2"]));
    expect(r.corrigidas).toEqual(["1"]);
    expect(r.abertas.map((d) => d.chave)).toEqual(["3"]);
  });
});
