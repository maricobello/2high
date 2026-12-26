import { describe, expect, it } from "vitest";
import { cicloDaEmpresa, contarEmpresas, daEmpresa, empresaDoNome, empresaPedida } from "@/modules/rateio-gd/empresa";

describe("empresa da usina (cadastro da base)", () => {
  it("lê a primeira palavra do nome, com espaço, _ ou -", () => {
    expect(empresaDoNome("ALFA NORTE CPFL PAULISTA UFV ILHA SERENA XI")).toBe("ALFA");
    expect(empresaDoNome("  alfa brilho emt ufv brilho")).toBe("ALFA");
    expect(empresaDoNome("CGX01_UFV_SOLARIS")).toBe("CGX01");
    expect(empresaDoNome("GAMA-ÁGUAS X")).toBe("GAMA");
    expect(empresaDoNome("")).toBe("");
    expect(empresaDoNome(null)).toBe("");
  });

  it("não confunde ALFA com empresa que começa com as mesmas letras", () => {
    expect(daEmpresa("ALFAVILLE UFV X", "ALFA")).toBe(false);
    expect(daEmpresa("ALFA X", "ALFA")).toBe(true);
    expect(daEmpresa("GAMA X", "*")).toBe(true);
  });

  it("normaliza o pedido: vazio = ALFA, * ou todas = todas, valor estranho = ALFA", () => {
    expect(empresaPedida(undefined)).toBe("ALFA");
    expect(empresaPedida(" gama ")).toBe("GAMA");
    expect(empresaPedida("todas")).toBe("*");
    expect(empresaPedida("*")).toBe("*");
    expect(empresaPedida("'; drop table x")).toBe("ALFA");
  });

  it("conta as empresas com mais usinas primeiro", () => {
    expect(contarEmpresas(["ALFA A", "BETA B", "ALFA C", "BRK D", null])).toEqual([
      { nome: "ALFA", usinas: 2 },
      { nome: "BETA", usinas: 1 },
      { nome: "BRK", usinas: 1 },
    ]);
  });

  it("ciclo salvo: fonte nova traz a empresa; fonte antiga conta como ALFA", () => {
    expect(cicloDaEmpresa("Rotina diária (automático) · ALFA · foto 11/2026", "ALFA")).toBe(true);
    expect(cicloDaEmpresa("Rotina diária (automático) · GAMA · foto 11/2026", "ALFA")).toBe(false);
    expect(cicloDaEmpresa("Rotina diária (automático) · foto 11/2026", "ALFA")).toBe(true);
    expect(cicloDaEmpresa("Rotina diária (automático) · foto 11/2026", "GAMA")).toBe(false);
    expect(cicloDaEmpresa("qualquer", "*")).toBe(true);
  });
});
