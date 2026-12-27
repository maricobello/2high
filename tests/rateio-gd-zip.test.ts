import { createRequire } from "node:module";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { nomeDeArquivo, zipar } from "../public/rateio-gd/zip.js";

const XLSX = createRequire(import.meta.url)("../public/rateio-gd/vendor/xlsx.full.min.js");
const comprimir = XLSX.CFB.utils._deflateRaw as (b: Uint8Array) => Uint8Array;
const QUANDO = new Date(2026, 11, 27, 14, 30, 10);
const abrir = (b: Uint8Array) => JSZip.loadAsync(b, { checkCRC32: true });

describe("zip", () => {
  it("guarda pasta e nome com acento, o conteúdo e a hora", async () => {
    const z = await abrir(zipar([
      { nome: "Planilhas/ENEL São Paulo/Usina Água Boa.txt", dados: "olá, geração" },
      { nome: "números.bin", dados: new Uint8Array([0, 255, 7]) },
    ], { comprimir, quando: QUANDO }));
    expect(Object.keys(z.files)).toEqual(["Planilhas/ENEL São Paulo/Usina Água Boa.txt", "números.bin"]);
    expect(await z.file("Planilhas/ENEL São Paulo/Usina Água Boa.txt")!.async("string")).toBe("olá, geração");
    expect([...(await z.file("números.bin")!.async("uint8array"))]).toEqual([0, 255, 7]);
    const hora = z.file("números.bin")!.date; // o zip guarda a hora local, sem fuso
    expect([hora.getUTCFullYear(), hora.getUTCMonth(), hora.getUTCDate(), hora.getUTCHours(), hora.getUTCMinutes(), hora.getUTCSeconds()]).toEqual([2026, 11, 27, 14, 30, 10]);
  });

  it("comprime o que diminui e guarda como está o que cresceria ou o que veio sem compressor", async () => {
    const texto = "rateio ".repeat(400); // 2.800 letras
    const comp = zipar([{ nome: "a.txt", dados: texto }, { nome: "b.txt", dados: "x" }], { comprimir, quando: QUANDO });
    const cru = zipar([{ nome: "a.txt", dados: texto }, { nome: "b.txt", dados: "x" }], { quando: QUANDO });
    expect(comp.length).toBeLessThan(500);
    expect(cru.length).toBeGreaterThan(2800);
    for (const b of [comp, cru]) {
      const z = await abrir(b);
      expect(await z.file("a.txt")!.async("string")).toBe(texto);
      expect(await z.file("b.txt")!.async("string")).toBe("x");
    }
  });
});

describe("nome de arquivo", () => {
  it("tira o que o Windows não aceita e mantém acento", () => {
    expect(nomeDeArquivo("UFV Água/Boa: fase 1 <A>?")).toBe("UFV Água Boa fase 1 A");
    expect(nomeDeArquivo('a\\b|c"d*e')).toBe("a b c d e");
    expect(nomeDeArquivo("UFV PEDRA\n CLARA. . ")).toBe("UFV PEDRA CLARA");
  });

  it("nunca sai vazio, reservado do Windows nem comprido demais", () => {
    expect(nomeDeArquivo("???", "Usina")).toBe("Usina");
    expect(nomeDeArquivo("CON")).toBe("CON_");
    expect(nomeDeArquivo("com1.txt")).toBe("com1_.txt");
    expect(nomeDeArquivo("a".repeat(200))).toHaveLength(80);
  });

  it("repetido ganha número, sem diferenciar maiúscula (no Windows é o mesmo arquivo)", () => {
    const usados = new Set<string>();
    expect(nomeDeArquivo("UFV Rio", "Usina", usados)).toBe("UFV Rio");
    expect(nomeDeArquivo("ufv RIO", "Usina", usados)).toBe("ufv RIO (2)");
    expect(nomeDeArquivo("UFV Rio", "Usina", usados)).toBe("UFV Rio (3)");
  });
});
