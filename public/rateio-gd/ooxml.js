// O que o Excel e o Word têm em comum no formato do Office: texto protegido, ligações entre as partes, propriedades e índice de tipos.

export const NS = 'http://schemas.openxmlformats.org', REL = `${NS}/officeDocument/2006/relationships`;
export const CABECALHO = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const noTexto = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
export const noAtributo = (s) => noTexto(s).replace(/"/g, '&quot;');
/** Sem isto o Office come os espaços da ponta e os repetidos. */
export const preserva = (s) => (/^\s|\s$|\s\s|[\n\t]/.test(s) ? ' xml:space="preserve"' : '');
/** Arquivo de ligações: a primeira é "rId1". @param {...[string, string]} rels [tipo, alvo] */
export const ligacoes = (...rels) => `${CABECALHO}<Relationships xmlns="${NS}/package/2006/relationships">${rels.map(([tipo, alvo], i) => `<Relationship Id="rId${i + 1}" Type="${tipo.startsWith('http') ? tipo : `${REL}/${tipo}`}" Target="${alvo}"/>`).join('')}</Relationships>`;

/**
 * Todas as partes do arquivo, para o `zipar`: as do documento, as propriedades e o índice dos tipos.
 * @param {{ partes: { nome: string, dados: string | Uint8Array, tipo?: string }[], principal: string, titulo: string, quando: Date, extensoes?: Record<string, string> }} arquivo
 *   `tipo` = tipo da parte, sem "application/" nem "+xml"; `principal` = parte que abre; `extensoes` = tipo dos arquivos guardados inteiros
 * @returns {{ nome: string, dados: string | Uint8Array }[]}
 */
export function arquivoDoOffice({ partes, principal, titulo, quando, extensoes = {} }) {
  const hora = `${quando.toISOString().slice(0, 19)}Z`;
  const todas = [...partes, {
    nome: 'docProps/core.xml', tipo: 'vnd.openxmlformats-package.core-properties',
    dados: `${CABECALHO}<cp:coreProperties xmlns:cp="${NS}/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
      + `<dc:title>${noTexto(titulo)}</dc:title><dc:creator>AFERI</dc:creator><cp:lastModifiedBy>AFERI</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${hora}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${hora}</dcterms:modified></cp:coreProperties>`,
  }, {
    nome: 'docProps/app.xml', tipo: 'vnd.openxmlformats-officedocument.extended-properties',
    dados: `${CABECALHO}<Properties xmlns="${NS}/officeDocument/2006/extended-properties"><Application>AFERI</Application></Properties>`,
  }];
  const inteiros = Object.entries(extensoes).map(([ext, tipo]) => `<Default Extension="${ext}" ContentType="${tipo}"/>`).join('');
  // o índice dos tipos vem na frente: é por ele que os programas reconhecem o arquivo
  return [
    { nome: '[Content_Types].xml', dados: `${CABECALHO}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${inteiros}${todas.filter((p) => p.tipo).map((p) => `<Override PartName="/${p.nome}" ContentType="application/${p.tipo}+xml"/>`).join('')}</Types>` },
    { nome: '_rels/.rels', dados: ligacoes(['officeDocument', principal], [`${NS}/package/2006/relationships/metadata/core-properties`, 'docProps/core.xml'], ['extended-properties', 'docProps/app.xml']) },
    ...todas.map(({ nome, dados }) => ({ nome, dados })),
  ];
}
