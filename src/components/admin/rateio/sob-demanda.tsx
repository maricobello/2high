"use client";

import { Download, Loader2, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";

type UsinaOrange = { id: number; nome: string; apelido: string; distribuidora: string };
type Resumo = {
  ucs: number;
  metodo: string;
  status: string;
  compensadoAtualKwh: number;
  compensadoPropostoKwh: number;
  ganhoKwhAno: number;
  cargaContratoPct: number | null;
  saldoFinalAtualKwh: number;
  saldoFinalPropostoKwh: number;
  acoes: { manter: number; aumentar: number; reduzir: number; retirar: number; incluir: number };
  corte: { retiradasAPartirDe: number | null; mantidasAte: number | null };
  planilha: { contratadaMesKwh: number; injecaoMesKwh: number; consumidaMesKwh: number; compensavelMesKwh: number; saldoKwh: number; agregarMesKwh: number; maximoCompensavel: number | null };
};
type Arquivo = { nome: string; base64: string; tipo: string };
type Resposta = { ok?: boolean; erro?: string; usina?: string; competencia?: string; resumo?: Resumo; avisos?: string[]; arquivos?: Arquivo[]; guardado?: boolean };
type Guardado = { usinaId: number; usina: string; competencia: string; em: string; chave: string; ganhoKwhAno: number; ucs: number; status: string; retirar: number };

const kwh = (n: number) => `${Math.round(n).toLocaleString("pt-BR")} kWh`;

const arquivo = (a: Arquivo) => new File([Uint8Array.from(atob(a.base64), (c) => c.charCodeAt(0))], a.nome, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

function baixar(a: Arquivo) {
  const url = URL.createObjectURL(arquivo(a));
  const link = document.createElement("a");
  link.href = url;
  link.download = a.nome;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Rateio sob demanda: escolhe a usina, o robô busca no Orange só ela e devolve o rateio ótimo
 * (mesmo otimizador da ferramenta) com a planilha modelo preenchida.
 */
export function RateioSobDemanda({ onAbrir }: { onAbrir: (files: File[]) => void }) {
  const [usinas, setUsinas] = useState<UsinaOrange[] | null>(null);
  const [erroLista, setErroLista] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [usinaId, setUsinaId] = useState<number | null>(null);
  // vazio = último Relatório Gerencial aprovado (automático)
  const [competencia, setCompetencia] = useState("");
  const [rodando, setRodando] = useState(false);
  const [res, setRes] = useState<Resposta | null>(null);
  const [historico, setHistorico] = useState<Guardado[]>([]);

  const carregarHistorico = () =>
    fetch("/api/admin/orange/rateio")
      .then((r) => r.json())
      .then((j: { rateios?: Guardado[] }) => setHistorico(j.rateios ?? []))
      .catch(() => {});
  useEffect(() => {
    carregarHistorico();
  }, []);

  useEffect(() => {
    fetch("/api/admin/orange/usinas")
      .then((r) => r.json())
      .then((j: { ok?: boolean; erro?: string; usinas?: UsinaOrange[] }) => (j.ok ? setUsinas(j.usinas ?? []) : setErroLista(j.erro ?? "Não foi possível listar as usinas do Orange.")))
      .catch(() => setErroLista("Não foi possível falar com o servidor."));
  }, []);

  const filtradas = useMemo(() => {
    const t = busca.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
    const lista = usinas ?? [];
    return t ? lista.filter((u) => `${u.nome} ${u.apelido} ${u.distribuidora}`.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes(t)) : lista;
  }, [usinas, busca]);

  async function fazerRateio() {
    if (!usinaId) return;
    setRodando(true);
    setRes(null);
    try {
      const r = await fetch("/api/admin/orange/rateio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(competencia ? { usinaId, competencia } : { usinaId }) });
      const j = (await r.json()) as Resposta;
      setRes(j);
      if (j.ok) {
        // abre na ferramenta: planilha modelo (UCs, contrato, geração, injeção) + Relatório Gerencial (consumo)
        onAbrir((j.arquivos ?? []).filter((a) => a.tipo !== "ucs").map(arquivo));
        carregarHistorico();
      }
    } catch {
      setRes({ ok: false, erro: "Não foi possível falar com o servidor." });
    } finally {
      setRodando(false);
    }
  }

  const r = res?.resumo;
  const planilha = res?.arquivos?.find((a) => a.tipo === "rateio");

  return (
    <section className="rounded-2xl border border-primary/30 bg-card p-5">
      <div className="flex items-start gap-3">
        <Sparkles className="mt-0.5 size-5 shrink-0 text-primary-text" />
        <div className="min-w-0">
          <h2 className="font-semibold">Rateio ótimo de uma usina</h2>
          <p className="mt-1 text-sm text-muted">Escolha a usina: o robô busca no Orange o último Relatório Gerencial aprovado, as UCs com saldo, a geração e o contrato, roda o otimizador e entrega o novo rateio.</p>
        </div>
      </div>

      {erroLista ? (
        <p className="mt-4 text-sm text-attention">{erroLista}</p>
      ) : (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="w-full min-w-0 text-xs text-muted sm:w-auto sm:flex-1">
            Usina {usinas ? `(${usinas.length})` : ""}
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={usinas ? "Digite para filtrar (ex.: Pajeú)" : "Carregando usinas do Orange…"} disabled={!usinas} className="mt-1 block w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground" />
            <select value={usinaId ?? ""} onChange={(e) => setUsinaId(Number(e.target.value) || null)} disabled={!usinas} className="mt-2 block w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground">
              <option value="">{usinas ? `Escolha a usina (${filtradas.length})` : "…"}</option>
              {filtradas.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nome}
                  {u.distribuidora ? ` · ${u.distribuidora}` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            Base do rateio
            <input type="month" value={competencia} onChange={(e) => setCompetencia(e.target.value)} title="Vazio = último Relatório Gerencial aprovado" className="mt-1 block rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground" />
            <span className="mt-1 block">{competencia ? "competência escolhida" : "último relatório aprovado (automático)"}</span>
          </label>
          <Button onClick={fazerRateio} disabled={!usinaId || rodando}>
            {rodando && <Loader2 className="size-4 animate-spin" />} {rodando ? "Buscando no Orange…" : "Fazer rateio"}
          </Button>
        </div>
      )}

      {res && !res.ok && <p className="mt-4 text-sm text-attention">{res.erro}</p>}

      {res?.ok && r && (
        <div className="mt-5 space-y-4">
          <div>
            <p className="text-xs text-muted">
              {res.usina} · {res.competencia?.slice(5)}/{res.competencia?.slice(0, 4)} · {r.ucs} UCs · {r.metodo === "otimizado" ? `otimizador (${r.status === "Optimal" ? "solução ótima" : r.status})` : "regra proporcional"}
            </p>
            <p className="mt-1 text-2xl font-bold tracking-tight">
              {r.ganhoKwhAno >= 0 ? "+" : ""}
              {kwh(r.ganhoKwhAno)} <span className="text-sm font-normal text-muted">compensados a mais em 12 meses</span>
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-muted">Compensado (atual → proposto)</dt>
              <dd className="font-medium">
                {kwh(r.compensadoAtualKwh)} → {kwh(r.compensadoPropostoKwh)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Saldo parado no fim (atual → proposto)</dt>
              <dd className="font-medium">
                {kwh(r.saldoFinalAtualKwh)} → {kwh(r.saldoFinalPropostoKwh)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Injeção média × contratada/mês</dt>
              <dd className="font-medium">
                {kwh(r.planilha.injecaoMesKwh)} × {r.planilha.contratadaMesKwh ? kwh(r.planilha.contratadaMesKwh) : "sem contrato"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Carga sobre o contrato · agregar (meta 90%)</dt>
              <dd className="font-medium">
                {r.cargaContratoPct != null ? `${r.cargaContratoPct.toLocaleString("pt-BR")}%` : "-"} · {kwh(r.planilha.agregarMesKwh)}/mês
              </dd>
            </div>
          </dl>
          <p className="text-sm">
            <span className="font-medium">Linha de corte: </span>
            {r.acoes.retirar} UC(s) saem, {r.acoes.reduzir} reduzem, {r.acoes.aumentar} aumentam e {r.acoes.manter} ficam iguais
            {r.acoes.retirar > 0 && r.corte.retiradasAPartirDe != null && r.corte.retiradasAPartirDe > 0
              ? `; saem as UCs com saldo de ${r.corte.retiradasAPartirDe.toLocaleString("pt-BR")} meses de consumo ou mais`
              : r.acoes.retirar > 0
                ? "; as que saem são carga acima do contrato e do que a usina gera"
                : ""}
            {r.corte.mantidasAte != null && r.corte.mantidasAte > 0 ? ` (as que ficam têm até ${r.corte.mantidasAte.toLocaleString("pt-BR")} meses de saldo)` : ""}.
          </p>
          {!!res.avisos?.length && (
            <ul className="space-y-1 text-xs text-muted">
              {res.avisos.map((a) => (
                <li key={a}>• {a}</li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            {planilha && (
              <Button onClick={() => baixar(planilha)}>
                <Download className="size-4" /> Baixar rateio (planilha modelo)
              </Button>
            )}
            <Button variant="secondary" onClick={() => onAbrir((res.arquivos ?? []).filter((a) => a.tipo !== "ucs").map(arquivo))}>
              Abrir de novo na ferramenta
            </Button>
          </div>
        </div>
      )}
      {historico.length > 0 && (
        <details className="mt-5 text-sm">
          <summary className="cursor-pointer text-xs text-muted">Rateios anteriores ({historico.length})</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {historico.slice(0, 20).map((h) => (
              <li key={h.chave} className="flex flex-wrap items-center gap-x-3">
                <a className="text-primary-text underline" href={`/api/admin/orange/arquivo?chave=${encodeURIComponent(h.chave)}`}>
                  {h.usina}
                </a>
                <span className="text-muted">
                  base {h.competencia.slice(5)}/{h.competencia.slice(0, 4)} · {h.ucs} UCs · {h.ganhoKwhAno >= 0 ? "+" : ""}
                  {kwh(h.ganhoKwhAno)}/ano · {h.retirar} saem · {new Date(h.em).toLocaleString("pt-BR")}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
