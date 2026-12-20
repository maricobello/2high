import { describe, expect, it } from "vitest";
import { distribuidoraDoNome } from "@/modules/rateio-gd/distribuidora";

describe("distribuidora pelo nome da usina", () => {
  it.each([
    ["ALFA AXIS CPFL PAULISTA UFV SANTA AURORA I", "CPFL PAULISTA"],
    ["ALFA EDP SMART EDP SP UFV CAMPO VERDE I", "EDP SP"],
    ["ALFA ENEL X COELBA UFV VARGEM CLARA", "COELBA"],
    ["ALFA E1 SOLAR LIGHT UFV VALE DO CEDRO II", "LIGHT"],
    ["ALFA GD SOLAR LIGHT UFV VALE DO CEDRO I", "LIGHT"],
    ["ALFA HY BRAZIL CEMIG CGH PEDRA LISA", "CEMIG"],
    ["ALFA CPFL CENTRAIS CPFL SANTA CRUZ CGH SANTA ESTELA", "CPFL SANTA CRUZ"],
    ["ALFA NORTE ENEL CE MORRO VERDE III", "ENEL CE"],
    ["ALFA THOPEN ENEL RIO UFV OPALINA", "ENEL RJ"],
    ["ALFA IMPACTO ENEL RJ UFV PORTO REAL I, II e III", "ENEL RJ"],
    ["ALFA NORTE CEB UFV PONTA DO SOL IIC", "NEOENERGIA BRASILIA"],
    ["ALFA THOPEN CEB UFV VILA NOVA II e V", "NEOENERGIA BRASILIA"],
    ["ALFA NORTE RGE SUL UFV PONTA CLARA I,II,III", "RGE"],
    ["ALFA SOLARGRID RGE SUL UFV ITAPEVA IIA", "RGE"],
    ["ALFA THOPEN CPFL PIRATININGA  UFV ONIX I e IV", "CPFL PIRATININGA"],
    ["ALFA SIMPLICE EQUATORIAL AL UFV ALAGOAS", "EQUATORIAL AL"],
    ["ALFA HELEXIA AME UFV CAJUEIRO 6", "AME"],
    ["ALFA KOVAP COCEL UFV KOVAP I II e III", "COCEL"],
    ["ALFA GDSUN ESS UFV VILA PRESIDENTE", "ESS"],
    ["ALFA SAO BENTO EMS CGH SAO BENTO", "EMS"],
    ["ALFA HELEXIA ERO UFV SERRA DO CEDRO II", "ERO"],
    ["ALFA LUMEN EMT UFV LUMEN", "EMT"],
    ["ALFA GTW ESE PCT PARQUE DOS LAGOS II e IV", "ESE"],
    ["ALFA NORTE ETO UFV RIO DA PEDRA", "ETO"],
    ["ALFA IMPACTO CEEE UTE VILA SERENA", "CEEE"],
  ])("%s → %s", (nome, d) => expect(distribuidoraDoNome(nome)).toBe(d));

  it("sem padrão conhecido devolve vazio (usina fica sozinha na concessão)", () => {
    expect(distribuidoraDoNome("GAMA ATHON LIGHT AGUAS DO RIO")).toBe("");
    expect(distribuidoraDoNome("ALFA FULANO UFV QUALQUER")).toBe("");
  });
});
