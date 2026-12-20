/**
 * Empresa (cliente) de cada usina, pelo cadastro da base: o nome da usina começa pela empresa
 * ("ALFA NORTE CPFL PAULISTA UFV ILHA SERENA XI", "GAMA …", "CGX01_UFV_…"). O login do robô
 * pode enxergar usinas de várias empresas; o rateio é sempre de uma empresa por vez (padrão: ALFA).
 * O filtro é só do lado da Aferi: nada muda na base.
 */
export const EMPRESA_PADRAO = "ALFA";
/** Valor do filtro que mostra todas as empresas. */
export const TODAS_EMPRESAS = "*";

/** Primeira palavra do nome da usina, em maiúsculas (separada por espaço, "_" ou "-"). */
export function empresaDoNome(nome: string | null | undefined): string {
  const t = (nome ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
  return t.split(/[\s_\-]+/)[0] ?? "";
}

/** Normaliza o pedido de empresa: vazio = padrão; "*" (ou "todas") = todas. */
export function empresaPedida(valor: string | null | undefined): string {
  const v = (valor ?? "").trim().toUpperCase();
  if (!v) return EMPRESA_PADRAO;
  if (v === TODAS_EMPRESAS || v === "TODAS") return TODAS_EMPRESAS;
  return /^[A-Z0-9]{1,40}$/.test(v) ? v : EMPRESA_PADRAO;
}

export function daEmpresa(nome: string | null | undefined, empresa: string): boolean {
  return empresa === TODAS_EMPRESAS || empresaDoNome(nome) === empresa;
}

/** Empresas presentes numa lista de usinas, com a contagem, mais usinas primeiro. */
export function contarEmpresas(nomes: (string | null | undefined)[]): { nome: string; usinas: number }[] {
  const n = new Map<string, number>();
  for (const x of nomes) {
    const e = empresaDoNome(x);
    if (e) n.set(e, (n.get(e) ?? 0) + 1);
  }
  return [...n.entries()].map(([nome, usinas]) => ({ nome, usinas })).sort((a, b) => b.usinas - a.usinas || a.nome.localeCompare(b.nome));
}

/**
 * O ciclo salvo é desta empresa? A fonte traz " · EMPRESA · " desde o filtro por empresa;
 * ciclos anteriores (sem empresa na fonte) eram da empresa padrão.
 */
export function cicloDaEmpresa(fonte: string | null | undefined, empresa: string): boolean {
  if (empresa === TODAS_EMPRESAS) return true;
  const f = fonte ?? "";
  const m = /· ([A-Z0-9]+|todas as empresas) · foto/.exec(f);
  if (!m) return empresa === EMPRESA_PADRAO;
  return m[1] === empresa;
}
