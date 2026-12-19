import { describe, expect, it } from "vitest";
import {
  INDICE_SAZONAL_SUDESTE,
  faixaRelativa,
  indicesOutliers,
  mediana,
  normalizarAcumuladas,
  preverInjecao,
  quantil,
  removerInicioSemOperacao,
  somarMeses,
  type PrevisaoUsina,
} from "@/modules/rateio-gd/previsao";

type Linha = { id_usina: number; competencia: string; injetada_kwh: number | null; estimada_kwh: number | null };

/** Perfil contratado com sazonalidade solar (jan..dez). */
const PERFIL = [12000, 11500, 11800, 10500, 9500, 8800, 9300, 10400, 10600, 11800, 12000, 12500];

/** 12 meses de histórico (jan..dez/2026) com injetada = estimada × fator (× ruído opcional). */
function historico(id: number, fator: number, ruido: number[] = [], ano = 2026): Linha[] {
  return PERFIL.map((est, i) => ({
    id_usina: id,
    competencia: `${ano}-${String(i + 1).padStart(2, "0")}-01`,
    injetada_kwh: Math.round(est * fator * (ruido[i] ?? 1)),
    estimada_kwh: est,
  }));
}

function unica(mapa: Map<number, PrevisaoUsina>, id: number): PrevisaoUsina {
  const p = mapa.get(id);
  if (!p) throw new Error(`usina ${id} ausente`);
  return p;
}

describe("utilidades", () => {
  it("soma meses atravessando o ano", () => {
    expect(somarMeses("2026-11", 1)).toBe("2026-12");
    expect(somarMeses("2026-12", 1)).toBe("2027-01");
    expect(somarMeses("2027-01", -12)).toBe("2026-01");
    expect(somarMeses("2026-06", 18)).toBe("2027-12");
  });

  it("mediana e quantis", () => {
    expect(mediana([3, 1, 2])).toBe(2);
    expect(mediana([1, 2, 3, 4])).toBe(2.5);
    expect(quantil([0, 10], 0.1)).toBeCloseTo(1);
    expect(Number.isNaN(quantil([], 0.5))).toBe(true);
  });

  it("índice sazonal do Sudeste: média 1, alto out–mar, baixo mai–jul", () => {
    expect(INDICE_SAZONAL_SUDESTE).toHaveLength(12);
    const media = INDICE_SAZONAL_SUDESTE.reduce((a, b) => a + b, 0) / 12;
    expect(media).toBeCloseTo(1, 10);
    const verao = [0, 1, 2, 9, 10, 11].map((i) => INDICE_SAZONAL_SUDESTE[i]);
    const inverno = [4, 5, 6].map((i) => INDICE_SAZONAL_SUDESTE[i]);
    expect(Math.min(...verao)).toBeGreaterThan(Math.max(...inverno));
    expect(Math.min(...verao)).toBeGreaterThan(1);
    expect(Math.max(...inverno)).toBeLessThan(1);
  });

  it("outliers por MAD", () => {
    expect([...indicesOutliers([1, 1.02, 0.98, 1.01, 0.99, 3])]).toEqual([5]);
    expect(indicesOutliers([1, 5, 9]).size).toBe(0); // poucos dados
  });

  it("faixa relativa sempre contém 1 e é mais larga com pouco histórico", () => {
    const curta = faixaRelativa([1]);
    expect(curta.baixo).toBeCloseTo(0.75);
    expect(curta.alto).toBeCloseTo(1.25);
    const longa = faixaRelativa([0.98, 1, 1.01, 1.02, 0.99, 1]);
    expect(longa.baixo).toBeLessThanOrEqual(0.95);
    expect(longa.alto).toBeGreaterThanOrEqual(1.05);
    expect(longa.alto - longa.baixo).toBeLessThan(curta.alto - curta.baixo);
  });
});

describe("limpeza da série", () => {
  it("remove meses iniciais sem operação", () => {
    const serie = [
      { competencia: "2026-01", injetadaKwh: 0, estimadaKwh: 100 },
      { competencia: "2026-02", injetadaKwh: null, estimadaKwh: 100 },
      { competencia: "2026-03", injetadaKwh: 80, estimadaKwh: 100 },
      { competencia: "2026-04", injetadaKwh: 0, estimadaKwh: 100 },
    ];
    const r = removerInicioSemOperacao(serie);
    expect(r.map((p) => p.competencia)).toEqual(["2026-03", "2026-04"]);
    expect(removerInicioSemOperacao([{ competencia: "2026-01", injetadaKwh: 0, estimadaKwh: null }])).toEqual([]);
  });

  it("divide igualmente o par mês zerado + mês acumulado", () => {
    const serie = [
      { competencia: "2026-01", injetadaKwh: 1000, estimadaKwh: null },
      { competencia: "2026-02", injetadaKwh: 1000, estimadaKwh: null },
      { competencia: "2026-03", injetadaKwh: 0, estimadaKwh: null },
      { competencia: "2026-04", injetadaKwh: 2100, estimadaKwh: null },
      { competencia: "2026-05", injetadaKwh: 950, estimadaKwh: null },
    ];
    const { serie: r, acumuladas } = normalizarAcumuladas(serie);
    expect(acumuladas).toEqual(["2026-04"]);
    expect(r[2]).toMatchObject({ injetadaKwh: 1050, acumulada: true });
    expect(r[3]).toMatchObject({ injetadaKwh: 1050, acumulada: true });
    expect(r[0].acumulada).toBeUndefined();
    expect(serie[2].injetadaKwh).toBe(0); // não altera a entrada
  });

  it("zero seguido de mês normal não é acumulado (parada real)", () => {
    const serie = [
      { competencia: "2026-01", injetadaKwh: 1000, estimadaKwh: null },
      { competencia: "2026-02", injetadaKwh: 1000, estimadaKwh: null },
      { competencia: "2026-03", injetadaKwh: 1000, estimadaKwh: null },
      { competencia: "2026-04", injetadaKwh: 0, estimadaKwh: null },
      { competencia: "2026-05", injetadaKwh: 1000, estimadaKwh: null },
    ];
    const { serie: r, acumuladas } = normalizarAcumuladas(serie);
    expect(acumuladas).toEqual([]);
    expect(r[3].injetadaKwh).toBe(0);
  });
});

describe("preverInjecao", () => {
  it("perfil estimado: segue a sazonalidade do contrato × fator de performance", () => {
    const r = unica(preverInjecao(historico(1, 0.9), "2026-12"), 1);
    expect(r.metodo).toBe("perfil_estimado");
    expect(r.fatorPerformance).toBeCloseTo(0.9, 2);
    expect(r.mesesUsados).toBe(12);
    expect(r.meses.map((m) => m.competencia)).toEqual(["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]);
    expect(r.meses[0].estimadaKwh).toBe(12000);
    expect(r.meses[0].previstaKwh).toBeCloseTo(10800, -1);
    expect(r.meses[5].previstaKwh).toBeCloseTo(8800 * 0.9, -1);
    // janeiro (verão) > junho (inverno)
    expect(r.meses[0].previstaKwh).toBeGreaterThan(r.meses[5].previstaKwh);
    expect(r.alertas).toEqual([]);
  });

  it("horizonte configurável e estimada futura guardada pela base tem prioridade", () => {
    const linhas = [
      ...historico(1, 1),
      { id_usina: 1, competencia: "2027-01-01", injetada_kwh: null, estimada_kwh: 15000 },
    ];
    const r = unica(preverInjecao(linhas, "2026-12", 3), 1);
    expect(r.meses).toHaveLength(3);
    expect(r.meses[0].estimadaKwh).toBe(15000);
    expect(r.meses[0].previstaKwh).toBe(15000);
  });

  it("ignora meses posteriores à base no histórico", () => {
    const linhas = [...historico(1, 1), { id_usina: 1, competencia: "2027-01-01", injetada_kwh: 1, estimada_kwh: null }];
    const r = unica(preverInjecao(linhas, "2026-12"), 1);
    expect(r.fatorPerformance).toBeCloseTo(1, 2);
  });

  it("intervalo: p10 ≤ prevista ≤ p90 em todos os casos", () => {
    const ruido = [1.05, 0.92, 1.1, 0.97, 1.02, 0.88, 1.04, 0.95, 1.08, 0.9, 1.0, 1.03];
    const linhas: Linha[] = [
      ...historico(1, 0.95, ruido),
      ...historico(2, 1).slice(9), // curto
      ...historico(3, 1).map((l) => ({ ...l, id_usina: 3, estimada_kwh: null })), // sem estimada
      { id_usina: 4, competencia: "2026-12-01", injetada_kwh: 0, estimada_kwh: 1000 }, // sem dados
    ];
    const mapa = preverInjecao(linhas, "2026-12");
    expect([...mapa.keys()]).toEqual([1, 2, 3, 4]);
    for (const p of mapa.values()) {
      for (const m of p.meses) {
        expect(m.p10Kwh).toBeLessThanOrEqual(m.previstaKwh);
        expect(m.previstaKwh).toBeLessThanOrEqual(m.p90Kwh);
        expect(m.p10Kwh).toBeGreaterThanOrEqual(0);
      }
    }
    const ruidosa = unica(mapa, 1).meses[0];
    expect(ruidosa.p90Kwh - ruidosa.p10Kwh).toBeGreaterThan(0.1 * ruidosa.previstaKwh);
  });

  it("fatura acumulada: par dividido, fator não distorcido e alerta", () => {
    const linhas = historico(1, 1);
    linhas[6].injetada_kwh = 0; // jul
    linhas[7].injetada_kwh = 9300 + 10400; // ago acumulado
    const r = unica(preverInjecao(linhas, "2026-12"), 1);
    expect(r.alertas).toContain("fatura acumulada detectada em 08/2026");
    expect(r.fatorPerformance).toBeGreaterThan(0.95);
    expect(r.fatorPerformance).toBeLessThan(1.05);
  });

  it("zeros iniciais (usina começou no meio do ano) ficam fora", () => {
    const linhas = historico(1, 0.8).map((l, i) => (i < 5 ? { ...l, injetada_kwh: 0 } : l));
    const r = unica(preverInjecao(linhas, "2026-12"), 1);
    expect(r.metodo).toBe("perfil_estimado");
    expect(r.mesesUsados).toBe(7);
    expect(r.fatorPerformance).toBeCloseTo(0.8, 2);
    expect(r.alertas).toContain("início de operação em 06/2026");
    expect(r.alertas.some((a) => a.startsWith("fatura acumulada"))).toBe(false);
  });

  it("histórico curto gera alerta e faixa mais larga", () => {
    const curta = unica(preverInjecao(historico(1, 1).slice(9), "2026-12"), 1);
    expect(curta.alertas).toContain("histórico curto (3 meses)");
    const um = unica(preverInjecao(historico(1, 1).slice(11), "2026-12"), 1);
    expect(um.alertas).toContain("histórico curto (1 mês)");
    // só dez/2026: não há estimada para jan–jun → índice sazonal
    expect(um.metodo).toBe("indice_sazonal");
    const longa = unica(preverInjecao(historico(1, 1), "2026-12"), 1);
    const largura = (p: PrevisaoUsina) => (p.meses[0].p90Kwh - p.meses[0].p10Kwh) / p.meses[0].previstaKwh;
    expect(largura(um)).toBeGreaterThan(largura(longa));
  });

  it("sem estimada: usa o mesmo mês do ano anterior com tendência recente", () => {
    // 2025 normal, 2026 com geração 10% maior → tendência 1,1
    const linhas = [
      ...historico(1, 1, [], 2025),
      ...historico(1, 1.1, [], 2026),
    ].map((l) => ({ ...l, estimada_kwh: null }));
    const r = unica(preverInjecao(linhas, "2026-12"), 1);
    expect(r.metodo).toBe("mesmo_mes_ano_anterior");
    expect(r.fatorPerformance).toBeNull();
    expect(r.meses[0].estimadaKwh).toBeNull();
    // jan/2027 = jan/2026 (13200) × 1,1
    expect(r.meses[0].previstaKwh).toBeCloseTo(13200 * 1.1, -1);
    expect(r.alertas).toContain("sem energia estimada na base; usado histórico próprio");
  });

  it("sem estimada e sem ano anterior: índice sazonal × nível recente", () => {
    const linhas: Linha[] = ["2026-09", "2026-10", "2026-11", "2026-12"].map((m) => ({
      id_usina: 7,
      competencia: `${m}-01`,
      injetada_kwh: 10000,
      estimada_kwh: null,
    }));
    const r = unica(preverInjecao(linhas, "2026-12"), 7);
    expect(r.metodo).toBe("indice_sazonal");
    // janeiro acima de junho, seguindo o índice
    expect(r.meses[0].previstaKwh).toBeGreaterThan(r.meses[5].previstaKwh);
    const razao = r.meses[0].previstaKwh / r.meses[5].previstaKwh;
    expect(razao).toBeCloseTo(INDICE_SAZONAL_SUDESTE[0] / INDICE_SAZONAL_SUDESTE[5], 2);
  });

  it("estimada faltando em alguns meses: reconstrói pelo índice sazonal", () => {
    const linhas = historico(1, 1).map((l, i) => (i === 0 ? { ...l, estimada_kwh: null } : l));
    const r = unica(preverInjecao(linhas, "2026-12"), 1);
    expect(r.metodo).toBe("perfil_estimado");
    expect(r.meses[0].estimadaKwh).toBeNull();
    expect(r.meses[0].previstaKwh).toBeGreaterThan(r.meses[5].previstaKwh);
  });

  it("alerta de performance abaixo de 80% do contrato", () => {
    const r = unica(preverInjecao(historico(1, 0.7), "2026-12"), 1);
    expect(r.alertas).toContain("performance prevista abaixo de 80% do contrato");
    const ok = unica(preverInjecao(historico(2, 0.85), "2026-12"), 2);
    expect(ok.alertas).not.toContain("performance prevista abaixo de 80% do contrato");
  });

  it("fator limitado a [0,3; 1,5]", () => {
    const r = unica(preverInjecao(historico(1, 2), "2026-12"), 1);
    expect(r.fatorPerformance).toBe(1.5);
    expect(r.alertas).toContain("fator de performance fora da faixa (limitado)");
  });

  it("queda de geração nos últimos 3 meses", () => {
    const ruido = [1, 1, 1, 1, 1, 1, 1, 1, 1, 0.7, 0.7, 0.7];
    const r = unica(preverInjecao(historico(1, 1, ruido), "2026-12"), 1);
    expect(r.alertas).toContain("queda de geração nos últimos 3 meses");
  });

  it("outlier isolado não muda o fator (mediana) e é sinalizado", () => {
    const ruido = [1, 1, 1, 1, 1, 3, 1, 1, 1, 1, 1, 1];
    const r = unica(preverInjecao(historico(1, 0.9, ruido), "2026-12"), 1);
    expect(r.fatorPerformance).toBeCloseTo(0.9, 2);
    expect(r.alertas).toContain("outlier ignorado em 06/2026");
  });

  it("lacunas no histórico e zero isolado ficam fora do cálculo", () => {
    const linhas = historico(1, 1).filter((_, i) => i !== 3); // sem abril
    linhas[9].injetada_kwh = 0; // nov zerado, dez normal → parada
    const r = unica(preverInjecao(linhas, "2026-12"), 1);
    expect(r.mesesUsados).toBe(10);
    expect(r.alertas).toContain("geração zerada em 11/2026 (desconsiderada)");
    expect(r.fatorPerformance).toBeCloseTo(1, 2);
  });

  it("sem dados: previsão igual ao contrato", () => {
    const linhas: Linha[] = [
      { id_usina: 9, competencia: "2026-11-01", injetada_kwh: 0, estimada_kwh: 1000 },
      { id_usina: 9, competencia: "2026-12-01", injetada_kwh: null, estimada_kwh: 1100 },
    ];
    const r = unica(preverInjecao(linhas, "2026-12", 2), 9);
    expect(r.metodo).toBe("sem_dados");
    expect(r.mesesUsados).toBe(0);
    expect(r.fatorPerformance).toBeNull();
    expect(r.meses).toHaveLength(2);
    expect(r.alertas[0]).toMatch(/sem histórico/);
  });
});
