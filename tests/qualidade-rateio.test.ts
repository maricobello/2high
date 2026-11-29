import { describe, expect, it } from "vitest";
import { rateioAutomatico } from "@/modules/rateio/automatico";
import type { UcAtual, Usina } from "@/modules/rateio/types";
import { Memorial, slug } from "@/components/admin/rateio/memorial";
import { readFileSync } from "node:fs";

const uc = (i: number, o: Partial<UcAtual>): UcAtual => ({ key: `k${i}`, usina: "U", idUnidade: String(i), instalacao: String(1000 + i), apelido: `UC${i}`, subgrupo: "B3", pctAtual: 0, saldoKwh: 0, compensavelKwh: 0, compensadoKwh: 0, tarifaKwh: 0.8, ...o });
const usina = (ucs: UcAtual[], injetada = 1000 * 4, meses = 4): Usina => ({
  id: "u1",
  nome: "UFV TESTE",
  distribuidora: "CELPE",
  fornecedor: "",
  ucsCalendario: null,
  periodoInicio: "2026-06-01",
  periodoFim: "2026-09-30",
  meses,
  energiaContratadaPeriodo: 1000 * meses,
  energiaGeradaPeriodo: injetada,
  energiaInjetadaPeriodo: injetada,
  injecaoMensalProjetada: null,
  perfilSazonal: [],
  consumoMensal: [],
  ucs,
});

describe("verificações de qualidade e sensibilidade do ganho", () => {
  it("aponta saldo zerado, compensado acima da injeção e do compensável, e dá a faixa do ganho", async () => {
    // 12 UCs sem saldo; a UC0 recebe 40% (400 kWh) mas o compensável dela é 100, e ela compensa 450 de fato
    const ucs = Array.from({ length: 12 }, (_, i) =>
      uc(i, i === 0 ? { pctAtual: 40, compensavelKwh: 100, compensadoKwh: 450 } : { pctAtual: 60 / 11, compensavelKwh: 200, compensadoKwh: 300 }),
    );
    const { resumo } = await rateioAutomatico(usina(ucs));
    const titulos = resumo.qualidade.map((q) => q.titulo);
    expect(titulos.some((t) => /Saldo zero em todas as 12 UCs/.test(t))).toBe(true);
    expect(titulos.some((t) => /Compensado médio das UCs é 3,8 vezes a injeção/.test(t))).toBe(true);
    expect(titulos.some((t) => /12 UC\(s\) compensam mais do que o consumo compensável/.test(t))).toBe(true);
    expect(titulos.some((t) => /Injeção média com 4 mês/.test(t))).toBe(true);
    // base: a UC0 deixa 300 kWh/mês parados → ganho de 3.600 kWh em 12 meses
    expect(resumo.ganhoKwhAno).toBe(3600);
    // conservador: com consumo = compensado (450), a UC0 usa os 400 → quase nada a ganhar
    expect(resumo.sensibilidade).not.toBeNull();
    expect(resumo.sensibilidade!.ganhoConservadorKwh).toBeLessThan(resumo.ganhoKwhAno);
    expect(resumo.sensibilidade!.ganhoConservadorKwh).toBeGreaterThanOrEqual(0);
  }, 60000);

  it("dados coerentes: sem alertas de atenção e sem faixa", async () => {
    const ucs = Array.from({ length: 12 }, (_, i) => uc(i, { pctAtual: 100 / 12, saldoKwh: 50, compensavelKwh: 100, compensadoKwh: 90 }));
    const { resumo } = await rateioAutomatico(usina(ucs, 1000 * 12, 12));
    expect(resumo.qualidade.filter((q) => q.nivel === "atencao")).toEqual([]);
    expect(resumo.sensibilidade).toBeNull();
  }, 60000);
});

describe("memorial de cálculo", () => {
  it("todo link do índice aponta para um título do memorial", () => {
    const md = readFileSync("docs/memorial-de-calculo.md", "utf8");
    const titulos = new Set([...md.matchAll(/^## (.+)$/gm)].map((m) => slug(m[1])));
    const links = [...md.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(10);
    expect(links.filter((l) => !titulos.has(l))).toEqual([]);
    expect(Memorial({ markdown: md })).toBeTruthy();
  });
});
