/**
 * Procura textos nos arquivos de uma pasta: o perfil do navegador, já fechado.
 *
 *   node desktop/rastro.mjs pasta texto   (sai com erro se achar o texto, ou se não conseguir ler a pasta)
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Os termos que aparecem no texto, sem diferenciar maiúsculas. */
export const achar = (texto, termos) => termos.filter((t) => texto.toLowerCase().includes(t.toLowerCase()));

export function rastro(pasta, termos) {
  const achados = new Set();
  let arquivos = 0;
  let ilegiveis = 0;
  const varrer = (dir) => {
    for (const nome of readdirSync(dir)) {
      const caminho = join(dir, nome);
      try {
        if (statSync(caminho).isDirectory()) { varrer(caminho); continue; }
        const bytes = readFileSync(caminho);
        arquivos++;
        // texto comum e UTF-16, que pode começar em byte par ou ímpar
        for (const t of [bytes.toString("latin1"), bytes.toString("utf16le"), bytes.subarray(1).toString("utf16le")])
          achar(t, termos).forEach((x) => achados.add(`${x} em ${caminho.slice(pasta.length + 1)}`));
      } catch {
        ilegiveis++; // sumiu no meio, ou está preso por outro programa
      }
    }
  };
  varrer(pasta);
  return { arquivos, ilegiveis, achados: [...achados] };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [pasta, texto] = process.argv.slice(2);
  const { arquivos, ilegiveis, achados } = rastro(pasta, [texto]);
  const limpo = arquivos > 0 && !achados.length;
  console.log(`${limpo ? "OK    nada de" : "FALHA procurando"} ${texto} em ${arquivos} arquivos (${ilegiveis} sem leitura)${achados.length ? `: ${achados.slice(0, 6).join(" · ")}` : ""}`);
  process.exit(limpo ? 0 : 1);
}
