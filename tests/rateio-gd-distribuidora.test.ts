import { describe, expect, it } from "vitest";
import { distribuidoraDoNome } from "@/modules/rateio-gd/distribuidora";

describe("distribuidora pelo nome da usina", () => {
  it.each([
    ["ALFA ATLAS CPFL PAULISTA UFV SANTA AURORA I", "CPFL PAULISTA"],
    ["ALFA EDP VERDE EDP SP UFV CAMPO VERDE I", "EDP SP"],
    ["ALFA ENEL NOVA COELBA UFV VARGEM CLARA", "COELBA"],
    ["ALFA SOLAR UM LIGHT UFV VALE DO CEDRO II", "LIGHT"],
    ["ALFA SOLAR DOIS LIGHT UFV VALE DO CEDRO I", "LIGHT"],
    ["ALFA HIDRO SUL CEMIG CGH PEDRA CLARA", "CEMIG"],
    ["ALFA CPFL SOLAR CPFL SANTA CRUZ CGH SANTA LUZIA", "CPFL SANTA CRUZ"],
    ["ALFA NORTE ENEL CE MORRO VERDE III", "ENEL CE"],
    ["ALFA SOLARIS ENEL RIO UFV AREIA BRANCA", "ENEL RJ"],
    ["ALFA IMPULSO ENEL RJ UFV PORTO NOVO I, II e III", "ENEL RJ"],
    ["ALFA NORTE CEB UFV PONTA DO MAR IIC", "NEOENERGIA BRASILIA"],
    ["ALFA SOLARIS CEB UFV VILA NOVA II e V", "NEOENERGIA BRASILIA"],
    ["ALFA NORTE RGE SUL UFV PONTA CLARA I,II,III", "RGE"],
    ["ALFA REDE SOL RGE SUL UFV CAMPINA IIA", "RGE"],
    ["ALFA SOLARIS CPFL PIRATININGA  UFV PRISMA I e IV", "CPFL PIRATININGA"],
    ["ALFA SIMPLES EQUATORIAL AL UFV COSTA AZUL", "EQUATORIAL AL"],
    ["ALFA HELIOS AME UFV PALMEIRA 6", "AME"],
    ["ALFA KAPA COCEL UFV KAPA I II e III", "COCEL"],
    ["ALFA SOLMAIS ESS UFV VILA ALEGRE", "ESS"],
    ["ALFA SAO JORGE EMS CGH SAO JORGE", "EMS"],
    ["ALFA HELIOS ERO UFV SERRA DO CEDRO II", "ERO"],
    ["ALFA BRILHO EMT UFV BRILHO", "EMT"],
    ["ALFA GTX ESE PCT PARQUE DAS AGUAS II e IV", "ESE"],
    ["ALFA NORTE ETO UFV RIO DA PEDRA", "ETO"],
    ["ALFA IMPULSO CEEE UTE VILA SERENA", "CEEE"],
  ])("%s → %s", (nome, d) => expect(distribuidoraDoNome(nome)).toBe(d));

  it("sem padrão conhecido devolve vazio (usina fica sozinha na concessão)", () => {
    expect(distribuidoraDoNome("GAMA HOLDING AGUAS DO NORTE")).toBe("");
    expect(distribuidoraDoNome("ALFA FULANO UFV QUALQUER")).toBe("");
  });
});
