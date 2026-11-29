/**
 * Mostra o memorial de cálculo (docs/memorial-de-calculo.md) no admin. Leitor de markdown mínimo,
 * só com o que o memorial usa: títulos, parágrafos, listas, tabelas, blocos de código, negrito,
 * código e links. Gera elementos React (sem HTML cru).
 */
import type { ReactNode } from "react";

export const slug = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");

/** Negrito, código e links dentro de uma linha. */
function inline(texto: string, chave: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let ultimo = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(texto))) {
    if (m.index > ultimo) out.push(texto.slice(ultimo, m.index));
    const t = m[0];
    const k = `${chave}-${i++}`;
    if (t.startsWith("**")) out.push(<strong key={k}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`"))
      out.push(
        <code key={k} className="rounded bg-background px-1 py-0.5 font-mono text-[0.85em]">
          {t.slice(1, -1)}
        </code>,
      );
    else {
      const [, rotulo, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(t)!;
      out.push(
        <a key={k} href={href} className="text-primary-text underline">
          {rotulo}
        </a>,
      );
    }
    ultimo = m.index + t.length;
  }
  if (ultimo < texto.length) out.push(texto.slice(ultimo));
  return out;
}

const celulas = (linha: string) =>
  linha
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());

export function Memorial({ markdown }: { markdown: string }) {
  const linhas = markdown.replace(/\r/g, "").split("\n");
  const blocos: ReactNode[] = [];
  let i = 0;
  let n = 0;
  while (i < linhas.length) {
    const l = linhas[i];
    const k = `b${n++}`;
    if (!l.trim()) {
      i++;
      continue;
    }
    if (l.startsWith("```")) {
      const corpo: string[] = [];
      i++;
      while (i < linhas.length && !linhas[i].startsWith("```")) corpo.push(linhas[i++]);
      i++;
      blocos.push(
        <pre key={k} className="my-4 overflow-x-auto rounded-xl border border-border bg-background p-4 font-mono text-xs leading-relaxed sm:text-sm">
          {corpo.join("\n")}
        </pre>,
      );
      continue;
    }
    const h = /^(#{1,3}) (.+)$/.exec(l);
    if (h) {
      const nivel = h[1].length;
      const texto = h[2];
      if (nivel === 1) blocos.push(<h1 key={k} className="text-2xl font-bold tracking-tight sm:text-3xl">{texto}</h1>);
      else if (nivel === 2)
        blocos.push(
          <h2 key={k} id={slug(texto)} className="mt-10 scroll-mt-24 border-t border-border pt-6 text-xl font-bold tracking-tight">
            {texto}
          </h2>,
        );
      else blocos.push(<h3 key={k} className="mt-6 text-base font-semibold">{texto}</h3>);
      i++;
      continue;
    }
    if (l.trim().startsWith("|")) {
      const tabela: string[] = [];
      while (i < linhas.length && linhas[i].trim().startsWith("|")) tabela.push(linhas[i++]);
      const [cab, , ...corpo] = tabela;
      blocos.push(
        <div key={k} className="my-4 overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-background/60 text-left text-xs text-muted">
              <tr>
                {celulas(cab).map((c, j) => (
                  <th key={j} className="px-3 py-2 font-medium">
                    {inline(c, `${k}h${j}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {corpo.map((r, ri) => (
                <tr key={ri} className="border-t border-border align-top">
                  {celulas(r).map((c, j) => (
                    <td key={j} className="px-3 py-2">
                      {inline(c, `${k}r${ri}c${j}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const item = /^(\s*)(-|\d+\.) (.+)$/;
    if (item.test(l)) {
      const ordenada = /^\s*\d+\./.test(l);
      const itens: string[] = [];
      while (i < linhas.length && item.test(linhas[i])) itens.push(item.exec(linhas[i++])![3]);
      const filhos = itens.map((t, j) => (
        <li key={j} className="pl-1">
          {inline(t, `${k}i${j}`)}
        </li>
      ));
      blocos.push(
        ordenada ? (
          <ol key={k} className="my-3 list-decimal space-y-1.5 pl-6 text-sm leading-relaxed">
            {filhos}
          </ol>
        ) : (
          <ul key={k} className="my-3 list-disc space-y-1.5 pl-6 text-sm leading-relaxed">
            {filhos}
          </ul>
        ),
      );
      continue;
    }
    const par: string[] = [];
    while (i < linhas.length && linhas[i].trim() && !/^(#{1,3} |```|\s*\||\s*(-|\d+\.) )/.test(linhas[i])) par.push(linhas[i++].trim());
    blocos.push(
      <p key={k} className="my-3 text-sm leading-relaxed text-foreground/90">
        {inline(par.join(" "), k)}
      </p>,
    );
  }
  return <article className="memorial">{blocos}</article>;
}
