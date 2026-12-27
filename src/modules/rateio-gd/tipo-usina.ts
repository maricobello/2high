/**
 * Tipo de geração e local (UF/região) de uma usina GD a partir do cadastro da base.
 * O cadastro não traz a fonte nem o município: o tipo sai da sigla no nome (padrão ANEEL:
 * UFV, CGH, PCH, EOL, UTE…) e a UF sai da distribuidora (área de concessão).
 * Função pura, sem banco.
 */
import { distribuidoraCanonica, distribuidoraDoNome } from "./distribuidora";

export type TipoUsina = "solar" | "hidro" | "eolica" | "termica" | "desconhecido";
export type Regiao = "N" | "NE" | "CO" | "SE" | "S";

const limpo = (s: string) =>
  (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

/** Siglas/palavras por tipo (token exato ou prefixo, conforme a lista). */
const REGRAS: { tipo: Exclude<TipoUsina, "desconhecido">; exatos: string[]; prefixos: string[] }[] = [
  { tipo: "solar", exatos: ["UFV", "FV", "PV", "USF", "UFVS"], prefixos: ["SOLAR", "FOTOVOLT"] },
  { tipo: "hidro", exatos: ["CGH", "PCH", "UHE", "CGHS", "PCHS"], prefixos: ["HIDRO", "HIDREL"] },
  { tipo: "eolica", exatos: ["EOL", "UEE", "EOLS"], prefixos: ["EOLIC", "WIND"] },
  { tipo: "termica", exatos: ["UTE", "BIO", "UTB", "CGT"], prefixos: ["BIOGAS", "BIOMASS", "BIOENERG", "TERMEL", "TERMIC"] },
];

/** Normaliza um campo de fonte do cadastro (se existir), ex.: "Solar", "Hídrica", "Biogás". */
function tipoDaFonte(fonte: string): TipoUsina | null {
  const f = limpo(fonte);
  if (!f) return null;
  if (/SOLAR|FOTOVOLT|UFV/.test(f)) return "solar";
  if (/HIDR|CGH|PCH|UHE/.test(f)) return "hidro";
  if (/EOL|VENTO|WIND/.test(f)) return "eolica";
  if (/TERM|BIO|GAS|UTE|BAGACO|RESIDUO/.test(f)) return "termica";
  return null;
}

/**
 * Tipo da usina: campo de fonte (se houver) tem prioridade; senão a primeira sigla reconhecida
 * no nome ("ALF005_CGH - Pedra Clara" → hidro; "ALFA NORTE CPFL PAULISTA UFV ALFA I" → solar).
 * Siglas ambíguas (ex.: "PCT") ficam como desconhecido.
 */
export function tipoDaUsina(nome: string | null | undefined, fonte?: string | null): { tipo: TipoUsina; origem: "fonte" | "nome" | "nenhuma" } {
  const pelaFonte = fonte ? tipoDaFonte(fonte) : null;
  if (pelaFonte) return { tipo: pelaFonte, origem: "fonte" };
  for (const t of limpo(nome ?? "").split(" ")) {
    if (!t) continue;
    for (const r of REGRAS) {
      if (r.exatos.includes(t) || r.prefixos.some((p) => t.startsWith(p))) return { tipo: r.tipo, origem: "nome" };
    }
  }
  return { tipo: "desconhecido", origem: "nenhuma" };
}

/** UF da área de concessão (sede/maior parte da área) por nome canônico ou antigo da distribuidora. */
const UF_DA_DISTRIBUIDORA: Record<string, string> = {
  "CPFL PAULISTA": "SP", "CPFL PIRATININGA": "SP", "CPFL SANTA CRUZ": "SP", "ENEL SP": "SP", "EDP SP": "SP", ELEKTRO: "SP",
  ESS: "SP", BANDEIRANTE: "SP", ELETROPAULO: "SP",
  "EQUATORIAL AL": "AL", CEAL: "AL", "EQUATORIAL GO": "GO", "ENEL GO": "GO", CELG: "GO", "EQUATORIAL MA": "MA", CEMAR: "MA",
  "EQUATORIAL PA": "PA", CELPA: "PA", "EQUATORIAL PI": "PI", CEPISA: "PI", "EQUATORIAL AP": "AP", "EQUATORIAL RS": "RS",
  "ENEL CE": "CE", COELCE: "CE", "ENEL RJ": "RJ", AMPLA: "RJ", LIGHT: "RJ", "EDP ES": "ES", ESCELSA: "ES",
  RGE: "RS", CEEE: "RS", CELESC: "SC", COPEL: "PR", COCEL: "PR", CEMIG: "MG", DMED: "MG",
  CELPE: "PE", "NEOENERGIA PE": "PE", COELBA: "BA", "NEOENERGIA BA": "BA", "NEOENERGIA COELBA": "BA",
  COSERN: "RN", "NEOENERGIA RN": "RN", "NEOENERGIA COSERN": "RN", "NEOENERGIA ELEKTRO": "SP",
  "NEOENERGIA BRASILIA": "DF", "NEOENERGIA DF": "DF",
  EPB: "PB", EMT: "MT", EMS: "MS", ETO: "TO", CELTINS: "TO", ESE: "SE", SULGIPE: "SE", ERO: "RO", EAC: "AC", AME: "AM",
  "RORAIMA ENERGIA": "RR",
};

const REGIAO_DA_UF: Record<string, Regiao> = {
  AC: "N", AM: "N", AP: "N", PA: "N", RO: "N", RR: "N", TO: "N",
  AL: "NE", BA: "NE", CE: "NE", MA: "NE", PB: "NE", PE: "NE", PI: "NE", RN: "NE", SE: "NE",
  DF: "CO", GO: "CO", MS: "CO", MT: "CO",
  ES: "SE", MG: "SE", RJ: "SE", SP: "SE",
  PR: "S", RS: "S", SC: "S",
};

export function regiaoDaUf(uf: string | null | undefined): Regiao | null {
  return uf ? REGIAO_DA_UF[uf.toUpperCase()] ?? null : null;
}

/** UF pela distribuidora (campo do cadastro; sem ele, a que aparece no nome da usina). */
export function ufDaUsina(distribuidora: string | null | undefined, nome?: string | null): string | null {
  const candidatos = [distribuidora ?? "", nome ? distribuidoraDoNome(nome) : ""].filter(Boolean);
  for (const c of candidatos) {
    const canon = distribuidoraCanonica(c);
    if (UF_DA_DISTRIBUIDORA[canon]) return UF_DA_DISTRIBUIDORA[canon];
    // grafias compostas ("CEMIG D", "COPEL DIS", "ENERGISA MS DISTRIBUIDORA"): maior chave contida no início
    const tokens = limpo(c);
    let melhor: string | null = null;
    let tam = 0;
    for (const [k, uf] of Object.entries(UF_DA_DISTRIBUIDORA)) {
      if ((tokens === k || tokens.startsWith(`${k} `)) && k.length > tam) [melhor, tam] = [uf, k.length];
    }
    if (melhor) return melhor;
    const desapelido = distribuidoraCanonica(tokens.split(" ").slice(0, 2).join(" "));
    if (UF_DA_DISTRIBUIDORA[desapelido]) return UF_DA_DISTRIBUIDORA[desapelido];
    // sigla da UF no fim ("EQUATORIAL XX", "ENERGISA XX")
    const ultimo = tokens.split(" ").pop() ?? "";
    if (REGIAO_DA_UF[ultimo]) return ultimo;
  }
  return null;
}
