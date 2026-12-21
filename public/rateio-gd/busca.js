// Busca do módulo: usina (nome, id, distribuidora), UC (instalação ou apelido), concessão, competência
// e telas. Módulo puro (sem DOM): a tela monta a lista e os testes conferem o ranking.

/** minúsculas, sem acento e sem pontuação repetida */
export const normalizar = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
const digitos = (s) => String(s ?? '').replace(/\D/g, '');

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
/** "2026-10" → "10/2026", "out/2026" e "outubro" para casar com o que a pessoa digitar */
const rotulosComp = (c) => {
  const [a, m] = c.split('-');
  return [`${m}/${a}`, `${MESES[+m - 1]}/${a}`, `${MESES[+m - 1]} ${a}`, `${m}${a}`];
};

/**
 * Índice montado uma vez por resultado do motor.
 * @param r resultado do motor
 * @param {any} r
 * @param {{ competencias?: string[], telas?: string[][] }} [opts] competências guardadas ("AAAA-MM") e telas [[chave, nome]]
 * @returns {any}
 */
export function indiceBusca(r, { competencias = [], telas = [] } = {}) {
  const porUsina = new Map();
  for (const l of r?.linhas || []) porUsina.set(l.usinaId, (porUsina.get(l.usinaId) || 0) + 1);
  const usinas = (r?.usinas || []).map((u) => ({
    tipo: 'usina',
    id: u.id,
    titulo: u.nome,
    sub: `${u.distribuidora} · ${porUsina.get(u.id) || 0} UCs · carga ${(u.cargaNova * 100).toFixed(1).replace('.', ',')}%`,
    chave: normalizar(`${u.nome} ${u.id} ${u.distribuidora}`),
    nome: normalizar(u.nome),
  }));
  const nomeUsina = new Map((r?.usinas || []).map((u) => [u.id, u.nome]));
  const ucs = (r?.linhas || []).map((l) => ({
    tipo: 'uc',
    id: l.instalacao,
    usinaId: l.usinaId,
    titulo: l.instalacao,
    sub: `${l.apelido ? `${l.apelido} · ` : ''}${nomeUsina.get(l.usinaId) || l.usinaId} · ${l.acao}`,
    chave: normalizar(`${l.apelido || ''} ${l.instalacao}`),
    dig: digitos(l.instalacao),
  }));
  const conc = new Map();
  for (const u of r?.usinas || []) conc.set(u.distribuidora, (conc.get(u.distribuidora) || 0) + 1);
  const concessoes = [...conc].map(([d, n]) => ({ tipo: 'concessao', id: d, titulo: d, sub: `${n} usina${n === 1 ? '' : 's'}`, chave: normalizar(d) }));
  const comps = competencias.map((c) => ({ tipo: 'competencia', id: c, titulo: rotulosComp(c)[0], sub: 'foto da base guardada', chave: normalizar(rotulosComp(c).join(' ')) }));
  const abas = telas.map(([k, n]) => ({ tipo: 'tela', id: k, titulo: n, sub: 'tela do módulo', chave: normalizar(n) }));
  return { usinas, ucs, concessoes, comps, abas };
}

/** Pontua um item: começo do nome > começo de palavra > contém; todas as palavras da busca precisam casar. */
function pontuar(item, termos, qDig) {
  let p = 0;
  for (const t of termos) {
    const i = item.chave.indexOf(t);
    if (i < 0) {
      if (item.dig && qDig.length >= 3 && item.dig.includes(qDig)) { p += item.dig.startsWith(qDig) ? 6 : 3; continue; }
      return -1;
    }
    p += i === 0 ? 6 : item.chave[i - 1] === ' ' ? 4 : 2;
  }
  return p;
}

const GRUPOS = [
  ['usinas', 'Usinas', 6],
  ['ucs', 'UCs', 6],
  ['concessoes', 'Concessões', 4],
  ['comps', 'Competências', 4],
  ['abas', 'Telas', 3],
];

/**
 * @param {any} indice
 * @param {string} q
 * @returns {{ grupo: string, total: number, itens: any[] }[]} grupos não vazios, na ordem acima
 * Busca só com números (3+ dígitos) procura na instalação ignorando pontos e traços.
 */
export function buscar(indice, q) {
  const nq = normalizar(q);
  if (!nq) return [];
  const termos = nq.split(' ');
  const qDig = /^[\d.\-/ ]+$/.test(q.trim()) ? digitos(q) : '';
  const soNumero = qDig.length >= 3;
  const out = [];
  for (const [k, nome, max] of GRUPOS) {
    const itens = [];
    for (const it of indice[k]) {
      const p = soNumero && k === 'ucs' ? (it.dig.includes(qDig) ? (it.dig.startsWith(qDig) ? 6 : 3) : -1) : pontuar(it, termos, qDig);
      if (p >= 0) itens.push([p, it]);
    }
    if (!itens.length) continue;
    itens.sort((a, b) => b[0] - a[0] || a[1].titulo.localeCompare(b[1].titulo, 'pt-BR'));
    out.push({ grupo: nome, total: itens.length, itens: itens.slice(0, max).map((x) => x[1]) });
  }
  return out;
}
