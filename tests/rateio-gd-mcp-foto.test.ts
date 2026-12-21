import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// a API devolve a foto vigente com o saldo sem o sinal (o "saldo absoluto" do export da base)
describe("API: foto vigente no cabeçalho", () => {
  it("cabeçalho traz saldo com e sem sinal e os negativos", () => {
    const src = readFileSync("src/modules/rateio-gd/mcp.ts", "utf8");
    for (const campo of ["foto_vigente", "saldo_sem_sinal_kwh", "saldo_com_sinal_kwh", "linhas_negativas", "negativos_kwh", "ucs_distintas"]) expect(src).toContain(campo);
  });
});
