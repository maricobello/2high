import { createRequire } from "node:module";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { montarDocumento } from "../public/rateio-gd/documento.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const XLSX = createRequire(import.meta.url)("../public/rateio-gd/vendor/xlsx.full.min.js");
const QUANDO = new Date(2026, 11, 27, 14, 30);
const abrir = async (folhas: any[], x = {}) => {
  const z = await JSZip.loadAsync(montarDocumento({ titulo: "Teste & prova", folhas, comprimir: XLSX.CFB.utils._deflateRaw, quando: QUANDO, ...x }), { checkCRC32: true });
  const parte = (nome: string) => z.file(nome)!.async("string");
  return { z, parte, xml: await parte("word/document.xml") };
};
const pedacos = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<w:${tag}[ >].*?</w:${tag}>`, "gs"))].map((m) => m[0]);
/** [estilo, texto] de cada parágrafo fora de tabela. */
const paragrafos = (xml: string) => pedacos(xml.replace(/<w:tbl>.*?<\/w:tbl>/gs, ""), "p").map((p) => [/<w:pStyle w:val="(\w+)"/.exec(p)?.[1] || "", [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)</g)].map((m) => m[1]).join("")]);

describe("documento do Word", () => {
  it("título, seção, parágrafo com negrito, nota e item, na ordem dada", async () => {
    const { xml, parte } = await abrir([{ blocos: [
      { tipo: "titulo", texto: "Assunto: A & B" }, { tipo: "secao", texto: "Observações" }, { tipo: "texto", texto: ["UCs: ", "saldo > 12 meses."], negrito: 1 }, { tipo: "item", texto: "1 UC" }, { tipo: "nota", texto: "nota  de  rodapé" },
    ] }]);
    expect(paragrafos(xml)).toEqual([["Heading1", "Assunto: A &amp; B"], ["Heading2", "Observações"], ["", "UCs: saldo &gt; 12 meses."], ["ListParagraph", "1 UC"], ["Nota", "nota  de  rodapé"]]);
    // só a primeira parte em negrito
    expect(xml).toContain('<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">UCs: </w:t></w:r><w:r><w:t>saldo &gt; 12 meses.</w:t></w:r>');
    expect(xml).toContain('<w:t xml:space="preserve">nota  de  rodapé</w:t>');
    expect(await parte("word/numbering.xml")).toContain('<w:lvlText w:val="–"/>');
  });

  it("folha em pé ou deitada; a folha nova começa sem parágrafo vazio nem folha em branco", async () => {
    const { xml } = await abrir([{ blocos: [{ tipo: "texto", texto: "um" }] }, { deitada: true, blocos: [{ tipo: "texto", texto: "dois" }] }]);
    expect(paragrafos(xml)).toEqual([["", "um"], ["", "dois"]]);
    expect(pedacos(xml, "sectPr").map((s) => /<w:pgSz[^>]*>/.exec(s)![0])).toEqual(['<w:pgSz w:w="11906" w:h="16838"/>', '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>']);
    // a quebra fica no último parágrafo da folha 1; a da última folha, no fim do corpo
    expect(pedacos(xml, "p")[0]).toContain("<w:sectPr>");
    expect(xml).toMatch(/<\/w:p><w:sectPr>.*<\/w:sectPr><\/w:body><\/w:document>$/s);
  });

  it("tabela: o cabeçalho repete em cada folha, a linha não se parte e a largura é a pedida", async () => {
    const { xml } = await abrir([{ blocos: [{ tipo: "tabela", descricao: "Por usina", larguras: [3000, 1500], linhas: [[{ texto: "Usina", fundo: "0F4C5C", cor: "FFFFFF", negrito: true }, { texto: "kWh" }], [{ texto: "A" }, { texto: "1.000", h: "right" }]] }, { tipo: "texto", texto: "fim" }] }]);
    const linhas = pedacos(xml, "tr");
    expect(linhas.map((l) => [l.includes("<w:tblHeader/>"), l.includes("<w:cantSplit/>")])).toEqual([[true, true], [false, true]]);
    expect([...xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => +m[1])).toEqual([3000, 1500]);
    expect(xml).toContain('<w:tblW w:w="4500" w:type="dxa"/>');
    expect(xml).toContain('<w:tblDescription w:val="Por usina"/>');
    expect(linhas[0]).toContain('<w:shd w:val="clear" w:color="auto" w:fill="0F4C5C"/>');
    expect(linhas[1]).toContain('<w:jc w:val="right"/>');
  });

  it("duas tabelas seguidas não viram uma só: vai um parágrafo entre elas", async () => {
    const t = (texto: string) => ({ tipo: "tabela", descricao: texto, larguras: [3000], linhas: [[{ texto }]] });
    const { xml } = await abrir([{ blocos: [t("A"), t("B"), { tipo: "nota", texto: "fim" }] }]);
    expect([...xml.matchAll(/<w:tbl>|<w:p[ >](?:(?!<w:p[ >]).)*?<\/w:p>(?!<\/w:tc>)/gs)].map((m) => (m[0] === "<w:tbl>" ? "tabela" : "parágrafo"))).toEqual(["tabela", "parágrafo", "tabela", "parágrafo"]);
  });

  it("a tabela que cabe numa folha fica inteira nela: cada linha segue a próxima", async () => {
    const { xml } = await abrir([{ blocos: [{ tipo: "tabela", descricao: "t", larguras: [3000, 1500], linhas: [["a", "b"], ["c", "d"], ["e", ""]].map((l) => l.map((texto) => ({ texto }))) }] }]);
    expect(pedacos(xml, "tr").map((l) => pedacos(l, "p").map((p) => p.includes("<w:keepNext/>")))).toEqual([[true, true], [true, true], [false, false]]);
  });

  it("em português, com número de página e fora do modo de compatibilidade", async () => {
    const { parte } = await abrir([{ blocos: [{ tipo: "texto", texto: "a" }] }], { rodape: "Rateio 12/2026" });
    expect(await parte("word/styles.xml")).toContain('<w:lang w:val="pt-BR"');
    expect(await parte("word/settings.xml")).toContain('w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"');
    const rodape = await parte("word/footer1.xml");
    expect(rodape).toContain("Rateio 12/2026");
    expect([...rodape.matchAll(/<w:instrText[^>]*>([^<]*)</g)].map((m) => m[1].trim())).toEqual(["PAGE", "NUMPAGES"]);
    expect(await parte("docProps/core.xml")).toContain("<dc:title>Teste &amp; prova</dc:title><dc:creator>AFERI</dc:creator>");
  });
});
