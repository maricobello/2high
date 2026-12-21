/**
 * Cadastros duplicados na base: a mesma UC com rateio > 0 em mais de uma usina na foto.
 * A ferramenta só aponta e acompanha (a correção é feita na base pela equipe). Funções puras: o banco fica em
 * duplicados-banco.ts.
 */
export interface UsinaDaDuplicidade {
  id: string;
  nome: string;
  pct: number;
}
export interface Duplicidade {
  chave: string;
  instalacao: string;
  usinas: UsinaDaDuplicidade[];
}
export interface DuplicidadeGuardada extends Duplicidade {
  competencia: string;
  primeiraVez: string;
  ultimaVez: string;
  corrigidaEm: string | null;
}

/** Instalação só com dígitos e sem zeros à esquerda (a mesma UC escrita de jeitos diferentes). */
export const chaveDuplicidade = (inst: string) => inst.replace(/\D/g, "").replace(/^0+(?=\d)/, "");

/** UCs com rateio > 0 em duas ou mais usinas da foto. */
export function acharDuplicados(
  ucs: { instalacao: string; usinaId: string | null; pctAtual: number }[],
  nomeUsina: (id: string) => string,
): Duplicidade[] {
  const por = new Map<string, { instalacao: string; usinas: Map<string, number> }>();
  for (const u of ucs) {
    if (!u.usinaId || !(u.pctAtual > 0)) continue;
    const chave = chaveDuplicidade(u.instalacao);
    if (!chave) continue;
    const g = por.get(chave) ?? { instalacao: u.instalacao, usinas: new Map() };
    g.usinas.set(u.usinaId, (g.usinas.get(u.usinaId) ?? 0) + u.pctAtual);
    por.set(chave, g);
  }
  return [...por.entries()]
    .filter(([, g]) => g.usinas.size > 1)
    .map(([chave, g]) => ({
      chave,
      instalacao: g.instalacao,
      usinas: [...g.usinas.entries()].map(([id, pct]) => ({ id, nome: nomeUsina(id), pct: Math.round(pct * 100) / 100 })).sort((a, b) => b.pct - a.pct),
    }))
    .sort((a, b) => a.instalacao.localeCompare(b.instalacao));
}

/**
 * Compara a foto de hoje com o que estava aberto: o que segue duplicado fica aberto; o que sumiu da foto vira
 * corrigido, mas só se todas as usinas em que estava foram lidas nesta foto (usina fora da coleta não conta
 * como correção).
 */
export function compararDuplicados(abertas: Duplicidade[], atuais: Duplicidade[], usinasNaFoto: Set<string>) {
  const agora = new Set(atuais.map((d) => d.chave));
  const corrigidas = abertas.filter((d) => !agora.has(d.chave) && d.usinas.every((u) => usinasNaFoto.has(u.id))).map((d) => d.chave);
  return { abertas: atuais, corrigidas };
}
