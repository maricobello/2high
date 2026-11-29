import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/secrets", () => ({ getSecret: async () => null }));
const chamadas = { n: 0 };
// IA que nunca responde: o parecer tem de sair no prazo, com o texto padrão
vi.mock("@/modules/llm/tasks/rateio", () => ({
  redigirParecerRateio: () => {
    chamadas.n++;
    return new Promise(() => {});
  },
}));

import { parecerNoPrazo } from "@/modules/orange/sob-demanda";
import type { ResumoParecer } from "@/modules/rateio/parecer";

const resumo: ResumoParecer = {
  usina: "UFV TESTE",
  distribuidora: "COELBA",
  fornecedor: "",
  cobertura_alvo_pct: 90,
  horizonte_saldo_meses: 12,
  meses_projecao: 12,
  injecao_mensal_kwh: 1000,
  compensavel_mensal_kwh: 1200,
  saldo_hoje_kwh: 0,
  saldo_fim_rateio_atual_kwh: 300,
  saldo_fim_rateio_proposto_kwh: 0,
  consumo_sem_credito_atual_kwh: 2000,
  consumo_sem_credito_proposto_kwh: 1700,
  ucs_atuais: 3,
  ucs_propostas: 3,
  ucs_incluidas: 0,
  ucs_retiradas: 0,
  compensavel_agregado_kwh: 0,
  maiores_mudancas: [],
  alertas: [],
};

describe("parecer dentro do prazo da função", () => {
  it("sem tempo sobrando, nem chama a IA", async () => {
    const p = await parecerNoPrazo(resumo, 500);
    expect(p.fonte).toBe("template");
    expect(p.texto).toMatch(/UFV TESTE/);
    expect(chamadas.n).toBe(0);
  });

  it("IA que não responde: devolve o texto padrão quando o prazo acaba", async () => {
    const t = Date.now();
    const p = await parecerNoPrazo(resumo, 1600);
    expect(p.fonte).toBe("template");
    expect(Date.now() - t).toBeLessThan(3000);
    expect(chamadas.n).toBe(1);
  });
});
