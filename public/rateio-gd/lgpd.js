// Auditor LGPD da importação: acha dado de pessoa natural na planilha, que sai antes do cálculo e da tela.
// Módulo puro, sem tela e sem rede. A LGPD protege pessoa natural (art. 5º, I): dado só de empresa (CNPJ) fica fora dela.
// CPF, CNPJ, e-mail e telefone têm formato certo; nome de pessoa é por listas (nomes.js) e pode errar para os dois lados.
import { LUGARES, NOMES, SOBRENOMES } from './nomes.js';
import { semAcento } from './texto.js';

const conjunto = (s) => new Set(s.trim().split(/\s+/));

// ---------------------------------------------------------------- documentos
/** Os dois dígitos verificadores: módulo 11, pesos de 2 até `teto` da direita para a esquerda, recomeçando no 2.
 *  Letra vale o código ASCII menos 48, a regra do CNPJ alfanumérico. */
function verificadores(base, teto) {
  const v = [...base].map((c) => c.charCodeAt(0) - 48);
  for (let k = 0; k < 2; k++) {
    const r = v.reduceRight((s, x, i) => s + x * (2 + ((v.length - 1 - i) % (teto - 1))), 0) % 11;
    v.push(r < 2 ? 0 : 11 - r);
  }
  return v.slice(-2).join('');
}
const caracteres = (v) => String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const repetido = (d) => /^(.)\1*$/.test(d);
export function cpfValido(v) {
  const d = caracteres(v);
  return /^\d{11}$/.test(d) && !repetido(d) && verificadores(d.slice(0, 9), 11) === d.slice(9);
}
export function cnpjValido(v) {
  const d = caracteres(v);
  return /^[0-9A-Z]{12}\d\d$/.test(d) && !repetido(d) && verificadores(d.slice(0, 12), 9) === d.slice(12);
}
const CPF_ESCRITO = /(?<![\d.])\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g;
const CPF_MASCARADO = /\*{3}\.?\d{3}\.?\d{3}-?\*{2}/;
const CNPJ_ESCRITO = /[0-9A-Z]{2}\.?[0-9A-Z]{3}\.?[0-9A-Z]{3}\/[0-9A-Z]{4}-?\d{2}(?!\d)|(?<!\d)\d{14}(?!\d)/gi;
/** Célula de coluna de titular: { tipo: 'cnpj', raiz }, { tipo: 'cpf' } ou null. Aceita texto em volta; com os dois na
 *  mesma célula, o titular é a empresa. Dígito errado não muda o tipo: vale o formato. */
export function documento(v) {
  const t = String(v ?? '').trim(), d = caracteres(t);
  const achados = (regra) => (t.match(regra) || []).map(caracteres).filter((x) => !repetido(x));
  const cnpjs = achados(CNPJ_ESCRITO), cpfComZeros = (x) => x.startsWith('000') && cpfValido(x.slice(3)); // sistema que completa até 14
  const cnpj = cnpjs.find(cnpjValido) ?? cnpjs.find((x) => /^\d+$/.test(x) && !cpfComZeros(x));
  if (cnpj) return { tipo: 'cnpj', raiz: cnpj.slice(0, 8) };
  if (cnpjs.some(cpfComZeros) || CPF_MASCARADO.test(t) || achados(CPF_ESCRITO).length || achados(/(?<!\d)\d{9}-?\d{2}(?!\d)/g).some(cpfValido)) return { tipo: 'cpf' };
  // a célula é só o documento: guardado como número, o Excel come os zeros da esquerda
  if (/^\d{9,11}$/.test(d) && cpfValido(d.padStart(11, '0'))) return { tipo: 'cpf' };
  if (d.length > 8 && cnpjValido(d.padStart(14, '0'))) return { tipo: 'cnpj', raiz: d.padStart(14, '0').slice(0, 8) };
  if (/^\d[\d.]{4,9}$/.test(t) && d.length <= 8) return { tipo: 'cnpj', raiz: d.padStart(8, '0') };
  return /^(?=.*\d)[0-9A-Z]{8}$/.test(t) ? { tipo: 'cnpj', raiz: t } : null; // raiz do CNPJ alfanumérico
}

// ---------------------------------------------------------------- nome de pessoa
const LIGACAO = conjunto('a e o da de do das dos di du del della la von van y');
const FINAL = conjunto('filho filha neto neta junior jr sobrinho segundo');
const TRATAMENTO = conjunto('sr sra srta senhor senhora dr dra prof profa espolio');
/** Palavras de lugar, loja, instituição ou homenagem: o nome junto delas é da rua, da escola… e não de uma pessoa. */
const DE_LUGAR = conjunto(`
r rua av aven avenida al alameda tv trav travessa pc pca praca largo lgo ladeira beco viela via estr estrada rod rodovia br km viaduto ponte tunel trevo rotatoria
loja lojas lj quiosque shopping shop galeria mercado supermercado supermercados hipermercado atacado atacadao feira farmacia drogaria padaria bar restaurante lanchonete hotel motel pousada posto banco agencia ag
escola colegio creche universidade faculdade instituto hospital clinica maternidade upa ubs laboratorio igreja paroquia capela catedral mosteiro convento cemiterio santuario
bairro vila vl jardim jd parque pq conjunto conj cj residencial res cond condominio ed edif edificio predio torre bloco bl loteamento lot chacara chac sitio fazenda faz granja haras assentamento comunidade morro favela
erb bts site antena estacao est sub se subestacao ufv usina solar cgh pch terminal term porto aeroporto rodoviaria metro trem cptm
serra praia ilha lagoa lago rio cachoeira barra cidade municipio mun prefeitura pref camara forum tribunal secretaria ginasio estadio arena clube teatro museu biblioteca associacao assoc cooperativa coop sindicato fundacao
centro central matriz filial zona norte sul leste oeste novo nova velho velha alto alta baixo baixa ii iii iv
governador gov presidente pres prefeito senador sen deputado dep vereador ministro min marechal mal general gen coronel cel major maj capitao cap tenente ten almirante alm brigadeiro brig sargento sgt cabo soldado
engenheiro eng arquiteto padre pe frei freira irma irmao irmaos madre monsenhor mons conego dom papa bispo sao santo santa sta sto nossa visconde barao baronesa conde condessa duque duquesa marques princesa principe imperador imperatriz rei rainha`);
/** Razão social: no titular, estas palavras dizem que é empresa. */
const DE_EMPRESA = conjunto(`ltda sa me epp eireli cia companhia comercio comercial industria industrial servicos empresa empreendimentos negocios investimentos grupo holding participacoes consorcio sociedade associados
energia telecom telecomunicacoes celular transportes logistica construtora construcoes engenharia incorporadora imobiliaria administradora distribuidora tecnologia sistemas alimentos moveis materiais modas confeccoes veiculos representacoes agropecuaria magazine store
eletro presentes calcados tecidos papelaria otica joias joalheria perfumaria cosmeticos esportes autopecas pecas informatica celulares utilidades variedades artigos produtos equipamentos maquinas ferragens tintas embalagens
grafica editora turismo viagens seguros corretora contabilidade advogados advocacia consultoria assessoria eventos academia escritorio veterinaria odontologia`);
/** Rótulos de contato: o nome próprio que vem depois é de pessoa, mesmo sozinho. */
const ROTULO = /\b(?:contato|resp|responsavel|falar c(?:om)?|tratar c(?:om)?|ver c(?:om)?|a c|aos cuidados de|sra?|srta|inquilin[oa]|locatari[oa]|locador|locadora|prop|proprietari[oa]|moradora?|sindic[oa]|zeladora?|caseir[oa]|porteir[oa]) (?:(?:o|a|de|do|da|sr|sra) )*([a-z]+)/g;

/** Terminações de nome próprio brasileiro que a lista não alcança ("Dernevaldo", "Enilson", "Lucimar"). */
const TERMINACAO = /^[a-z]{2,}(?:aldo|ildo|lson|erson|dson|lton|[ei]mar|ilene|neide)$/;

const palavras = (texto) => semAcento(texto).split(' ').filter((x) => x && !/^\d/.test(x));
const ehNome = (x) => NOMES.has(x) || TERMINACAO.test(x);
const ehSobrenome = (x) => SOBRENOMES.has(x) || FINAL.has(x);
/** Sem tratamento nem ligação no começo: "Sr. João Souza", "Espólio de João Souza". */
const semTratamento = (p) => p.slice(Math.max(0, p.findIndex((x) => !TRATAMENTO.has(x) && !LIGACAO.has(x))));
/** Partes do nome: sem ligação (da, de) nem inicial. */
const partes = (p) => p.filter((x) => !LIGACAO.has(x) && x.length > 1);

/** Trecho que é um nome inteiro: "Maria Canário da Silva" (o do meio pode ser desconhecido), "João Souza".
 *  Com só duas partes, vale quando é a célula toda: junto de outra coisa costuma ser lugar. */
function nomeInteiro(p, celulaToda) {
  const n = partes(p);
  if (!ehNome(p[0]) || n.length < 2 || n.length > 7 || p.some((x) => DE_LUGAR.has(x) && !ehSobrenome(x))) return false;
  return n.length > 2 ? ehSobrenome(n.at(-1)) || ehNome(n[1]) : celulaToda && ehSobrenome(n[1]);
}
/** Nome no meio de um trecho ("casa da Maria Souza Santos"): três partes conhecidas seguidas, sem palavra de lugar antes. */
function nomeNoMeio(p) {
  for (let i = 1; i < p.length && !DE_LUGAR.has(p[i - 1]); i++) {
    if (!ehNome(p[i])) continue;
    let j = i + 1;
    while (j < p.length && (LIGACAO.has(p[j]) || p[j].length === 1 || ehNome(p[j]) || ehSobrenome(p[j]))) j++;
    const n = partes(p.slice(i, j));
    if (n.length > 2 && n.slice(1).some(ehSobrenome) && !LUGARES.has(p.slice(i, j).join(' '))) return true;
  }
  return false;
}
/** "SOUZA, João Carlos": o sobrenome na frente, com vírgula. */
function nomeInvertido(texto) {
  const lados = String(texto).split(',').map(palavras);
  return lados.some((nome, i) => {
    const antes = lados[i - 1] ?? [], depois = semTratamento(nome);
    return partes(antes).length > 0 && ![antes, depois].some((p) => LUGARES.has(p.join(' '))) && nomeInteiro([...depois, ...antes], true);
  });
}
/** Texto livre (apelido, nome da usina, cliente) que parece nome de pessoa. */
function pareceNome(texto) {
  for (const m of semAcento(texto).matchAll(ROTULO)) if (ehNome(m[1])) return true;
  if (nomeInvertido(texto)) return true;
  const trechos = String(texto).split(/\s[-–—]\s|[–—:;,/()|]/).map((t) => palavras(t)).filter((p) => p.length);
  return trechos.some((p) => {
    const nome = semTratamento(p);
    return !LUGARES.has(nome.join(' ')) && (nomeInteiro(nome, trechos.length === 1) || nomeNoMeio(p));
  });
}
/** Coluna de titular: nome próprio seguido de qualquer sobrenome é pessoa, a não ser que a razão social diga que é empresa. */
export function titularPessoa(texto) {
  const t = String(texto ?? '').replace(/\bS[.\/ ]?\s?A\b\.?/g, 'SA'), p = semTratamento(palavras(t));
  return ((partes(p).length > 1 && ehNome(p[0])) || nomeInvertido(t)) && !p.some((x) => DE_EMPRESA.has(x) || DE_LUGAR.has(x));
}

// ---------------------------------------------------------------- texto e título
const CPF_ROTULADO = /\bcpf\b\D{0,20}\d{3}\D?\d{3}\D?\d{3}\D?\d{2}(?!\d)/i;
/** Onze dígitos com algum separador ("000000000-00"): é CPF quando o dígito fecha. */
const CPF_SEPARADO = /(?<!\d[.\s/-]?)(?!\d{11})\d{3}[.\s-]?\d{3}[.\s-]?\d{3}[.\s/-]?\d{2}(?![.\s/-]?\d)/g;
const OUTRO_DOCUMENTO = /\b(?:rg|cnh|identidade)\b\D{0,12}\d(?:[.\s-]?\d){6,}/i;
const EMAIL = /[^\s@]@[^\s@]{2,}/;
const DDD = '(?:1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])';
const TELEFONE = new RegExp([
  String.raw`\(0?\d{2}\)\s*(?:9[.\s-]?)?\d{4}[.\s-]?\d{4}(?!\d)`, // (DD) 9 0000-0000
  String.raw`\+55\D{0,2}\d{2}\D{0,2}9?[.\s-]?\d{4}[.\s-]?\d{4}(?!\d)`,
  String.raw`(?<![\d.-])0?${DDD}[.\s-]9[.\s-]?\d{4}[.\s-]?\d{4}(?![.-]?\d)`, // DD 90000 0000
  String.raw`(?<![\d.-])0?${DDD}[.\s-][2-5]\d{3}-\d{4}(?![.-]?\d)`, // fixo: DD 2000-0000
  String.raw`(?<!\d[.\s-]?)9(?:\d{4}[.\s-]|[.\s]\d{4}-)\d{4}(?![.-]?\d)`, // sem DDD: 90000 0000, 9 0000-0000
  String.raw`\b(?:tel|telefone|fone|cel|celular|whats|whatsapp|zap)\b\D{0,3}(?:\(?0?\d{2}\)?[.\s-]*)?(?:9[.\s-]?)?\d{4}[.\s-]?\d{4}(?!\d)`,
].join('|'), 'i');
/** Tipos de dado pessoal num texto livre: 'CPF', 'documento' (RG, CNH), 'e-mail', 'telefone' e, com `nome`, 'nome'. Onze
 *  dígitos juntos podem ser instalação: só contam com a palavra CPF ou telefone perto. */
export function dadosPessoais(texto, { nome = false } = {}) {
  const t = String(texto ?? '');
  return [
    ([...(t.match(CPF_ESCRITO) || []), ...(t.match(CPF_SEPARADO) || [])].some(cpfValido) || CPF_ROTULADO.test(t) || CPF_MASCARADO.test(t)) && 'CPF',
    OUTRO_DOCUMENTO.test(t) && 'documento',
    EMAIL.test(t) && 'e-mail',
    TELEFONE.test(t) && 'telefone',
    nome && pareceNome(t) && 'nome',
  ].filter(Boolean);
}
/** Trecho de célula que pode ir para um aviso na tela. Mais exigente que o texto: nome próprio sozinho já barra. */
export const mostravel = (texto) => !dadosPessoais(texto, { nome: true }).length && !palavras(texto).some(ehNome) && !/\d{3}\D?\d{3}\D?\d{3}/.test(String(texto));

const PESSOAL = /\b(cpf|rg|identidade|cnh|passaporte|pis|nis|e ?mails?|tel|telefones?|fone|cel|celular|whats(app)?|contatos?|enderecos?|logradouro|cep|bairro|complemento|nascimento|idade|sexo|genero|estado civil|nacionalidade|naturalidade|mae|pai|conjuge|titular(es)?|responsavel|responsaveis|proprietari[oa]s?|locador(es|a)?|locatari[oa]s?|inquilin[oa]s?|morador(es|a)?|representante|signatari[oa]|procurador|fiador|gestor|usuari[oa]s?|login|senha|assinatura|agencia|conta corrente|pix|iban|salario|renda|raca|religiao|biometria)\b|^nome\b/;
/** Título de coluna sem acento nem símbolo, com o nome de campo de sistema separado ("emailContato" → "email contato"). */
export const tituloSeparado = (titulo) => semAcento(String(titulo).replace(/([a-z])([A-Z])/g, '$1 $2'));
/** Título de coluna que costuma trazer dado de pessoa (ou o endereço dela). */
export const colunaPessoal = (titulo) => PESSOAL.test(tituloSeparado(titulo));

/** Nome próprio seguido de algum sobrenome, fora de lugar conhecido: "rateio maria silva", "rateio maria canário da silva". */
const nomeESobrenome = (p) => p.some((x, i) => ehNome(x) && !DE_LUGAR.has(p[i - 1])
  && ![2, 3, 4, 5].some((k) => LUGARES.has(p.slice(i, i + k).join(' '))) && p.slice(i + 1, i + 5).some(ehSobrenome));
/** Nome do arquivo para mostrar na tela e no PDF: com dado de pessoa, fica só "planilha". Mais exigente que o texto,
 *  porque aqui esconder não custa nada. */
export function nomeSeguro(arquivo) {
  const ponto = arquivo.lastIndexOf('.'), fim = ponto > 0 ? arquivo.slice(ponto) : '';
  const t = arquivo.slice(0, arquivo.length - fim.length).replace(/_+/g, ' ');
  return documento(t)?.tipo === 'cpf' || dadosPessoais(t, { nome: true }).length || nomeESobrenome(palavras(t)) ? `planilha${fim}` : arquivo;
}
