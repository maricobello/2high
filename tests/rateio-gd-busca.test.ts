import { describe, expect, it } from "vitest";
import { buscar, indiceBusca, normalizar } from "../public/rateio-gd/busca.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const r: any = {
  usinas: [
    { id: "323", nome: "UFV SERRA AZUL I", distribuidora: "NEOENERGIA PE", cargaNova: 0.94 },
    { id: "77", nome: "UFV Pedra Lisa", distribuidora: "CEMIG", cargaNova: 0.88 },
  ],
  linhas: [
    { usinaId: "323", instalacao: "9.291.523.717-99", apelido: "PEDD_0068", acao: "Manter" },
    { usinaId: "77", instalacao: "3001234567", apelido: "LOJA CENTRO", acao: "Incluir" },
  ],
};
const idx: any = indiceBusca(r, { competencias: ["2026-11", "2026-10"], telas: [["analise", "Análise do Rateio"]] });
const tipos = (q: string) => buscar(idx, q).map((g: any) => g.grupo);

describe("busca do módulo", () => {
  it("ignora acento e caixa", () => {
    expect(normalizar("Pedra Lisa")).toBe("pedra lisa");
    expect(buscar(idx, "pedra lisa")[0].itens[0].titulo).toBe("UFV Pedra Lisa");
    expect(buscar(idx, "serra azul")[0].itens[0].id).toBe("323");
  });
  it("acha UC pela instalação sem pontos nem traço, e pelo apelido", () => {
    const g = buscar(idx, "929152");
    expect(g.map((x: any) => x.grupo)).toEqual(["UCs"]);
    expect(g[0].itens[0].usinaId).toBe("323");
    expect(buscar(idx, "loja")[0].itens[0].id).toBe("3001234567");
  });
  it("acha concessão, competência e tela", () => {
    expect(tipos("cemig")).toEqual(["Usinas", "Concessões"]);
    expect(buscar(idx, "out/2026").find((g: any) => g.grupo === "Competências")!.itens[0].id).toBe("2026-10");
    expect(buscar(idx, "11/2026").find((g: any) => g.grupo === "Competências")!.itens[0].id).toBe("2026-11");
    expect(tipos("analise")).toEqual(["Telas"]);
  });
  it("todas as palavras precisam casar; busca vazia não lista nada", () => {
    expect(tipos("alto cemig")).toEqual([]);
    expect(buscar(idx, "  ")).toEqual([]);
  });
});
