import { beforeEach, describe, expect, it, vi } from "vitest";

const { salvarCiclo } = vi.hoisted(() => ({ salvarCiclo: vi.fn(async () => 7) }));
vi.mock("server-only", () => ({}));
vi.mock("@/modules/auth/admin", () => ({ requireAdmin: async () => ({ email: "admin@exemplo.com.br" }) }));
vi.mock("@/modules/rateio-gd/banco", () => ({ salvarCiclo, lerCiclo: vi.fn(), listarCiclos: vi.fn(), SemBanco: class extends Error {} }));
import { ehImportada } from "@/modules/rateio-gd/gravacao";
import { POST } from "@/app/api/admin/rateio-gd/ciclos/route";

const salvar = (fonte: string) =>
  POST(
    new Request("http://localhost/api/admin/rateio-gd/ciclos", {
      method: "POST",
      body: JSON.stringify({ competencia: "2026-11", fonte, resultado: { params: { metodo: "personalizado" }, kpis: {}, usinas: [{}], linhas: [{ instalacao: "1" }] } }),
    }),
  );

describe("planilha importada nunca é gravada (LGPD)", () => {
  beforeEach(() => salvarCiclo.mockClear());

  it("reconhece a origem importada", () => {
    expect(ehImportada("Importado: carteira.xlsx")).toBe(true);
    for (const f of ["base · ALFA · foto 11/2026", "Rateio automático · ALFA · foto 11/2026", "Dados fictícios"]) expect(ehImportada(f)).toBe(false);
  });

  it("o servidor recusa e nada chega ao banco", async () => {
    const r = await salvar("Importado: carteira.xlsx");
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ ok: false, erro: expect.stringMatching(/não é gravada/) });
    expect(salvarCiclo).not.toHaveBeenCalled();
  });

  it("a carteira simulada segue sendo salva", async () => {
    const r = await salvar("base · ALFA · foto 11/2026");
    expect(await r.json()).toEqual({ ok: true, id: 7 });
    expect(salvarCiclo).toHaveBeenCalledTimes(1);
  });
});
