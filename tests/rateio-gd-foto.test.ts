import { describe, expect, it } from "vitest";
import { fotoVigente } from "@/modules/rateio-gd/foto";
import type { LinhaUc } from "@/modules/rateio-gd/entrada";

const uc = (id_usina: number, instalacao: string, percentual: number, saldo_kwh: number, comp: number): LinhaUc => ({
  id_usina, instalacao, instalacao_formatada: null, apelido: null, subgrupo: null, percentual, saldo_kwh, consumo_compensavel_medio_kwh: comp, rs_kwh: null,
});

describe("foto vigente (números como a base mostra)", () => {
  it("conta todas as linhas, inclusive 0%, e soma saldo e compensável sem correção", () => {
    const f = fotoVigente(
      [{ id_usina: 1, nome: "Usina A", distribuidora: "CEMIG" }, { id_usina: 2, nome: "Usina B", distribuidora: "CEMIG" }],
      [uc(1, "0001234", 60, 100, 10), uc(1, "555", 40, -5, 20), uc(1, "777", 0, 50, 30), uc(2, "1.234", 100, 0, 40)],
    );
    expect(f.linhas).toBe(4);
    expect(f.comRateio).toBe(3);
    expect(f.saldoKwh).toBe(145);
    // export da base ("saldo absoluto"): soma sem o sinal; negativos à parte
    expect(f.saldoAbsKwh).toBe(155);
    expect(f.negativos).toEqual({ linhas: 1, kwh: -5 });
    expect(f.compensavelKwhMes).toBe(100);
    expect(f.ucsDistintas).toBe(3);
    expect(f.emMaisDeUmaUsina).toBe(1);
    expect(f.porUsina.map((u) => [u.nome, u.linhas, u.somaPct])).toEqual([["Usina A", 3, 100], ["Usina B", 1, 100]]);
  });

  it("percentual em fração vira p.p.", () => {
    const f = fotoVigente([{ id_usina: 1, nome: "A", distribuidora: "X" }], [uc(1, "1", 0.6, 0, 0), uc(1, "2", 0.4, 0, 0)]);
    expect(f.porUsina[0].somaPct).toBe(100);
  });
});
