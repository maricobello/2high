import { describe, expect, it } from "vitest";
import { DIAS_MES, perfilClimatologico } from "@/modules/rateio-gd/clima";
import { inferirTipoPeloPerfil, preverInjecaoPorTipo, type CadastroUsina } from "@/modules/rateio-gd/previsao-tipo";
import { regiaoDaUf, tipoDaUsina, ufDaUsina } from "@/modules/rateio-gd/tipo-usina";
import type { PrevisaoUsina } from "@/modules/rateio-gd/previsao";

type Linha = { id_usina: number; competencia: string; injetada_kwh: number | null; estimada_kwh: number | null };

const meses24 = Array.from({ length: 24 }, (_, i) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
const unica = (m: Map<number, PrevisaoUsina>, id: number) => {
  const p = m.get(id);
  if (!p) throw new Error(`usina ${id} ausente`);
  return p;
};

/** Série sintética: nível × forma (jan..dez) por mês; estimada opcional. */
function serie(id: number, forma: number[], nivel: number, meses = meses24, estimada: number | null = null, mult: (t: number) => number = () => 1): Linha[] {
  return meses.map((m, t) => ({
    id_usina: id,
    competencia: `${m}-01`,
    injetada_kwh: Math.round(nivel * forma[Number(m.slice(5)) - 1] * mult(t)),
    estimada_kwh: estimada,
  }));
}

describe("tipo da usina pelo nome", () => {
  it.each([
    ["ALFA NORTE CPFL PAULISTA UFV ALFA I", "solar"],
    ["ALF005_CGH - Pedra Clara", "hidro"],
    ["PCH Santa Rita", "hidro"],
    ["ALFA VENTOS COSERN EOL SERRA", "eolica"],
    ["ALFA BIOGAS COPEL UTE ATERRO", "termica"],
    ["Usina Solar Fazenda Boa Vista", "solar"],
    ["ALFA GTW ESE PCT PARQUE DOS LAGOS II e IV", "desconhecido"],
    ["", "desconhecido"],
  ])("%s → %s", (nome, tipo) => {
    expect(tipoDaUsina(nome).tipo).toBe(tipo);
  });

  it("campo de fonte tem prioridade sobre o nome", () => {
    expect(tipoDaUsina("ALFA X CEMIG UFV Y", "Hídrica")).toEqual({ tipo: "hidro", origem: "fonte" });
  });
});

describe("UF e região pela distribuidora", () => {
  it.each([
    ["CEMIG", "MG"], ["CPFL PAULISTA", "SP"], ["NEOENERGIA PE", "PE"], ["COELBA", "BA"], ["ENEL RJ", "RJ"], ["ENEL RIO", "RJ"],
    ["CELPE", "PE"], ["COSERN", "RN"], ["EQUATORIAL PA", "PA"], ["LIGHT", "RJ"], ["ELEKTRO", "SP"], ["ENERGISA MS", "MS"],
    ["ENERGISA MT", "MT"], ["CEMIG D", "MG"], ["RGE SUL", "RS"], ["CELESC DISTRIBUICAO", "SC"],
  ])("%s → %s", (dist, uf) => {
    expect(ufDaUsina(dist)).toBe(uf);
  });

  it("sem distribuidora no cadastro, usa a do nome; desconhecida → null", () => {
    expect(ufDaUsina(null, "ALFA NORTE CPFL PAULISTA UFV ALFA I")).toBe("SP");
    expect(ufDaUsina("DISTRIBUIDORA X")).toBeNull();
    expect(regiaoDaUf("MG")).toBe("SE");
    expect(regiaoDaUf("RS")).toBe("S");
    expect(regiaoDaUf(null)).toBeNull();
  });
});

describe("climatologia de referência", () => {
  const solar = (r: Parameters<typeof perfilClimatologico>[1]) => perfilClimatologico("solar", r).perfil;
  const amplitude = (v: number[]) => Math.max(...v) - Math.min(...v);

  it("perfis com 12 meses e média 1, fonte marcada como climatologia de referência", () => {
    for (const t of ["solar", "hidro", "eolica", "termica", "desconhecido"] as const) {
      for (const r of ["N", "NE", "CO", "SE", "S", null] as const) {
        const c = perfilClimatologico(t, r);
        expect(c.perfil).toHaveLength(12);
        expect(c.perfil.reduce((a, b) => a + b, 0) / 12).toBeCloseTo(1, 10);
        expect(c.fonte).toMatch(/^climatologia de referência/);
      }
    }
  });

  it("solar: verão > inverno no Sudeste e no Sul; Sul com mais amplitude que o Nordeste; Norte com pico no 2º semestre", () => {
    const se = solar("SE");
    expect(se[0]).toBeGreaterThan(se[5]);
    expect(solar("S")[11]).toBeGreaterThan(solar("S")[5] * 1.4);
    expect(amplitude(solar("S"))).toBeGreaterThan(amplitude(solar("NE")));
    const n = solar("N");
    expect(n[7]).toBeGreaterThan(n[2]);
    // fevereiro tem menos dias: menor que janeiro mesmo com irradiação parecida
    expect(se[1]).toBeLessThan(se[0]);
  });

  it("hidro: SE/CO úmido jan–mar e seco ago–set; NE oriental úmido mai–jul; Sul sem estação seca marcada", () => {
    const se = perfilClimatologico("hidro", "SE").perfil;
    expect(se[1]).toBeGreaterThan(1.2);
    expect(se[8]).toBeLessThan(0.7);
    const pe = perfilClimatologico("hidro", "NE", "PE").perfil;
    expect(pe[5]).toBeGreaterThan(pe[0] * 1.8);
    const sul = perfilClimatologico("hidro", "S").perfil;
    expect(Math.min(...sul)).toBeGreaterThan(0.6);
  });

  it("eólica NE: safra dos ventos ago–out; térmica só dias do mês", () => {
    const eol = perfilClimatologico("eolica", "NE").perfil;
    expect(eol[8]).toBeGreaterThan(eol[3] * 1.8);
    const ter = perfilClimatologico("termica", "SE").perfil;
    expect(ter[0] / ter[1]).toBeCloseTo(DIAS_MES[0] / DIAS_MES[1], 6);
  });
});

describe("preverInjecaoPorTipo", () => {
  const cadSolarSul: CadastroUsina = { id_usina: 1, nome: "ALFA X RGE UFV SUL", distribuidora: "RGE" };

  it("saída compatível: 12 meses, campos novos e p10 ≤ prevista ≤ p90", () => {
    const forma = perfilClimatologico("solar", "S").perfil;
    const r = unica(preverInjecaoPorTipo(serie(1, forma, 50000), "2026-12", 12, [cadSolarSul]), 1);
    expect(r.meses).toHaveLength(12);
    expect(r.meses[0].competencia).toBe("2027-01");
    expect(r).toMatchObject({ tipo: "solar", uf: "RS", regiao: "S", mesesUsados: 24 });
    expect(r.fonteClimatologia).toMatch(/climatologia de referência/);
    expect(["perfil_proprio", "misto"]).toContain(r.metodo);
    for (const m of r.meses) {
      expect(m.p10Kwh).toBeLessThanOrEqual(m.previstaKwh);
      expect(m.previstaKwh).toBeLessThanOrEqual(m.p90Kwh);
      expect(m.p10Kwh).toBeGreaterThan(0);
    }
  });

  it("estimada plana não achata a previsão: segue a sazonalidade do tipo × local", () => {
    const forma = perfilClimatologico("solar", "S").perfil;
    const r = unica(preverInjecaoPorTipo(serie(1, forma, 50000, meses24, 50000), "2026-12", 12, [cadSolarSul]), 1);
    const dez = r.meses[11].previstaKwh;
    const jun = r.meses[5].previstaKwh;
    expect(dez / jun).toBeGreaterThan(1.5);
    expect(dez / jun).toBeCloseTo(forma[11] / forma[5], 1);
    // nível mantido (com degradação solar de ~0,5%/ano)
    const total = r.meses.reduce((a, m) => a + m.previstaKwh, 0);
    expect(total / 12).toBeGreaterThan(50000 * 0.98);
    expect(total / 12).toBeLessThan(50000 * 1.0);
  });

  it("perfil próprio: com 24 meses aprende a forma da usina mesmo diferente da climatologia", () => {
    // CGH no MG com cheia atrasada (pico em abr) e saturação forte
    const propria = [1.1, 1.2, 1.3, 1.4, 1.2, 1.0, 0.8, 0.7, 0.6, 0.7, 0.9, 1.1];
    const cad = [{ id_usina: 2, nome: "ALF010_CGH - Teste", distribuidora: "CEMIG" }];
    const r = unica(preverInjecaoPorTipo(serie(2, propria, 100000), "2026-12", 12, cad), 2);
    expect(r.tipo).toBe("hidro");
    expect(r.metodo).toBe("perfil_proprio");
    expect(r.pesoHistorico).toBeGreaterThan(0.5);
    const clima = perfilClimatologico("hidro", "SE").perfil;
    const erroProprio = r.meses.reduce((a, m, k) => a + Math.abs(m.previstaKwh - 100000 * propria[k]), 0);
    const erroClima = clima.reduce((a, c, k) => a + Math.abs(100000 * c - 100000 * propria[k]), 0);
    expect(erroProprio).toBeLessThan(erroClima * 0.5);
  });

  it("encolhimento: peso do histórico cresce com o número de meses válidos", () => {
    const forma = perfilClimatologico("solar", "SE").perfil.map((v, i) => v * (i === 6 ? 1.15 : 1));
    const cad = [{ id_usina: 3, nome: "ALFA X CEMIG UFV Y", distribuidora: "CEMIG" }];
    const curto = unica(preverInjecaoPorTipo(serie(3, forma, 30000, meses24.slice(14)), "2026-12", 12, cad), 3);
    const um = unica(preverInjecaoPorTipo(serie(3, forma, 30000, meses24.slice(12)), "2026-12", 12, cad), 3);
    const dois = unica(preverInjecaoPorTipo(serie(3, forma, 30000), "2026-12", 12, cad), 3);
    expect(curto.metodo).toBe("climatologia_tipo_uf");
    expect(curto.pesoHistorico).toBe(0);
    expect(um.pesoHistorico!).toBeGreaterThan(0);
    expect(dois.pesoHistorico!).toBeGreaterThan(um.pesoHistorico!);
  });

  it("histórico curto: forma climatológica do local com nível da usina e faixa mais larga", () => {
    const cad = [{ id_usina: 4, nome: "ALFA X COELBA UFV Y", distribuidora: "COELBA" }];
    const linhas: Linha[] = ["2026-10", "2026-11", "2026-12"].map((m) => ({ id_usina: 4, competencia: `${m}-01`, injetada_kwh: 20000, estimada_kwh: null }));
    const r = unica(preverInjecaoPorTipo(linhas, "2026-12", 12, cad), 4);
    expect(r.metodo).toBe("climatologia_tipo_uf");
    expect(r.alertas).toContain("histórico curto (3 meses)");
    const clima = perfilClimatologico("solar", "NE").perfil;
    expect(r.meses[0].previstaKwh / r.meses[5].previstaKwh).toBeCloseTo(clima[0] / clima[5], 1);
    const longa = unica(preverInjecaoPorTipo(serie(4, clima, 20000), "2026-12", 12, cad), 4);
    const largura = (p: PrevisaoUsina) => (p.meses[0].p90Kwh - p.meses[0].p10Kwh) / p.meses[0].previstaKwh;
    expect(largura(r)).toBeGreaterThan(largura(longa));
  });

  it("hidro: ano seco nos últimos meses reduz os próximos meses (decaindo) e gera alerta", () => {
    const forma = perfilClimatologico("hidro", "SE").perfil;
    const cad = [{ id_usina: 5, nome: "ALF011_CGH - Seco", distribuidora: "CEMIG" }];
    const normal = unica(preverInjecaoPorTipo(serie(5, forma, 100000), "2026-12", 12, cad), 5);
    const seco = unica(preverInjecaoPorTipo(serie(5, forma, 100000, meses24, null, (t) => (t >= 21 ? 0.6 : 1)), "2026-12", 12, cad), 5);
    expect(seco.meses[0].previstaKwh).toBeLessThan(normal.meses[0].previstaKwh * 0.85);
    const razao = (k: number) => seco.meses[k].previstaKwh / normal.meses[k].previstaKwh;
    expect(razao(11)).toBeGreaterThan(razao(0)); // a anomalia decai com o horizonte
    expect(seco.alertas.some((a) => a.startsWith("período seco"))).toBe(true);
  });

  it("estimada sazonal (contrato simulado) entra na forma a priori; sem histórico, contrato com forma", () => {
    const cad = [{ id_usina: 6, nome: "ALFA X CEMIG UFV NOVA", distribuidora: "CEMIG" }];
    const linhas: Linha[] = [{ id_usina: 6, competencia: "2026-12-01", injetada_kwh: 0, estimada_kwh: 10000 }];
    const r = unica(preverInjecaoPorTipo(linhas, "2026-12", 12, cad), 6);
    expect(r.metodo).toBe("sem_dados");
    // estimada plana de 10 MWh vira forma solar do Sudeste com o mesmo total anual
    const total = r.meses.reduce((a, m) => a + m.previstaKwh, 0);
    expect(total).toBeGreaterThan(119000);
    expect(total).toBeLessThan(121000);
    expect(r.meses[0].previstaKwh).toBeGreaterThan(r.meses[5].previstaKwh);
  });

  it("tipo e UF desconhecidos: tipo inferido pelo perfil (solar), UF do Sudeste, com alerta", () => {
    const linhas = serie(7, perfilClimatologico("solar", "SE").perfil, 10000);
    const r = unica(preverInjecaoPorTipo(linhas, "2026-12", 6, [{ id_usina: 7, nome: "Usina 7", distribuidora: null }]), 7);
    expect(r.tipo).toBe("solar");
    expect(r.fonteClimatologia).toContain("tipo inferido pelo perfil mensal de geração");
    expect(r.alertas).toContain("UF não identificada pela distribuidora; usada climatologia do Sudeste");
    expect(r.meses).toHaveLength(6);
  });

  it("fatura acumulada e outlier não distorcem o nível", () => {
    const forma = perfilClimatologico("solar", "SE").perfil;
    const cad = [{ id_usina: 8, nome: "ALFA X CEMIG UFV Y", distribuidora: "CEMIG" }];
    const linhas = serie(8, forma, 40000);
    linhas[15].injetada_kwh = 0;
    linhas[16].injetada_kwh = Math.round(40000 * (forma[3] + forma[4]));
    linhas[19].injetada_kwh = Math.round(40000 * forma[7] * 3);
    const r = unica(preverInjecaoPorTipo(linhas, "2026-12", 12, cad), 8);
    expect(r.alertas).toContain("fatura acumulada detectada em 05/2026");
    expect(r.alertas).toContain("outlier ignorado em 08/2026");
    const media = r.meses.reduce((a, m) => a + m.previstaKwh, 0) / 12;
    expect(media).toBeGreaterThan(40000 * 0.96);
    expect(media).toBeLessThan(40000 * 1.03);
  });
});

describe("mudança de patamar (ampliação ou perda permanente)", () => {
  const cad: CadastroUsina = { id_usina: 9, nome: "ALFA X CEMIG UFV PATAMAR", distribuidora: "CEMIG" };
  const forma = perfilClimatologico("solar", "SE").perfil;
  const total = (r: PrevisaoUsina) => r.meses.reduce((a, m) => a + m.previstaKwh, 0);
  it.each([3, 4, 6, 8])("ampliação ×2 nos últimos %i meses: previsão no patamar novo", (k) => {
    const linhas = serie(9, forma, 40000, meses24, null, (t) => (t >= 24 - k ? 2 : 1));
    const r = unica(preverInjecaoPorTipo(linhas, "2026-12", 12, [cad]), 9);
    expect(total(r) / (40000 * 2 * 12)).toBeGreaterThan(0.9);
    expect(r.alertas.join(" ")).toMatch(/patamar/);
    expect(r.alertas.join(" ")).not.toMatch(/outlier/);
  });
  it.each([3, 4, 6, 8])("perda permanente ×0,5 nos últimos %i meses: previsão no patamar novo", (k) => {
    const linhas = serie(9, forma, 40000, meses24, null, (t) => (t >= 24 - k ? 0.5 : 1));
    const r = unica(preverInjecaoPorTipo(linhas, "2026-12", 12, [cad]), 9);
    expect(total(r) / (40000 * 0.5 * 12)).toBeLessThan(1.12);
    expect(total(r) / (40000 * 0.5 * 12)).toBeGreaterThan(0.85);
  });
  it("um mês isolado fora da curva continua sendo outlier (não vira patamar)", () => {
    const linhas = serie(9, forma, 40000, meses24, null, (t) => (t === 22 ? 2 : 1));
    const r = unica(preverInjecaoPorTipo(linhas, "2026-12", 12, [cad]), 9);
    expect(total(r) / (40000 * 12)).toBeLessThan(1.05);
    expect(r.alertas.join(" ")).not.toMatch(/patamar/);
  });
});

describe("tipo inferido pelo perfil (usina sem sigla no nome)", () => {
  const serie = (perfil: number[], meses = 12) =>
    Array.from({ length: meses }, (_, k) => ({ competencia: `2026-${String(k + 1).padStart(2, "0")}`, injetadaKwh: 1000 * perfil[k], estimadaKwh: null }));
  it("perfil igual ao da hidro da região vira hidro", () => {
    const ref = perfilClimatologico("hidro", "SE", "MG").perfil;
    expect(inferirTipoPeloPerfil(serie(ref), "SE", "MG")?.tipo).toBe("hidro");
  });
  it("perfil igual ao solar vira solar", () => {
    const ref = perfilClimatologico("solar", "S", "RS").perfil;
    expect(inferirTipoPeloPerfil(serie(ref), "S", "RS")?.tipo).toBe("solar");
  });
  it("menos de 10 meses ou perfil plano: não infere", () => {
    expect(inferirTipoPeloPerfil(serie(perfilClimatologico("hidro", "SE", "MG").perfil, 8), "SE", "MG")).toBeNull();
    expect(inferirTipoPeloPerfil(serie(Array(12).fill(1)), "SE", "MG")).toBeNull();
  });
});

describe("tipo pelo apelido da base quando o nome não tem sigla", () => {
  it("Morro Verde (apelido UFV) vira solar e Parque Dos Lagos (apelido UTE) vira térmica", () => {
    const linhas = Array.from({ length: 12 }, (_, k) => [
      { id_usina: 1, competencia: `2026-${String(k + 1).padStart(2, "0")}-01`, injetada_kwh: 1000, estimada_kwh: null },
      { id_usina: 2, competencia: `2026-${String(k + 1).padStart(2, "0")}-01`, injetada_kwh: 1000, estimada_kwh: null },
    ]).flat();
    const cad = [
      { id_usina: 1, nome: "ALFA NORTE ENEL CE MORRO VERDE III", apelido: "ALF092_UFV - Morro Verde 3", distribuidora: "ENEL CE" },
      { id_usina: 2, nome: "ALFA GTW ESE PCT PARQUE DOS LAGOS II e IV", apelido: "ALF010_UTE - Parque Dos Lagos 2", distribuidora: "ESE" },
    ];
    const r = preverInjecaoPorTipo(linhas as never, "2026-12", 6, cad);
    expect(r.get(1)?.tipo).toBe("solar");
    expect(r.get(2)?.tipo).toBe("termica");
    expect(r.get(1)?.fonteClimatologia).toContain("apelido");
  });
});
