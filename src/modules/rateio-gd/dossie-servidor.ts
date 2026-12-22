import "server-only";
/**
 * Dossiê do rateio (prontuário em PDF) gerado no servidor com os dados guardados da base:
 * o mesmo módulo da tela (public/rateio-gd/dossie.js), para o link da ferramenta MCP e para
 * quem baixa direto pela rota /api/rateio-gd/dossie.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { montarDossie, nomeArquivoDossie, numeroProntuario } from "../../../public/rateio-gd/dossie.js";
import { calcular } from "./mcp";

let fontes: Promise<{ regular: string; negrito: string }> | null = null;
const carregarFontes = () =>
  (fontes ??= Promise.all(
    ["Geist-Regular.ttf", "Geist-SemiBold.ttf"].map((n) => readFile(path.join(process.cwd(), "public/rateio-gd/vendor/fontes", n)).then((b) => b.toString("base64"))),
  )
    .then(([regular, negrito]) => ({ regular, negrito }))
    .catch((e) => {
      fontes = null;
      throw e;
    }));

const compBR = (c: string | null | undefined) => (c ? `${c.slice(5, 7)}/${c.slice(0, 4)}` : "—");

export interface DossiePdf {
  nome: string;
  numero: string;
  folhas: number;
  bytes: Uint8Array;
  empresa: string;
  competencia: string;
  fotoDaBase: string | null;
}

/** Monta o PDF da competência e empresa; null quando não há UCs guardadas. */
export async function gerarDossiePdf(opcoes: { competencia?: string; empresa?: string; metodo?: "classico" | "otimizado" | "personalizado" }): Promise<DossiePdf | null> {
  const { dados, r, alt } = await calcular(opcoes.competencia, opcoes.empresa, opcoes.metodo);
  if (!r) return null;
  const [{ jsPDF }, { autoTable }, f] = await Promise.all([import("jspdf"), import("jspdf-autotable"), carregarFontes()]);
  const doc = montarDossie(
    { jsPDF, autoTable, fontes: f },
    { res: r, alt, empresa: dados.empresa, origem: `base · foto ${compBR(dados.competenciaDados)}`, previsao: dados.previsao, emissao: new Date(), avisos: dados.avisos },
  );
  return {
    nome: nomeArquivoDossie(dados.empresa, r.competencia),
    numero: numeroProntuario(r, dados.empresa),
    folhas: doc.getNumberOfPages(),
    bytes: new Uint8Array(doc.output("arraybuffer")),
    empresa: dados.empresa,
    competencia: r.competencia,
    fotoDaBase: dados.competenciaDados,
  };
}
