import { describe, expect, it } from "vitest";
import { canonDistribuidora, mesmaDistribuidora, ufDaUsina } from "@/modules/rateio/distribuidora";

const usina = (distribuidora: string, aps: string[]) => ({ distribuidora, ucs: aps.map((apelido) => ({ apelido })) }) as never;
const cand = (concessionaria: string, apelido: string) => ({ concessionaria, apelido });

describe("distribuidora canônica", () => {
  it("reconhece nomes diferentes da mesma distribuidora", () => {
    expect(canonDistribuidora("ENEL-SP").id).toBe("ENEL SP");
    expect(canonDistribuidora("Eletropaulo").id).toBe("ENEL SP");
    expect(canonDistribuidora("RGE-SUL").id).toBe("RGE");
    expect(canonDistribuidora("NEOENERGIA", "PE").id).toBe("CELPE");
    expect(canonDistribuidora("EQUATORIAL").id).toBeNull();
  });

  it("usina da fatura Neoenergia aceita UCs da Celpe/Coelba pelo estado", () => {
    const serra azul = usina("NEOENERGIA", ["PEAAA_0029", "PEBBB_0660", "PECCC_0001"]);
    expect(ufDaUsina(serra azul)).toBe("PE");
    expect(mesmaDistribuidora(cand("CELPE", "PEBBB_0999"), serra azul)).toBe(true);
    expect(mesmaDistribuidora(cand("COELBA", "BAAAA_0001"), serra azul)).toBe(false);
  });

  it("não mistura estados do mesmo grupo", () => {
    const alagoas = usina("EQUATORIAL", ["ALBBB_0001", "ALAAA_0002"]);
    expect(mesmaDistribuidora(cand("EQUATORIAL-AL", "ALBBB_0100"), alagoas)).toBe(true);
    expect(mesmaDistribuidora(cand("EQUATORIAL-GO", "GOAAA_0578"), alagoas)).toBe(false);
    expect(mesmaDistribuidora(cand("ENEL-SP", "SPBBB_0001"), usina("ENEL SP", []))).toBe(true);
    expect(mesmaDistribuidora(cand("CEMIG", "MGBBB_1"), usina("CELESC", []))).toBe(false);
  });
});
