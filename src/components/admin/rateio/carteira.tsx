"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Item = {
  usinaId: number;
  usina: string;
  atualizadoEm: string;
  acompanhamento: { base: string; em: string; previstoMesKwh: number; semMudancaMesKwh: number | null; meses: { comp: string; kwh: number }[]; realizadoMesKwh: number | null; aderenciaPct: number | null } | null;
  ganhoKwhAno: number;
  ganhoRsAno: number | null;
  economia: { competencia: string; aprovado: boolean; economiaRs: number } | null;
  erro?: string;
};
type Carteira = {
  em: string;
  ate: string;
  itens: Item[];
  pendentes: number;
  totais: { usinas: number; ganhoRsAno: number; economiaRs: number; previstoMesKwh: number; realizadoMesKwh: number; aderenciaPct: number | null };
};

const num = (n: number) => Math.round(n).toLocaleString("pt-BR");
const rs = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const mes = (c: string) => `${c.slice(5)}/${c.slice(0, 4)}`;
const corAderencia = (p: number | null) => (p == null ? "text-muted" : p >= 95 ? "text-opportunity" : p >= 80 ? "text-analysis" : "text-attention");

function Total({ titulo, valor, detalhe, cor }: { titulo: string; valor: string; detalhe?: string; cor?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-background/40 p-4">
      <p className="text-xs text-muted">{titulo}</p>
      <p className={cn("mt-1 text-2xl font-bold tracking-tight tabular-nums", cor)}>{valor}</p>
      {detalhe && <p className="mt-1 text-xs text-muted">{detalhe}</p>}
    </div>
  );
}

/**
 * Acompanhamento da carteira: usinas que já tiveram rateio feito aqui, com o previsto × compensado
 * no Orange depois da base e a economia do último Relatório Gerencial aprovado. Atualiza sob demanda.
 */
export function CarteiraAcompanhamento() {
  const [c, setC] = useState<Carteira | null>(null);
  const [carregado, setCarregado] = useState(false);
  const [rodando, setRodando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/orange/acompanhamento")
      .then((r) => r.json())
      .then((j: { carteira?: Carteira | null }) => setC(j.carteira ?? null))
      .catch(() => {})
      .finally(() => setCarregado(true));
  }, []);

  async function atualizar() {
    setRodando(true);
    setErro(null);
    try {
      const j = (await (await fetch("/api/admin/orange/acompanhamento", { method: "POST" })).json()) as { ok?: boolean; erro?: string; carteira?: Carteira };
      if (j.ok && j.carteira) setC(j.carteira);
      else setErro(j.erro ?? "Não foi possível atualizar agora.");
    } catch {
      setErro("Não foi possível falar com o servidor.");
    } finally {
      setRodando(false);
    }
  }

  const t = c?.totais;
  return (
    <section className="rounded-[28px] border border-border bg-card p-5 sm:p-6" aria-busy={rodando}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-primary-text">
            <span className="h-px w-5 bg-primary-text" aria-hidden />
            Acompanhamento
          </p>
          <h2 className="mt-2 text-xl font-bold tracking-tight">Quanto os rateios bateram</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">Para cada usina já rateada aqui: compensação prevista × compensada no Orange depois da base, e a economia do último relatório aprovado.</p>
        </div>
        <Button variant="secondary" onClick={atualizar} disabled={rodando}>
          {rodando ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {rodando ? "Lendo o Orange…" : "Atualizar"}
        </Button>
      </div>

      {erro && <p className="mt-4 rounded-xl border border-attention/40 bg-attention-soft px-4 py-3 text-sm text-attention">{erro}</p>}

      {carregado && !c?.itens.length ? (
        <p className="mt-4 text-sm text-muted">{c ? "Nenhuma usina com rateio guardado ainda." : "Ainda não atualizado."} Faça o rateio de uma usina acima e clique em Atualizar depois que o Orange fechar o mês seguinte.</p>
      ) : null}

      {c && t && c.itens.length > 0 && (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Total titulo="Aderência da carteira" valor={t.aderenciaPct != null ? `${t.aderenciaPct.toLocaleString("pt-BR")}%` : "Aguardando"} detalhe={t.aderenciaPct != null ? `${num(t.realizadoMesKwh)} de ${num(t.previstoMesKwh)} kWh/mês previstos` : "Sem mês fechado depois das bases"} cor={corAderencia(t.aderenciaPct)} />
            <Total titulo="Economia no último relatório" valor={rs(t.economiaRs)} detalhe="Soma das usinas abaixo" cor={t.economiaRs > 0 ? "text-opportunity" : t.economiaRs < 0 ? "text-attention" : undefined} />
            <Total titulo="Ganho previsto dos rateios" valor={rs(t.ganhoRsAno)} detalhe="Em 12 meses, pelo R$/kWh das UCs" />
            <Total titulo="Usinas acompanhadas" valor={String(t.usinas)} detalhe={`Até ${mes(c.ate)} · lido em ${new Date(c.em).toLocaleDateString("pt-BR")}${c.pendentes ? ` · ${c.pendentes} na fila` : ""}`} />
          </div>

          <div className="mt-4 overflow-x-auto rounded-2xl border border-border">
            <table className="w-full text-sm sm:min-w-[760px]">
              <thead className="bg-background/60 text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">Usina</th>
                  <th className="hidden px-4 py-2 font-medium sm:table-cell">Rateio</th>
                  <th className="hidden px-4 py-2 text-right font-medium md:table-cell">Previsto/mês</th>
                  <th className="hidden px-4 py-2 text-right font-medium md:table-cell">Compensado/mês</th>
                  <th className="px-4 py-2 text-right font-medium">Aderência</th>
                  <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Economia</th>
                </tr>
              </thead>
              <tbody>
                {c.itens.map((i) => {
                  const a = i.acompanhamento;
                  return (
                    <tr key={i.usinaId} className="border-t border-border align-top">
                      <td className="px-4 py-2">
                        <span className="font-medium">{i.usina}</span>
                        {i.erro && <span className="block text-xs text-attention">{i.erro}</span>}
                        {a && <span className="block text-xs text-muted sm:hidden">base {mes(a.base)}</span>}
                      </td>
                      <td className="hidden px-4 py-2 text-xs text-muted sm:table-cell">{a ? `base ${mes(a.base)} · ${new Date(a.em).toLocaleDateString("pt-BR")}` : "-"}</td>
                      <td className="hidden px-4 py-2 text-right tabular-nums md:table-cell">{a ? `${num(a.previstoMesKwh)} kWh` : "-"}</td>
                      <td className="hidden px-4 py-2 text-right tabular-nums md:table-cell">
                        {a?.realizadoMesKwh != null ? `${num(a.realizadoMesKwh)} kWh` : "sem mês fechado"}
                        {a?.meses.length ? <span className="block text-[11px] text-muted">{a.meses.map((m) => mes(m.comp)).join(", ")}</span> : null}
                      </td>
                      <td className={cn("px-4 py-2 text-right font-semibold tabular-nums", corAderencia(a?.aderenciaPct ?? null))}>{a?.aderenciaPct != null ? `${a.aderenciaPct.toLocaleString("pt-BR")}%` : "-"}</td>
                      <td className="hidden px-4 py-2 text-right tabular-nums sm:table-cell">
                        {i.economia ? rs(i.economia.economiaRs) : "-"}
                        {i.economia && <span className="block text-[11px] text-muted">{mes(i.economia.competencia)}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-muted">A aderência vale se o rateio proposto foi aplicado no Orange. Fonte: bloco Energia da Gestão de Usinas e Relatório Gerencial aprovado.</p>
        </>
      )}
    </section>
  );
}
