import { describe, expect, it } from "vitest";
import { escala } from "../public/rateio-gd/eixo.js";

/** O que fica escrito no eixo, de baixo para cima. */
const marcas = (vmax: number, div?: number) => {
  const e = escala(vmax, { div });
  return Array.from({ length: e.passos + 1 }, (_, k) => e.fmt((e.max / e.passos) * k));
};

describe("eixo dos gráficos", () => {
  it("marcas em passos iguais e redondos: o número escrito é o da posição", () => {
    expect(marcas(5_600, 1000)).toEqual(["0", "2", "4", "6"]); // antes: 0, 2, 3, 5, 6
    expect(marcas(14_000, 1000)).toEqual(["0", "5", "10", "15"]);
    expect(marcas(66_000, 1000)).toEqual(["0", "20", "40", "60", "80"]);
    expect(marcas(95_000, 1000)).toEqual(["0", "25", "50", "75", "100"]);
    expect(marcas(11_800_000, 1000)).toEqual(["0", "5.000", "10.000", "15.000"]);
  });

  it("passo quebrado mostra a casa decimal", () => {
    expect(marcas(9_800, 1000)).toEqual(["0", "2,5", "5,0", "7,5", "10,0"]);
    expect(marcas(600, 1000)).toEqual(["0", "0,2", "0,4", "0,6"]);
  });

  it("o topo cobre o maior valor, sem um passo a mais quando ele é redondo", () => {
    expect(marcas(20_000, 1000)).toEqual(["0", "5", "10", "15", "20"]);
    expect(marcas(1.155, 0.01)).toEqual(["0", "50", "100", "150"]); // percentual
    expect(escala(1.155, { div: 0.01 }).max).toBeCloseTo(1.5, 10);
  });

  it("sem valores, vai de 0 a 1", () => {
    expect(marcas(0, 1000)).toEqual(["0", "1"]);
    expect(escala(0, { div: 1000 }).max).toBe(1000);
  });
});
