import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Metadata } from "next";
import { Memorial } from "@/components/admin/rateio/memorial";
import { BotaoImprimir } from "@/components/admin/rateio/botao-imprimir";

export const metadata: Metadata = { title: "Memorial de cálculo do Rateio GD", robots: { index: false } };

/** Memorial de cálculo e premissas do Rateio GD (o mesmo texto de docs/memorial-de-calculo.md). */
export default async function MemorialPage() {
  const md = await readFile(path.join(process.cwd(), "docs", "memorial-de-calculo.md"), "utf8");
  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <a href="/admin/rateio" className="text-sm text-primary-text underline">
          ← Voltar ao Rateio GD
        </a>
        <BotaoImprimir />
      </div>
      <div className="rounded-[28px] border border-border bg-card p-5 sm:p-8 print:border-0 print:p-0">
        <Memorial markdown={md} />
      </div>
    </div>
  );
}
