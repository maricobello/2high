import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/modules/db/postgres", () => ({ getSql: () => null }));
vi.mock("@/lib/env", () => ({ env: {} }));

/** Abre o aplicativo offline num navegador mínimo: armazenamento em memória e rede trocada por um espião. */
async function abrir(inicial: Record<string, string> = {}) {
  vi.resetModules();
  const guardado = new Map(Object.entries(inicial));
  const rede = vi.fn(async (...pedido: unknown[]) => new Response(JSON.stringify(pedido.length)));
  const janela = { fetch: rede } as unknown as Window & typeof globalThis;
  vi.stubGlobal("window", janela);
  vi.stubGlobal("location", new URL("http://127.0.0.1:47391/"));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => guardado.get(k) ?? null,
    setItem: (k: string, v: string) => void guardado.set(k, v),
    removeItem: (k: string) => void guardado.delete(k),
  });
  vi.useFakeTimers({ toFake: ["setInterval"] });
  await import("../desktop/offline");
  const salvar = (fonte: string) =>
    janela.fetch("/api/admin/rateio-gd/ciclos", {
      method: "POST",
      body: JSON.stringify({ competencia: "2026-11", fonte, resultado: { params: { metodo: "personalizado" }, usinas: [{ id: "u1", nome: "Usina" }], linhas: [{ instalacao: "7770001" }], kpis: {} } }),
    });
  return { guardado, rede, salvar };
}
const ciclo = (id: number, fonte: string) => ({ id, fonte, competencia: "2026-11", resultado: { linhas: [{ instalacao: "7770001" }] }, params: {} });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("aplicativo offline: planilha importada não fica no computador (LGPD)", () => {
  it("recusa salvar rateio de planilha importada e não grava nada", async () => {
    const { guardado, salvar } = await abrir();
    const r = await salvar("Importado: carteira.xlsx");
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ ok: false, erro: expect.stringMatching(/não é gravada/) });
    expect([...guardado.keys()]).toEqual([]);
  });

  it("a carteira simulada segue sendo salva", async () => {
    const { guardado, salvar } = await abrir();
    expect(await (await salvar("base · ALFA · foto 11/2026")).json()).toEqual({ ok: true, id: 1 });
    expect(guardado.get("rgd-offline-ciclos")).toContain("base · ALFA");
  });

  it("ao abrir, apaga o que versões antigas guardaram de planilha importada e mantém os rateios simulados", async () => {
    const { guardado } = await abrir({
      "rgd-offline-importada": JSON.stringify({ nome: "carteira.xlsx", entrada: { ucs: [{ instalacao: "7770001" }] } }),
      "rgd-offline-ciclos": JSON.stringify([ciclo(3, "Importado: carteira.xlsx"), ciclo(2, "base · ALFA · foto 11/2026"), ciclo(1, "Importado: outra.xlsx")]),
    });
    expect(guardado.has("rgd-offline-importada")).toBe(false);
    expect(JSON.parse(guardado.get("rgd-offline-ciclos")!).map((c: { id: number }) => c.id)).toEqual([2]);
  });

  it("se só havia rateio de planilha importada, não sobra nada", async () => {
    const { guardado } = await abrir({ "rgd-offline-ciclos": JSON.stringify([ciclo(1, "Importado: carteira.xlsx")]) });
    expect([...guardado.values()].join()).not.toContain("7770001");
  });
});
