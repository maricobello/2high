// .zip na memória e os nomes do que vai nele. O nome sai em UTF-8: a biblioteca de Excel grava o nome em 7 bits ("São João" vira "Sco Joco").

const TABELA = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes) {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = TABELA[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c;
}
/** Números em sequência, do byte menor para o maior: [valor, quantos bytes]. */
function campos(...lista) {
  const b = new Uint8Array(lista.reduce((s, [, n]) => s + n, 0));
  let i = 0;
  for (const [v, n] of lista) for (let k = 0; k < n; k++) b[i++] = v >>> (8 * k);
  return b;
}

/**
 * @param {{ nome: string, dados: string | Uint8Array }[]} arquivos `nome` pode ter pastas ("Planilhas/LIGHT/Usina.xlsx")
 * @param {{ comprimir?: (bytes: Uint8Array) => Uint8Array, quando?: Date }} [opcoes] `comprimir` = deflate sem cabeçalho
 */
export function zipar(arquivos, { comprimir, quando = new Date() } = {}) {
  const hora = (quando.getHours() << 11) | (quando.getMinutes() << 5) | (quando.getSeconds() >> 1);
  const data = ((quando.getFullYear() - 1980) << 9) | ((quando.getMonth() + 1) << 5) | quando.getDate();
  const utf8 = new TextEncoder(), partes = [], indice = [];
  let posicao = 0;
  for (const { nome, dados } of arquivos) {
    const inteiro = typeof dados === 'string' ? utf8.encode(dados) : dados, menor = comprimir?.(inteiro);
    const conteudo = menor && menor.length < inteiro.length ? menor : inteiro, titulo = utf8.encode(nome);
    const ficha = [[20, 2], [0x0800, 2], [conteudo === inteiro ? 0 : 8, 2], [hora, 2], [data, 2], [crc32(inteiro), 4], [conteudo.length, 4], [inteiro.length, 4], [titulo.length, 2], [0, 2]];
    const cabecalho = campos([0x04034b50, 4], ...ficha);
    partes.push(cabecalho, titulo, conteudo);
    indice.push(campos([0x02014b50, 4], [20, 2], ...ficha, [0, 2], [0, 2], [0, 2], [0, 4], [posicao, 4]), titulo);
    posicao += cabecalho.length + titulo.length + conteudo.length;
  }
  const tamanhoIndice = indice.reduce((s, b) => s + b.length, 0);
  const fim = campos([0x06054b50, 4], [0, 2], [0, 2], [arquivos.length, 2], [arquivos.length, 2], [tamanhoIndice, 4], [posicao, 4], [0, 2]);
  const zip = new Uint8Array(posicao + tamanhoIndice + fim.length);
  let i = 0;
  for (const b of [...partes, ...indice, fim]) { zip.set(b, i); i += b.length; }
  return zip;
}

/** Nome que o Windows aceita, com acento. `usados` = nomes já dados na mesma pasta: repetido ganha "(2)".
 *  @param {string} nome @param {string} [reserva] nome para quando não sobra nada @param {Set<string>} [usados] */
export function nomeDeArquivo(nome, reserva = 'arquivo', usados) {
  const semSobra = (s) => s.replace(/^\s+|[\s.]+$/g, '');
  let base = semSobra(Array.from(semSobra(String(nome ?? '').replace(/[<>:"/\\|?*\u0000-\u001f\s]+/g, ' '))).slice(0, 80).join('')) || reserva;
  base = base.replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '$1_');
  if (!usados) return base;
  let livre = base;
  for (let k = 2; usados.has(livre.toLowerCase()); k++) livre = `${base} (${k})`;
  usados.add(livre.toLowerCase());
  return livre;
}

/** Pasta (concessão) e nome da planilha de cada usina no pacote. Nome repetido na mesma pasta ganha "(2)".
 *  @returns {Map<string, { pasta: string, arquivo: string }>} */
export function arquivosDasUsinas(res) {
  const pastas = new Map();
  return new Map(res.usinas.map((u) => {
    const pasta = nomeDeArquivo(u.distribuidora, 'Sem distribuidora'), usados = pastas.get(pasta.toLowerCase()) || new Set();
    pastas.set(pasta.toLowerCase(), usados);
    return [u.id, { pasta, arquivo: `${nomeDeArquivo(u.nome, 'Usina', usados)} - rateio ${res.competencia}.xlsx` }];
  }));
}
