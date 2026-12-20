/**
 * Distribuidora a partir do nome da usina na base ("ALFA <geradora> <distribuidora> UFV <nome>"),
 * para quando o cadastro não traz o campo. Lista fechada: sem achar, devolve "" e a usina fica
 * sozinha na concessão (o motor não transfere UCs para ela nem dela).
 */
const DISTRIBUIDORAS: [string, string][] = [
  ["CPFL PAULISTA", "CPFL PAULISTA"], ["CPFL PIRATININGA", "CPFL PIRATININGA"], ["CPFL SANTA CRUZ", "CPFL SANTA CRUZ"],
  ["EQUATORIAL AL", "EQUATORIAL AL"], ["EQUATORIAL GO", "EQUATORIAL GO"], ["EQUATORIAL MA", "EQUATORIAL MA"], ["EQUATORIAL PA", "EQUATORIAL PA"], ["EQUATORIAL PI", "EQUATORIAL PI"], ["EQUATORIAL AP", "EQUATORIAL AP"],
  ["ENEL CE", "ENEL CE"], ["ENEL RJ", "ENEL RJ"], ["ENEL RIO", "ENEL RJ"], ["ENEL SP", "ENEL SP"],
  ["EDP SP", "EDP SP"], ["EDP ES", "EDP ES"], ["RGE SUL", "RGE"], ["RGE", "RGE"], ["CEEE", "CEEE"],
  ["CELESC", "CELESC"], ["CELPE", "CELPE"], ["COELBA", "COELBA"], ["COSERN", "COSERN"], ["ELEKTRO", "ELEKTRO"],
  ["LIGHT", "LIGHT"], ["CEMIG", "CEMIG"], ["COPEL", "COPEL"], ["CEB", "NEOENERGIA BRASILIA"], ["NEOENERGIA BRASILIA", "NEOENERGIA BRASILIA"],
  ["EPB", "EPB"], ["EMT", "EMT"], ["EMS", "EMS"], ["ETO", "ETO"], ["ESS", "ESS"], ["ESE", "ESE"], ["ERO", "ERO"], ["EAC", "EAC"],
  ["AME", "AME"], ["COCEL", "COCEL"], ["SULGIPE", "SULGIPE"], ["DMED", "DMED"],
];

const limpo = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

/** Grafias de outras bases (ex.: base de faturas) para o nome canônico usado nas usinas. */
const APELIDOS: Record<string, string> = {
  "ENEL RIO": "ENEL RJ", "RGE SUL": "RGE", CEB: "NEOENERGIA BRASILIA", "EQUATORIAL MAR": "EQUATORIAL MA",
  "ENERGISA PB": "EPB", "ENERGISA MT": "EMT", "ENERGISA MS": "EMS", "ENERGISA TO": "ETO", "ENERGISA SE": "ESE",
  "ENERGISA RO": "ERO", "ENERGISA ACRE": "EAC", "ENERGISA AC": "EAC", "ELEKTRO SP": "ELEKTRO", AMBAR: "AME",
  "AMAZONAS ENERGIA": "AME", CEA: "EQUATORIAL AP",
  // concessões já unificadas: a base de faturas ainda traz o nome antigo
  JAGUARI: "CPFL SANTA CRUZ", "ENERGISA PR": "ESS", "ENERGISA CNEE": "ESS", BRAGANTINA: "ESS", "ENERGISA SUL SUDESTE": "ESS",
  "ELEKTRO MS": "ELEKTRO",
};

/** Nome canônico da distribuidora (o mesmo das usinas); grafia desconhecida volta limpa (sem acento/hífen). */
export function distribuidoraCanonica(nome: string): string {
  const s = limpo(nome || "");
  if (!s) return "";
  if (APELIDOS[s]) return APELIDOS[s];
  const canon = DISTRIBUIDORAS.find(([chave]) => chave === s);
  return canon ? canon[1] : s;
}

export function distribuidoraDoNome(nome: string): string {
  const t = limpo(nome).split(" ");
  if (t[0] !== "ALFA") return "";
  // começa depois da 1ª palavra da geradora: "EDP SMART EDP SP" não confunde a geradora com a EDP SP
  for (let i = 2; i < t.length; i++) {
    if (["UFV", "CGH", "UTE", "PCT", "PCH", "EOL"].includes(t[i])) break;
    let melhor = "";
    let tam = 0;
    for (const [chave, canon] of DISTRIBUIDORAS) {
      const k = chave.split(" ");
      if (k.length > tam && k.every((p, j) => t[i + j] === p)) [melhor, tam] = [canon, k.length];
    }
    if (melhor) return melhor;
  }
  return "";
}
