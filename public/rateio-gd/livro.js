// Livro do Excel com o que a biblioteca de leitura não grava: estilo, painel congelado, lista de opções, impressão e gráfico.
// Só monta as partes do arquivo, na memória; quem junta é o zip.js.

/**
 * @typedef {{ negrito?: boolean, italico?: boolean, tam?: number, cor?: string, fundo?: string, borda?: string, fmt?: string, h?: string, v?: string, quebra?: boolean, recuo?: number }} Estilo
 *   cores em hexadecimal, sem "#"; `fmt` = formato do número, com ponto decimal ("0.00%"); `h` e `v` = alinhamento
 * @typedef {string | number | null | undefined | { f: string, v: string | number }} Valor `f` = fórmula sem o "=", `v` = resultado
 * @typedef {{ de: string, ate: string, titulo: string, categorias: string, series: { nome: string, valores: string, cor: string }[], fmt?: string }} Grafico `fmt` = formato dos números do eixo
 * @typedef {{ colunas?: number[], congelar?: string, filtro?: string, semBotao?: string[], opcoes?: { faixa: string, lista: string[] }[], regras?: { faixa: string, formula: string, estilo: Estilo }[],
 *   textoNumerico?: string, repetir?: string, rodape?: string, grade?: boolean, zoom?: number, umaPagina?: boolean, grafico?: Grafico }} Opcoes
 */
const NS = 'http://schemas.openxmlformats.org', REL = `${NS}/officeDocument/2006/relationships`;
const CABECALHO = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const noTexto = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const noAtributo = (s) => noTexto(s).replace(/"/g, '&quot;');
const letra = (n) => (n > 26 ? letra(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));
/** "C3" → { c: 3, l: 3 } */
const lugar = (ref) => {
  const [, col, lin] = /^([A-Z]+)(\d+)$/.exec(ref);
  return { c: [...col].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0), l: +lin };
};
function* lugares(faixa) {
  const [de, ate = de] = faixa.split(':').map(lugar);
  for (let l = de.l; l <= ate.l; l++) for (let c = de.c; c <= ate.c; c++) yield { c, l };
}
const fixa = (faixa) => faixa.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2');
const daAba = (nome, faixa) => `'${nome.replace(/'/g, "''")}'!${faixa}`;

/** Uma aba. `por("A1", valor, estilo)`, `faixa("A1:D1", valor, estilo)` (mescla) e `altura(linha, pontos)` devolvem a própria aba.
 *  @param {string} nome @param {Opcoes} [opcoes] */
export function criarAba(nome, opcoes = {}) {
  /** @type {Map<number, Map<number, { v?: string | number, f?: string, s?: Estilo }>>} */
  const linhas = new Map();
  const aba = {
    nome, opcoes, linhas,
    /** @type {string[]} */ mescladas: [],
    /** @type {Map<number, number>} */ alturas: new Map(),
    /** @param {string} ref @param {Valor} [valor] @param {Estilo} [estilo] */
    por(ref, valor, estilo) {
      const { c, l } = lugar(ref), comFormula = valor !== null && typeof valor === 'object';
      const v = comFormula ? valor.v : valor;
      if (!linhas.has(l)) linhas.set(l, new Map());
      linhas.get(l).set(c, { v: typeof v === 'number' && !Number.isFinite(v) ? undefined : v ?? undefined, f: comFormula ? valor.f : undefined, s: estilo });
      return aba;
    },
    /** @param {string} faixa @param {Valor} [valor] @param {Estilo} [estilo] */
    faixa(faixa, valor, estilo) {
      for (const { c, l } of lugares(faixa)) aba.por(letra(c) + l, null, estilo);
      aba.mescladas.push(faixa);
      return aba.por(faixa.split(':')[0], valor, estilo);
    },
    /** @param {number} linha @param {number} pontos */
    altura(linha, pontos) { aba.alturas.set(linha, pontos); return aba; },
  };
  return aba;
}

/** Junta os estilos iguais: a célula guarda só o número do estilo. */
function criarEstilos() {
  const lista = (...inicio) => Object.assign((x) => { const i = inicio.indexOf(x); return i < 0 ? inicio.push(x) - 1 : i; }, { itens: inicio });
  const fonte = lista('<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>');
  const fundo = lista('<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>');
  const borda = lista('<border><left/><right/><top/><bottom/><diagonal/></border>');
  const formato = lista(), xf = lista('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'), dxf = lista();
  const cor = (c) => `<color rgb="FF${c}"/>`, prontos = new Map(), vistos = new Map();
  const letraDe = (e) => `${e.negrito ? '<b/>' : ''}${e.italico ? '<i/>' : ''}`;
  return {
    /** @param {Estilo} [e] */
    numero(e) {
      if (!e) return 0;
      if (vistos.has(e)) return vistos.get(e);
      const chave = JSON.stringify(e);
      if (!prontos.has(chave)) {
        const f = fonte(`<font>${letraDe(e)}<sz val="${e.tam || 11}"/>${e.cor ? cor(e.cor) : ''}<name val="Calibri"/><family val="2"/></font>`);
        const p = e.fundo ? fundo(`<fill><patternFill patternType="solid"><fgColor rgb="FF${e.fundo}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
        const b = e.borda ? borda(`<border>${['left', 'right', 'top', 'bottom'].map((x) => `<${x} style="thin">${cor(e.borda)}</${x}>`).join('')}<diagonal/></border>`) : 0;
        const al = [e.h && `horizontal="${e.h}"`, e.v && `vertical="${e.v}"`, e.quebra && 'wrapText="1"', e.recuo && `indent="${e.recuo}"`].filter(Boolean).join(' ');
        prontos.set(chave, xf(`<xf numFmtId="${e.fmt ? 164 + formato(e.fmt) : 0}" fontId="${f}" fillId="${p}" borderId="${b}" xfId="0"${e.fmt ? ' applyNumberFormat="1"' : ''} applyFont="1"${p ? ' applyFill="1"' : ''}${b ? ' applyBorder="1"' : ''}${al ? ` applyAlignment="1"><alignment ${al}/></xf>` : '/>'}`));
      }
      vistos.set(e, prontos.get(chave));
      return prontos.get(chave);
    },
    /** Estilo de uma regra: só muda o que ela diz. @param {Estilo} e */
    regra: (e) => dxf(`<dxf>${e.cor || e.negrito || e.italico ? `<font>${letraDe(e)}${e.cor ? cor(e.cor) : ''}</font>` : ''}${e.fundo ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${e.fundo}"/><bgColor rgb="FF${e.fundo}"/></patternFill></fill>` : ''}</dxf>`),
    xml: () => `${CABECALHO}<styleSheet xmlns="${NS}/spreadsheetml/2006/main">${formato.itens.length ? `<numFmts count="${formato.itens.length}">${formato.itens.map((c, i) => `<numFmt numFmtId="${164 + i}" formatCode="${noAtributo(c)}"/>`).join('')}</numFmts>` : ''}`
      + `<fonts count="${fonte.itens.length}">${fonte.itens.join('')}</fonts><fills count="${fundo.itens.length}">${fundo.itens.join('')}</fills><borders count="${borda.itens.length}">${borda.itens.join('')}</borders>`
      + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xf.itens.length}">${xf.itens.join('')}</cellXfs>`
      + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="${dxf.itens.length}">${dxf.itens.join('')}</dxfs></styleSheet>`,
  };
}

/** Textos do livro, cada um guardado uma vez. "_x0041_" escrito por alguém não pode virar "A": o Excel lê isso como código. */
function criarTextos() {
  const ordem = new Map();
  let usos = 0;
  return {
    numero(s) { usos++; if (!ordem.has(s)) ordem.set(s, ordem.size); return ordem.get(s); },
    xml: () => `${CABECALHO}<sst xmlns="${NS}/spreadsheetml/2006/main" count="${usos}" uniqueCount="${ordem.size}">${[...ordem.keys()].map((s) => `<si><t${/^\s|\s$|\s\s|[\n\t]/.test(s) ? ' xml:space="preserve"' : ''}>${noTexto(s.replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_'))}</t></si>`).join('')}</sst>`,
  };
}

function xmlDaCelula(ref, { v, f, s }, estilos, textos) {
  const inicio = `<c r="${ref}"${s ? ` s="${estilos.numero(s)}"` : ''}`;
  if (f !== undefined) return `${inicio}${typeof v === 'string' ? ' t="str"' : ''}><f>${noTexto(f)}</f>${v === undefined ? '' : `<v>${noTexto(v)}</v>`}</c>`;
  if (v === undefined) return `${inicio}/>`;
  return typeof v === 'number' ? `${inicio}><v>${v}</v></c>` : `${inicio} t="s"><v>${textos.numero(String(v))}</v></c>`;
}

function xmlDaAba(aba, primeira, estilos, textos) {
  const o = aba.opcoes, ordem = [...new Set([...aba.linhas.keys(), ...aba.alturas.keys()])].sort((a, b) => a - b);
  let ultimaColuna = 1;
  const dados = ordem.map((l) => {
    const cels = [...(aba.linhas.get(l) || [])].sort(([a], [b]) => a - b), alt = aba.alturas.get(l);
    if (cels.length) ultimaColuna = Math.max(ultimaColuna, cels.at(-1)[0]);
    return `<row r="${l}"${alt ? ` ht="${alt}" customHeight="1"` : ''}>${cels.map(([c, cel]) => xmlDaCelula(letra(c) + l, cel, estilos, textos)).join('')}</row>`;
  }).join('');
  let painel = '';
  if (o.congelar) {
    const { c, l } = lugar(o.congelar), ativo = c > 1 && l > 1 ? 'bottomRight' : l > 1 ? 'bottomLeft' : 'topRight';
    painel = `<pane${c > 1 ? ` xSplit="${c - 1}"` : ''}${l > 1 ? ` ySplit="${l - 1}"` : ''} topLeftCell="${o.congelar}" activePane="${ativo}" state="frozen"/>${ativo === 'bottomRight' ? '<selection pane="topRight"/><selection pane="bottomLeft"/>' : ''}<selection pane="${ativo}" activeCell="${o.congelar}" sqref="${o.congelar}"/>`;
  }
  const visao = `<sheetView${o.grade === false ? ' showGridLines="0"' : ''}${primeira ? ' tabSelected="1"' : ''}${o.zoom ? ` zoomScale="${o.zoom}" zoomScaleNormal="${o.zoom}"` : ''} workbookViewId="0"${painel ? `>${painel}</sheetView>` : '/>'}`;
  const filtro = o.filtro ? `<autoFilter ref="${o.filtro}"${o.semBotao?.length ? `>${o.semBotao.map((c) => `<filterColumn colId="${lugar(`${c}1`).c - lugar(o.filtro.split(':')[0]).c}" hiddenButton="1"/>`).join('')}</autoFilter>` : '/>'}` : '';
  // a ordem dos blocos é a do formato: fora dela o Excel diz que o arquivo está danificado
  return `${CABECALHO}<worksheet xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${REL}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${letra(ultimaColuna)}${ordem.at(-1) || 1}"/>`
    + `<sheetViews>${visao}</sheetViews><sheetFormatPr defaultRowHeight="15"/>`
    + (o.colunas?.length ? `<cols>${o.colunas.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '')
    + `<sheetData>${dados}</sheetData>${filtro}`
    + (aba.mescladas.length ? `<mergeCells count="${aba.mescladas.length}">${aba.mescladas.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
    + (o.regras || []).map((r, i) => `<conditionalFormatting sqref="${r.faixa}"><cfRule type="expression" dxfId="${estilos.regra(r.estilo)}" priority="${i + 1}"><formula>${noTexto(r.formula)}</formula></cfRule></conditionalFormatting>`).join('')
    + (o.opcoes?.length ? `<dataValidations count="${o.opcoes.length}">${o.opcoes.map((x) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${x.faixa}"><formula1>"${noTexto(x.lista.join(','))}"</formula1></dataValidation>`).join('')}</dataValidations>` : '')
    + `<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="${o.umaPagina ? 1 : 0}"/>`
    + `<headerFooter><oddFooter>${noTexto(`&L${(o.rodape || '').replace(/&/g, '&&')}&RPágina &P de &N`)}</oddFooter></headerFooter>`
    + (o.textoNumerico ? `<ignoredErrors><ignoredError sqref="${o.textoNumerico}" numberStoredAsText="1"/></ignoredErrors>` : '')
    + `${o.grafico ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

const ligacoes = (...rels) => `${CABECALHO}<Relationships xmlns="${NS}/package/2006/relationships">${rels.map(([tipo, alvo], i) => `<Relationship Id="rId${i + 1}" Type="${tipo.startsWith('http') ? tipo : `${REL}/${tipo}`}" Target="${alvo}"/>`).join('')}</Relationships>`;

/** Colunas agrupadas ligadas às células da própria aba, com os valores guardados para quem não recalcula. */
function xmlDoGrafico(aba) {
  const g = aba.opcoes.grafico, valor = ({ c, l }) => aba.linhas.get(l)?.get(c)?.v ?? '';
  const pontos = (faixa) => { const p = [...lugares(faixa)].map(valor); return `<c:ptCount val="${p.length}"/>${p.map((x, i) => `<c:pt idx="${i}"><c:v>${noTexto(x)}</c:v></c:pt>`).join('')}`; };
  const texto = (faixa) => `<c:strRef><c:f>${noTexto(daAba(aba.nome, fixa(faixa)))}</c:f><c:strCache>${pontos(faixa)}</c:strCache></c:strRef>`;
  const letras = (tam, cor, negrito = 0) => `<a:defRPr sz="${tam}" b="${negrito}"><a:solidFill><a:srgbClr val="${cor}"/></a:solidFill></a:defRPr>`;
  const eixoTexto = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${letras(900, '595F65')}</a:pPr><a:endParaRPr lang="pt-BR"/></a:p></c:txPr>`;
  const linha = (cor) => `<c:spPr><a:ln w="9525">${cor ? `<a:solidFill><a:srgbClr val="${cor}"/></a:solidFill>` : '<a:noFill/>'}</a:ln></c:spPr>`;
  return `${CABECALHO}<c:chartSpace xmlns:c="${NS}/drawingml/2006/chart" xmlns:a="${NS}/drawingml/2006/main" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart>`
    + `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${letras(1100, '22282D', 1)}</a:pPr><a:r><a:rPr lang="pt-BR" sz="1100" b="1"><a:solidFill><a:srgbClr val="22282D"/></a:solidFill></a:rPr><a:t>${noTexto(g.titulo)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    + '<c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>'
    + g.series.map((s, i) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx>${texto(s.nome)}</c:tx><c:spPr><a:solidFill><a:srgbClr val="${s.cor}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/><c:cat>${texto(g.categorias)}</c:cat>`
      + `<c:val><c:numRef><c:f>${noTexto(daAba(aba.nome, fixa(s.valores)))}</c:f><c:numCache><c:formatCode>General</c:formatCode>${pontos(s.valores)}</c:numCache></c:numRef></c:val></c:ser>`).join('')
    + '<c:gapWidth val="70"/><c:overlap val="-6"/><c:axId val="1001"/><c:axId val="1002"/></c:barChart>'
    + `<c:catAx><c:axId val="1001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>${linha('B4BBC1')}${eixoTexto}<c:crossAx val="1002"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="1"/></c:catAx>`
    + `<c:valAx><c:axId val="1002"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines>${linha('E3E7EA')}</c:majorGridlines><c:numFmt formatCode="${noAtributo(g.fmt || '#,##0')}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${linha()}${eixoTexto}<c:crossAx val="1001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`
    + `</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/>${eixoTexto}</c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="D9DEE2"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
}
function xmlDoDesenho({ de, ate, titulo }) {
  const a = lugar(de), b = lugar(ate), canto = (t, c, l) => `<xdr:${t}><xdr:col>${c}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${l}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${t}>`;
  return `${CABECALHO}<xdr:wsDr xmlns:xdr="${NS}/drawingml/2006/spreadsheetDrawing" xmlns:a="${NS}/drawingml/2006/main"><xdr:twoCellAnchor>${canto('from', a.c - 1, a.l - 1)}${canto('to', b.c, b.l)}`
    + `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Gráfico" descr="${noAtributo(titulo)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>`
    + `<a:graphic><a:graphicData uri="${NS}/drawingml/2006/chart"><c:chart xmlns:c="${NS}/drawingml/2006/chart" xmlns:r="${REL}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
}

/** Partes do arquivo .xlsx, para o `zipar`. A primeira aba é a que abre.
 *  @param {{ titulo: string, abas: ReturnType<typeof criarAba>[], quando?: Date }} livro @returns {{ nome: string, dados: string }[]} */
export function montarLivro({ titulo, abas, quando = new Date() }) {
  const estilos = criarEstilos(), textos = criarTextos(), partes = [], tipos = [];
  const parte = (nome, dados, tipo) => { partes.push({ nome, dados }); if (tipo) tipos.push(`<Override PartName="/${nome}" ContentType="application/${tipo}+xml"/>`); };
  const EXCEL = 'vnd.openxmlformats-officedocument.spreadsheetml', DESENHO = 'vnd.openxmlformats-officedocument.drawing';
  let graficos = 0;
  abas.forEach((aba, i) => {
    parte(`xl/worksheets/sheet${i + 1}.xml`, xmlDaAba(aba, i === 0, estilos, textos), `${EXCEL}.worksheet`);
    if (!aba.opcoes.grafico) return;
    graficos++;
    parte(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, ligacoes(['drawing', `../drawings/drawing${graficos}.xml`]));
    parte(`xl/drawings/drawing${graficos}.xml`, xmlDoDesenho(aba.opcoes.grafico), DESENHO);
    parte(`xl/drawings/_rels/drawing${graficos}.xml.rels`, ligacoes(['chart', `../charts/chart${graficos}.xml`]));
    parte(`xl/charts/chart${graficos}.xml`, xmlDoGrafico(aba), `${DESENHO.replace('.drawing', '.drawingml')}.chart`);
  });
  const nomes = abas.flatMap((a, i) => [
    a.opcoes.filtro && `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${noTexto(daAba(a.nome, fixa(a.opcoes.filtro)))}</definedName>`,
    a.opcoes.repetir && `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${noTexto(daAba(a.nome, a.opcoes.repetir.replace(/\d+/g, '$$$&')))}</definedName>`,
  ]).filter(Boolean);
  parte('xl/workbook.xml', `${CABECALHO}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${REL}"><workbookPr/><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="15000"/></bookViews>`
    + `<sheets>${abas.map((a, i) => `<sheet name="${noAtributo(a.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${nomes.length ? `<definedNames>${nomes.join('')}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`, `${EXCEL}.sheet.main`);
  parte('xl/_rels/workbook.xml.rels', ligacoes(...abas.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml'], ['sharedStrings', 'sharedStrings.xml']));
  parte('xl/styles.xml', estilos.xml(), `${EXCEL}.styles`);
  parte('xl/sharedStrings.xml', textos.xml(), `${EXCEL}.sharedStrings`);
  const hora = `${quando.toISOString().slice(0, 19)}Z`;
  parte('docProps/core.xml', `${CABECALHO}<cp:coreProperties xmlns:cp="${NS}/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
    + `<dc:title>${noTexto(titulo)}</dc:title><dc:creator>AFERI</dc:creator><cp:lastModifiedBy>AFERI</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${hora}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${hora}</dcterms:modified></cp:coreProperties>`, 'vnd.openxmlformats-package.core-properties');
  parte('docProps/app.xml', `${CABECALHO}<Properties xmlns="${NS}/officeDocument/2006/extended-properties"><Application>AFERI</Application></Properties>`, 'vnd.openxmlformats-officedocument.extended-properties');
  // o índice dos tipos vem na frente: é por ele que os programas reconhecem o arquivo
  return [
    { nome: '[Content_Types].xml', dados: `${CABECALHO}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${tipos.join('')}</Types>` },
    { nome: '_rels/.rels', dados: ligacoes(['officeDocument', 'xl/workbook.xml'], [`${NS}/package/2006/relationships/metadata/core-properties`, 'docProps/core.xml'], ['extended-properties', 'docProps/app.xml']) },
    ...partes,
  ];
}
