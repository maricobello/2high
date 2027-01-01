// Documento do Word (.docx) montado na memória: título, texto, item, tabela e gráfico do próprio Word, editável.
import { criarAba, montarLivro, xmlDoGrafico } from './livro.js';
import { CABECALHO, NS, REL, arquivoDoOffice, ligacoes, noAtributo, noTexto, preserva } from './ooxml.js';
import { zipar } from './zip.js';

/**
 * @typedef {{ texto: string, fundo?: string, cor?: string, negrito?: boolean, h?: 'left' | 'center' | 'right' }} Celula cores em hexadecimal, sem "#"
 * @typedef {{ tipo: 'titulo' | 'secao' | 'subsecao' | 'texto' | 'item' | 'nota', texto: string | string[], negrito?: number, junto?: boolean }} Paragrafo
 *   `negrito` = quantas das primeiras partes vão em negrito; `junto` = não se separa do que vem depois
 * @typedef {{ tipo: 'tabela', linhas: Celula[][], larguras: number[], descricao: string }} Tabela a primeira linha é o cabeçalho; larguras em 1/1440 de polegada
 * @typedef {{ tipo: 'grafico', titulo: string, meses: string[], series: { nome: string, cor: string, valores: number[] }[], fmt?: string }} Grafico o título sai como texto, acima do gráfico: dentro dele cobriria os números das colunas
 * @typedef {{ deitada?: boolean, blocos: (Paragrafo | Tabela | Grafico)[] }} Folha cada uma começa em outra página
 */
const MARGEM = 1080, A4 = [11906, 16838];
/** Largura do texto na folha, em 1/1440 de polegada. */
export const larguraUtil = (deitada) => A4[deitada ? 1 : 0] - 2 * MARGEM;

const ESTILO = { titulo: 'Heading1', secao: 'Heading2', subsecao: 'Heading3', item: 'ListParagraph', nota: 'Nota' };
const trecho = (texto, propriedades = '') => `<w:r>${propriedades && `<w:rPr>${propriedades}</w:rPr>`}<w:t${preserva(texto)}>${noTexto(texto)}</w:t></w:r>`;
/** @param {Paragrafo} b @param {string} [secao] quebra de folha que este parágrafo carrega */
function paragrafo({ tipo, texto, negrito = 0, junto }, secao = '') {
  const partes = Array.isArray(texto) ? texto : [texto];
  const p = `${ESTILO[tipo] ? `<w:pStyle w:val="${ESTILO[tipo]}"/>` : ''}${junto ? '<w:keepNext/>' : ''}${secao}`;
  return `<w:p>${p && `<w:pPr>${p}</w:pPr>`}${partes.map((t, i) => trecho(t, i < negrito ? '<w:b/>' : '')).join('')}</w:p>`;
}

const BORDA = 'C8CDD2';
/** @param {Tabela} b */
function tabela({ linhas, larguras, descricao }) {
  const total = larguras.reduce((s, w) => s + w, 0), lado = (x) => `<w:${x} w:val="single" w:sz="4" w:space="0" w:color="${BORDA}"/>`;
  // a formatação vai em cada célula, e não num estilo: assim ela acompanha o que se copia para o e-mail
  // e cada linha segue a próxima, para a tabela que cabe numa folha não se partir em duas
  const celula = ({ texto, fundo, cor, negrito, h }, i, ultima) => `<w:tc><w:tcPr><w:tcW w:w="${larguras[i]}" w:type="dxa"/>${fundo ? `<w:shd w:val="clear" w:color="auto" w:fill="${fundo}"/>` : ''}<w:vAlign w:val="center"/></w:tcPr>`
    + `<w:p><w:pPr>${ultima ? '' : '<w:keepNext/>'}<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>${h ? `<w:jc w:val="${h}"/>` : ''}</w:pPr>${texto ? trecho(texto, `${negrito ? '<w:b/>' : ''}${cor ? `<w:color w:val="${cor}"/>` : ''}<w:sz w:val="18"/><w:szCs w:val="18"/>`) : ''}</w:p></w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(lado).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/>`
    + `<w:tblCellMar><w:top w:w="30" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="30" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar><w:tblDescription w:val="${noAtributo(descricao)}"/></w:tblPr>`
    + `<w:tblGrid>${larguras.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${linhas.map((l, i) => `<w:tr><w:trPr><w:cantSplit/>${i ? '' : '<w:tblHeader/>'}</w:trPr>${l.map((c, j) => celula(c, j, i === linhas.length - 1)).join('')}</w:tr>`).join('')}</w:tbl>`;
}

/** Sem um parágrafo entre elas, o Word junta duas tabelas seguidas numa só. */
const ENTRE_TABELAS = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="200" w:lineRule="exact"/></w:pPr></w:p>';

const CM = 360000;
/** Título e gráfico no mesmo parágrafo, que não se parte: um nunca fica numa folha e o outro na seguinte. */
const desenho = (titulo, ligacao, n) => `<w:p><w:pPr><w:keepLines/><w:spacing w:before="160"/></w:pPr>${trecho(titulo, '<w:b/>')}<w:r><w:br/></w:r><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${17 * CM}" cy="${6.6 * CM}"/><wp:docPr id="${n}" name="Gráfico ${n}" descr="${noAtributo(titulo)}"/><wp:cNvGraphicFramePr/>`
  + `<a:graphic><a:graphicData uri="${NS}/drawingml/2006/chart"><c:chart r:id="${ligacao}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

const FONTE = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/>';
const letra = (tam, cor, negrito) => `<w:rPr>${FONTE}${negrito ? '<w:b/>' : ''}<w:color w:val="${cor}"/><w:sz w:val="${tam}"/><w:szCs w:val="${tam}"/></w:rPr>`;
const estilo = (id, nome, p, r) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${nome}"/><w:basedOn w:val="Normal"/>${id.startsWith('Heading') ? '<w:next w:val="Normal"/>' : ''}<w:qFormat/><w:pPr>${p}</w:pPr>${r}</w:style>`;
const W = `xmlns:w="${NS}/wordprocessingml/2006/main"`;
const ESTILOS = `${CABECALHO}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${FONTE}<w:color w:val="22282D"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="pt-BR" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>`
  + '<w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
  + '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
  + estilo('Heading1', 'heading 1', '<w:keepNext/><w:keepLines/><w:spacing w:before="0" w:after="120"/><w:outlineLvl w:val="0"/>', letra(28, '0F4C5C', true))
  + estilo('Heading2', 'heading 2', '<w:keepNext/><w:keepLines/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="1"/>', letra(24, '0F4C5C', true))
  + estilo('Heading3', 'heading 3', '<w:keepNext/><w:keepLines/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="2"/>', letra(22, '0F4C5C', true))
  + estilo('ListParagraph', 'List Paragraph', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="60"/>', '')
  + estilo('Nota', 'Nota', '<w:spacing w:before="80" w:after="80"/>', letra(18, '595F65')) + '</w:styles>';
const LISTA = `${CABECALHO}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="–"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="397" w:hanging="227"/></w:pPr><w:rPr>${FONTE}</w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
// sem a versão, o Word abre em "modo de compatibilidade"
const AJUSTES = `${CABECALHO}<w:settings ${W}><w:defaultTabStop w:val="708"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
const campo = (nome) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${nome} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const rodapeXml = (texto) => `${CABECALHO}<w:ftr ${W}><w:p><w:pPr><w:pStyle w:val="Nota"/><w:jc w:val="right"/></w:pPr>${trecho(texto ? `${texto} · Página ` : 'Página ')}${campo('PAGE')}${trecho(' de ')}${campo('NUMPAGES')}</w:p></w:ftr>`;

/**
 * Bytes do .docx.
 * @param {{ titulo: string, folhas: Folha[], rodape?: string, comprimir?: (bytes: Uint8Array) => Uint8Array, quando?: Date }} documento
 */
export function montarDocumento({ titulo, folhas, rodape = '', comprimir, quando = new Date() }) {
  const WORD = 'vnd.openxmlformats-officedocument.wordprocessingml', partes = [];
  const ligados = [['styles', 'styles.xml'], ['numbering', 'numbering.xml'], ['settings', 'settings.xml'], ['footer', 'footer1.xml']], RODAPE = 'rId4';
  /** O gráfico leva junto uma planilha com os números: é ela que abre em "Editar dados". @param {Grafico} g */
  const grafico = (g) => {
    const n = partes.length / 3 + 1, ate = g.meses.length + 1, aba = criarAba('Saldo', { colunas: [12, ...g.series.map(() => 16)] }).por('A1', 'Mês');
    g.series.forEach((s, i) => aba.por(`${'BCDE'[i]}1`, s.nome));
    g.meses.forEach((mes, l) => { aba.por(`A${l + 2}`, mes); g.series.forEach((s, i) => aba.por(`${'BCDE'[i]}${l + 2}`, s.valores[l], { fmt: '#,##0.0' })); });
    const xml = xmlDoGrafico(aba, { titulo: '', fmt: g.fmt, categorias: `A2:A${ate}`, series: g.series.map((s, i) => ({ nome: `${'BCDE'[i]}1`, valores: `${'BCDE'[i]}2:${'BCDE'[i]}${ate}`, cor: s.cor })) },
      { valoresNasColunas: true, fim: '<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData>' });
    partes.push({ nome: `word/charts/chart${n}.xml`, dados: xml, tipo: 'vnd.openxmlformats-officedocument.drawingml.chart' }, { nome: `word/charts/_rels/chart${n}.xml.rels`, dados: ligacoes(['package', `../embeddings/saldo${n}.xlsx`]) },
      { nome: `word/embeddings/saldo${n}.xlsx`, dados: zipar(montarLivro({ titulo: g.titulo, abas: [aba], quando }), { comprimir, quando }) });
    ligados.push(['chart', `charts/chart${n}.xml`]);
    return desenho(g.titulo, `rId${ligados.length}`, n);
  };
  const secao = ({ deitada }) => `<w:sectPr><w:footerReference w:type="default" r:id="${RODAPE}"/><w:type w:val="nextPage"/><w:pgSz w:w="${A4[deitada ? 1 : 0]}" w:h="${A4[deitada ? 0 : 1]}"${deitada ? ' w:orient="landscape"' : ''}/>`
    + `<w:pgMar w:top="${MARGEM}" w:right="${MARGEM}" w:bottom="${MARGEM}" w:left="${MARGEM}" w:header="567" w:footer="567" w:gutter="0"/><w:cols w:space="708"/></w:sectPr>`;
  const corpo = folhas.map((folha, f) => {
    // a quebra vai no último parágrafo: um parágrafo só para ela poderia sobrar numa folha em branco
    const blocos = folha.blocos.at(-1)?.tipo === 'tabela' || folha.blocos.at(-1)?.tipo === 'grafico' ? [...folha.blocos, { tipo: 'texto', texto: '' }] : folha.blocos, quebra = f < folhas.length - 1 ? secao(folha) : '';
    return blocos.map((b, i) => (b.tipo === 'tabela' ? tabela(b) + (blocos[i + 1]?.tipo === 'tabela' ? ENTRE_TABELAS : '') : b.tipo === 'grafico' ? grafico(b) : paragrafo(b, i === blocos.length - 1 ? quebra : ''))).join('');
  }).join('');
  const dados = `${CABECALHO}<w:document ${W} xmlns:r="${REL}" xmlns:wp="${NS}/drawingml/2006/wordprocessingDrawing" xmlns:a="${NS}/drawingml/2006/main" xmlns:c="${NS}/drawingml/2006/chart"><w:body>${corpo}${secao(folhas.at(-1))}</w:body></w:document>`;
  return zipar(arquivoDoOffice({
    titulo, quando, principal: 'word/document.xml', extensoes: { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    partes: [
      { nome: 'word/document.xml', dados, tipo: `${WORD}.document.main` }, { nome: 'word/_rels/document.xml.rels', dados: ligacoes(...ligados) }, { nome: 'word/styles.xml', dados: ESTILOS, tipo: `${WORD}.styles` },
      { nome: 'word/numbering.xml', dados: LISTA, tipo: `${WORD}.numbering` }, { nome: 'word/settings.xml', dados: AJUSTES, tipo: `${WORD}.settings` }, { nome: 'word/footer1.xml', dados: rodapeXml(rodape), tipo: `${WORD}.footer` }, ...partes,
    ],
  }), { comprimir, quando });
}
