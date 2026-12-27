// Os modelos de Excel são públicos (repositório e botão do modelo em branco): só estrutura, estilo e fórmula.
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { MODELO_ANALISE_BASE64 } from "@/modules/rateio/modelo-analise-base64";
import { MODELO_RATEIO_BASE64 } from "@/modules/rateio/modelo-base64";

async function partes(b64: string) {
  const zip = await JSZip.loadAsync(Buffer.from(b64, "base64"));
  const nomes = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  return new Map(await Promise.all(nomes.map(async (n) => [n, await zip.file(n)!.async("string")] as const)));
}

describe.each([
  ["Análise de Rateios", MODELO_ANALISE_BASE64],
  ["Modelo de rateio", MODELO_RATEIO_BASE64],
])("modelo de Excel embutido: %s", (_nome, b64) => {
  it("não guarda resultado de fórmula: seria número de uma usina de verdade", async () => {
    const guardados: string[] = [];
    let formulas = 0;
    for (const [nome, xml] of await partes(b64)) {
      if (!nome.startsWith("xl/worksheets/")) continue;
      for (const [, atributos, conteudo] of xml.matchAll(/<c ([^>]*[^/])>(.*?)<\/c>/gs)) {
        if (!conteudo.includes("<f")) continue;
        formulas++;
        const valor = conteudo.match(/<v>([^<]*)<\/v>/)?.[1];
        if (valor && valor !== "0") guardados.push(`${atributos.match(/r="(\w+)"/)?.[1]}`);
      }
    }
    expect(formulas).toBeGreaterThan(100);
    expect(guardados).toEqual([]);
  });

  it("não cita o sistema de origem nem quem criou o arquivo", async () => {
    const p = await partes(b64);
    const tudo = [...p.values()].join("\n");
    expect(tudo).not.toMatch(/system/i);
    expect(tudo).toContain("Unidade Rateio GD<");
    const pessoas = [...p.get("docProps/core.xml")!.matchAll(/<(?:\w+:)?(?:creator|lastModifiedBy)\b[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(pessoas).toEqual(["AFERI", "AFERI"]);
    // propriedades da biblioteca de documentos da empresa
    expect([...p.keys()]).not.toContain("docProps/custom.xml");
    expect(tudo).not.toContain("custom.xml");
  });
});
