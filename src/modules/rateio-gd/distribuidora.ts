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
