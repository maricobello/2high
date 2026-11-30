"use client";

import { Check, Copy, Download, Loader2, RotateCcw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type UsinaOrange = { id: number; nome: string; apelido: string; distribuidora: string };
type Resumo = {
  ucs: number;
  metodo: string;
  status: string;
  compensadoAtualKwh: number;
  compensadoPropostoKwh: number;
  ganhoKwhAno: number;
  ganhoRsAno?: number | null;
  tarifaMediaKwh?: number | null;
  compensadoMesPropostoKwh?: number;
  sensibilidade?: {
    ganhoConservadorKwh: number;
    ganhoConservadorRs: number | null;
    ucsComCompensadoMaior: number;
    descontandoOutras?: { ganhoKwh: number; ganhoRs: number | null; ucs: number; kwhMes: number; usinas: string[] };
  } | null;
  qualidade?: { nivel: "atencao" | "info"; titulo: string; detalhe: string }[];
  cargaContratoPct: number | null;
  saldoFinalAtualKwh: number;
  saldoFinalPropostoKwh: number;
  acoes: { manter: number; aumentar: number; reduzir: number; retirar: number; incluir: number };
  corte: { retiradasAPartirDe: number | null; mantidasAte: number | null; retiradasSemConsumo?: number };
  planilha: { contratadaMesKwh: number; injecaoMesKwh: number; consumidaMesKwh: number; compensavelMesKwh: number; saldoKwh: number; agregarMesKwh: number; maximoCompensavel: number | null };
};
type Mudanca = { apelido: string; instalacao: string; acao: string; pctAtual: number; pctProposto: number; saldoKwh: number; compensavelKwh: number };
type Arquivo = { nome: string; base64: string; tipo: string };
type Economia = { competencia: string; aprovado: boolean; modelo: "tim" | "padrao"; consumoKwh: number; compensadoKwh: number; custoCativoRs: number; faturaRecebidaRs: number; custoGdRs: number; economiaRs: number; colunas?: { nome: string; campo: string; total: number }[] };
type Acompanhamento = { base: string; em: string; previstoMesKwh: number; semMudancaMesKwh: number | null; meses: { comp: string; kwh: number }[]; realizadoMesKwh: number | null; aderenciaPct: number | null };
type Resposta = {
  ok?: boolean;
  erro?: string;
  usina?: string;
  competencia?: string;
  resumo?: Resumo;
  parecer?: { texto: string; fonte: "llm" | "template" };
  mudancas?: Mudanca[];
  economia?: Economia | null;
  acompanhamento?: Acompanhamento | null;
  consumoCompetencias?: LinhaConsumo[];
  avisos?: string[];
  arquivos?: Arquivo[];
  guardado?: boolean;
};
type Guardado = { usinaId: number; usina: string; competencia: string; em: string; chave: string; ganhoKwhAno: number; ganhoRsAno?: number | null; ucs: number; status: string; retirar: number };

const num = (n: number) => Math.round(n).toLocaleString("pt-BR");
const kwh = (n: number) => `${num(n)} kWh`;
const rs = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const pct = (n: number) => `${n.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
const mes = (c?: string) => (c ? `${c.slice(5)}/${c.slice(0, 4)}` : "");
const semAcento = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

const arquivo = (a: Arquivo) => new File([Uint8Array.from(atob(a.base64), (c) => c.charCodeAt(0))], a.nome, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

function baixar(a: Arquivo) {
  const url = URL.createObjectURL(arquivo(a));
  const link = document.createElement("a");
  link.href = url;
  link.download = a.nome;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const ACAO: Record<string, { rotulo: string; plural: string; cor: string }> = {
  retirar: { rotulo: "Sai", plural: "UCs saem", cor: "text-attention" },
  reduzir: { rotulo: "Reduz", plural: "reduzem o %", cor: "text-analysis" },
  aumentar: { rotulo: "Aumenta", plural: "aumentam o %", cor: "text-opportunity" },
  incluir: { rotulo: "Entra", plural: "entram", cor: "text-opportunity" },
  manter: { rotulo: "Igual", plural: "ficam iguais", cor: "text-muted" },
};

/** Explica, em uma frase, por que as UCs que saem saem e até onde vão as que ficam. */
function linhaDeCorte(r: Resumo): string {
  const semConsumo = Math.min(r.corte.retiradasSemConsumo ?? 0, r.acoes.retirar);
  const comSaldo = r.acoes.retirar - semConsumo;
  const partes: string[] = [];
  if (semConsumo) partes.push(`${semConsumo === 1 ? "sai 1 UC" : `saem ${semConsumo} UCs`} sem consumo compensável (o crédito viraria saldo parado)`);
  if (comSaldo && r.corte.retiradasAPartirDe != null && r.corte.retiradasAPartirDe > 0) partes.push(`${comSaldo === 1 ? "sai 1 UC" : `saem ${comSaldo} UCs`} com saldo de ${r.corte.retiradasAPartirDe.toLocaleString("pt-BR")} meses de consumo ou mais`);
  else if (comSaldo) partes.push(`${comSaldo === 1 ? "sai 1 UC" : `saem ${comSaldo} UCs`} que são carga acima do contrato e do que a usina gera`);
  if (!partes.length) partes.push("nenhuma UC precisa sair");
  const frase = partes.join("; ");
  const ficam = r.corte.mantidasAte != null && r.corte.mantidasAte > 0 ? ` As que ficam têm até ${r.corte.mantidasAte.toLocaleString("pt-BR")} meses de saldo.` : "";
  return `${frase.charAt(0).toUpperCase()}${frase.slice(1)}.${ficam}`;
}

/** Motivo curto de cada mudança, para a tabela. */
function motivo(m: Mudanca): string {
  if (m.acao === "retirar") return m.compensavelKwh <= 0 ? "Sem consumo compensável" : m.saldoKwh > 0 ? `Saldo cobre ${(m.saldoKwh / m.compensavelKwh).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} meses` : "Carga acima do contrato";
  if (m.acao === "reduzir") return m.saldoKwh > 0 && m.compensavelKwh > 0 ? `Usa o saldo (${(m.saldoKwh / m.compensavelKwh).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} meses)` : "Ajuste à injeção";
  if (m.acao === "aumentar" || m.acao === "incluir") return "Consumo sem crédito";
  return "";
}

function Linha({ rotulo, valor, forte }: { rotulo: string; valor: string; forte?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-border py-1.5 first:border-t-0">
      <dt className="text-muted">{rotulo}</dt>
      <dd className={cn("tabular-nums", forte && "font-semibold text-foreground")}>{valor}</dd>
    </div>
  );
}

/** "Quanto nós economizou": totais do Relatório Gerencial da base. */
function EconomiaCard({ e }: { e: Economia | null }) {
  return (
    <div className="rounded-2xl border border-border bg-background/40 p-5">
      <Rotulo>Economia no mês da base</Rotulo>
      {e ? (
        <>
          <p className={cn("mt-2 text-3xl font-bold tracking-tight tabular-nums", e.economiaRs > 0 ? "text-opportunity" : e.economiaRs < 0 ? "text-attention" : "")}>{rs(e.economiaRs)}</p>
          <p className="text-xs text-muted">
            Relatório Gerencial {e.aprovado ? "aprovado" : "(versão atual)"} de {mes(e.competencia)}
          </p>
          <dl className="mt-3 text-sm">
            {e.modelo === "tim" ? (
              <>
                <Linha rotulo="Custo cativo (consumo × tarifa)" valor={rs(e.custoCativoRs)} />
                <Linha rotulo="− Fatura recebida" valor={rs(e.faturaRecebidaRs)} />
                <Linha rotulo="− Custos da GD (demanda, arrendamento, O&M, terreno)" valor={rs(e.custoGdRs)} />
                <Linha rotulo="= Economia" valor={rs(e.economiaRs)} forte />
              </>
            ) : (
              <>
                <Linha rotulo="Custo sem GD (fatura simulada)" valor={rs(e.custoCativoRs)} />
                <Linha rotulo="Economia das UCs no Orange" valor={rs(e.economiaRs)} forte />
              </>
            )}
            <Linha rotulo="Energia compensada" valor={`${kwh(e.compensadoKwh)} de ${kwh(e.consumoKwh)}`} />
          </dl>
          {!!e.colunas?.length && (
            <details className="mt-3 text-xs">
              <summary className="cursor-pointer text-muted">Totais das colunas do relatório (para conferir com a linha TOTAL do Orange)</summary>
              <dl className="mt-2">
                {e.colunas.map((col) => (
                  <Linha key={col.campo} rotulo={col.nome} valor={col.total.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} />
                ))}
              </dl>
            </details>
          )}
        </>
      ) : (
        <p className="mt-3 text-sm text-muted">O relatório da base não tem valores em R$ para esta usina.</p>
      )}
    </div>
  );
}

/** Quanto o rateio anterior bateu: previsto × compensado no Orange nos meses seguintes. */
function AcompanhamentoCard({ a }: { a: Acompanhamento | null }) {
  return (
    <div className="rounded-2xl border border-border bg-background/40 p-5">
      <Rotulo>Rateio anterior: previsto × realizado</Rotulo>
      {!a ? (
        <p className="mt-3 text-sm text-muted">Primeiro rateio desta usina por aqui. No próximo, este quadro mostra quanto o rateio de hoje compensou de verdade no Orange.</p>
      ) : (
        <>
          <p className={cn("mt-2 text-3xl font-bold tracking-tight tabular-nums", a.aderenciaPct == null ? "text-muted" : a.aderenciaPct >= 95 ? "text-opportunity" : a.aderenciaPct >= 80 ? "text-analysis" : "text-attention")}>{a.aderenciaPct != null ? `${a.aderenciaPct.toLocaleString("pt-BR")}%` : "Aguardando"}</p>
          <p className="text-xs text-muted">
            do previsto · rateio com base {mes(a.base)}, feito em {new Date(a.em).toLocaleDateString("pt-BR")}
          </p>
          <dl className="mt-3 text-sm">
            <Linha rotulo="Previsto com o rateio proposto" valor={`${kwh(a.previstoMesKwh)}/mês`} />
            {a.semMudancaMesKwh != null && <Linha rotulo="Previsto sem mudar o rateio" valor={`${kwh(a.semMudancaMesKwh)}/mês`} />}
            <Linha rotulo={a.meses.length ? `Compensado no Orange (${a.meses.map((m) => mes(m.comp)).join(", ")})` : "Compensado no Orange"} valor={a.realizadoMesKwh != null ? `${kwh(a.realizadoMesKwh)}/mês` : "sem mês fechado"} forte />
          </dl>
          <p className="mt-2 text-[11px] text-muted">Vale se o rateio proposto foi aplicado no Orange. Fonte: bloco Energia da Gestão de Usinas.</p>
        </>
      )}
    </div>
  );
}

/** O que pode deixar o resultado errado: faixa do ganho e verificações dos dados do Orange. */
function Confiabilidade({ r }: { r: Resumo }) {
  const q = r.qualidade ?? [];
  if (!q.length && !r.sensibilidade) return null;
  const atencao = q.filter((x) => x.nivel === "atencao").length;
  return (
    <div className={cn("rounded-2xl border p-5", atencao ? "border-analysis/40 bg-analysis-soft" : "border-border bg-background/40")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Rotulo>Confiabilidade dos dados</Rotulo>
        <a href="/admin/rateio/memorial" className="text-xs text-primary-text underline">
          Memorial de cálculo
        </a>
      </div>
      {r.sensibilidade && (
        <p className="mt-3 text-sm">
          <span className="font-medium">Ganho em 12 meses: entre {`${r.sensibilidade.ganhoConservadorKwh >= 0 ? "+" : ""}${kwh(r.sensibilidade.ganhoConservadorKwh)}`}</span>
          {r.sensibilidade.ganhoConservadorRs != null && ` (≈ ${rs(r.sensibilidade.ganhoConservadorRs)})`} <span className="font-medium">e {`${r.ganhoKwhAno >= 0 ? "+" : ""}${kwh(r.ganhoKwhAno)}`}</span>
          {r.ganhoRsAno != null && ` (≈ ${rs(r.ganhoRsAno)})`}. O menor vale se o consumo real das UCs for o compensado médio do Orange; o maior, se for o consumo compensável.
        </p>
      )}
      {r.sensibilidade?.descontandoOutras && (
        <p className="mt-2 text-sm">
          <span className="font-medium">
            Descontando o crédito que {r.sensibilidade.descontandoOutras.ucs} UC(s) já recebem de outras usinas: {`${r.sensibilidade.descontandoOutras.ganhoKwh >= 0 ? "+" : ""}${kwh(r.sensibilidade.descontandoOutras.ganhoKwh)}`}
          </span>
          {r.sensibilidade.descontandoOutras.ganhoRs != null && ` (≈ ${rs(r.sensibilidade.descontandoOutras.ganhoRs)})`}.
        </p>
      )}
      {q.length > 0 && (
        <ul className="mt-3 space-y-2 text-sm">
          {q.map((x) => (
            <li key={x.titulo} className="flex gap-2">
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", x.nivel === "atencao" ? "bg-analysis" : "bg-muted")} aria-hidden />
              <span>
                <span className="font-medium">{x.titulo}.</span> <span className="text-muted">{x.detalhe}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {atencao > 0 && <p className="mt-3 text-xs text-muted">Confira esses pontos no Orange antes de aplicar o rateio.</p>}
    </div>
  );
}

type LinhaConsumo = { competencia: string; relatorioKwh: number | null; unidadeRateio: Record<string, number> | null; fonte?: "unidadeRateio" | "relatorio" | null; kwh?: number | null };

const CAMPOS_UC: Record<string, string> = {
  Nr_EnergiaTotalConsumida_Kwh: "energia total consumida",
  Nr_ConsumoCompensavel_Kwh: "consumo compensável do mês",
  Nr_Saldo_Kwh: "saldo",
};

/** Consumo de cada mês do período: o que entra na conta (Energia Total Consumida da Unidade Rateio GD) e o do Relatório Gerencial. */
function ConsumoCompetencias({ linhas }: { linhas: LinhaConsumo[] }) {
  const outros = [...new Set(linhas.flatMap((l) => Object.keys(l.unidadeRateio ?? {})))].filter((k) => !CAMPOS_UC[k]);
  const conhecidos = Object.keys(CAMPOS_UC).filter((k) => linhas.some((l) => l.unidadeRateio?.[k] != null));
  return (
    <div className="rounded-2xl border border-border bg-background/40 p-5">
      <Rotulo>Consumo das UCs por mês</Rotulo>
      <p className="mt-2 text-xs text-muted">Consumo médio do modelo (C9 ÷ D9) = soma de todos os meses do período ÷ meses com consumo. Cada mês usa a &quot;Energia Total Consumida&quot; da página Unidade Rateio GD; sem ela, o consumo do Relatório Gerencial.</p>
      <div className="mt-3 overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-background/60 text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2 font-medium">Mês</th>
              <th className="px-3 py-2 text-right font-medium">Usado no modelo</th>
              <th className="px-3 py-2 text-right font-medium">Relatório Gerencial</th>
              {conhecidos.map((k) => (
                <th key={k} className="px-3 py-2 text-right font-medium">
                  Unidade Rateio GD: {CAMPOS_UC[k]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.competencia} className="border-t border-border">
                <td className="px-3 py-2">{mes(l.competencia)}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">
                  {l.kwh != null ? kwh(l.kwh) : l.relatorioKwh != null ? kwh(l.relatorioKwh) : "-"}
                  {l.fonte && <span className="block text-[11px] font-normal text-muted">{l.fonte === "unidadeRateio" ? "Unidade Rateio GD" : "Relatório Gerencial"}</span>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-muted">{l.relatorioKwh != null ? kwh(l.relatorioKwh) : "-"}</td>
                {conhecidos.map((k) => (
                  <td key={k} className="px-3 py-2 text-right tabular-nums text-muted">
                    {l.unidadeRateio?.[k] != null ? kwh(l.unidadeRateio[k]) : "-"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {outros.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-muted">Outros totais da página Unidade Rateio GD</summary>
          <ul className="mt-2 space-y-1">
            {outros.map((k) => (
              <li key={k} className="font-mono">
                {k}: {linhas.map((l) => `${mes(l.competencia)} ${l.unidadeRateio?.[k] != null ? num(l.unidadeRateio[k]) : "-"}`).join(" · ")}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Rotulo({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-primary-text">
      <span className="h-px w-5 bg-primary-text" aria-hidden />
      {children}
    </p>
  );
}

function Kpi({ titulo, valor, detalhe, tom }: { titulo: string; valor: string; detalhe?: React.ReactNode; tom?: "bom" | "alerta" }) {
  return (
    <div className="rounded-2xl border border-border bg-background/40 p-4">
      <p className="text-xs text-muted">{titulo}</p>
      <p className={cn("mt-1 text-2xl font-bold tracking-tight tabular-nums", tom === "bom" && "text-opportunity", tom === "alerta" && "text-attention")}>{valor}</p>
      {detalhe && <div className="mt-1 space-y-0.5 text-xs text-muted">{detalhe}</div>}
    </div>
  );
}

/**
 * Novo rateio de uma usina, sob demanda: escolher a usina já dispara a busca no Orange (último
 * Relatório Gerencial aprovado, UCs com saldo, geração e contrato) e o otimizador. O resultado
 * também abre na ferramenta abaixo, com gráficos e a tabela completa.
 */
export function RateioSobDemanda({ onAbrir }: { onAbrir: (files: File[]) => void }) {
  const [usinas, setUsinas] = useState<UsinaOrange[] | null>(null);
  const [erroLista, setErroLista] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState(false);
  const [escolhida, setEscolhida] = useState<UsinaOrange | null>(null);
  const [modoBase, setModoBase] = useState<"aprovado" | "mes">("aprovado");
  const [competencia, setCompetencia] = useState("");
  const [rodando, setRodando] = useState(false);
  const [res, setRes] = useState<Resposta | null>(null);
  const [historico, setHistorico] = useState<Guardado[]>([]);
  const [todas, setTodas] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);

  const carregarHistorico = () =>
    fetch("/api/admin/orange/rateio")
      .then((r) => r.json())
      .then((j: { rateios?: Guardado[] }) => setHistorico(j.rateios ?? []))
      .catch(() => {});

  useEffect(() => {
    fetch("/api/admin/orange/usinas")
      .then((r) => r.json())
      .then((j: { ok?: boolean; erro?: string; usinas?: UsinaOrange[] }) => (j.ok ? setUsinas(j.usinas ?? []) : setErroLista(j.erro ?? "Não foi possível listar as usinas do Orange.")))
      .catch(() => setErroLista("Não foi possível falar com o servidor."));
    carregarHistorico();
    const fora = (e: MouseEvent) => {
      if (caixa.current && !caixa.current.contains(e.target as Node)) setAberta(false);
    };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, []);

  const filtradas = useMemo(() => {
    const t = semAcento(busca)
      .replace(/\b(ufv|usina)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const lista = usinas ?? [];
    return (t ? lista.filter((u) => semAcento(`${u.nome} ${u.apelido} ${u.distribuidora}`).includes(t)) : lista).slice(0, 60);
  }, [usinas, busca]);

  async function fazerRateio(u: UsinaOrange) {
    setEscolhida(u);
    setBusca(u.nome);
    setAberta(false);
    setRodando(true);
    setRes(null);
    setTodas(false);
    try {
      const corpo = modoBase === "mes" && competencia ? { usinaId: u.id, competencia } : { usinaId: u.id };
      const r = await fetch("/api/admin/orange/rateio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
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

  async function copiarParecer(texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      /* navegador sem área de transferência */
    }
  }

  const r = res?.resumo;
  const planilha = res?.arquivos?.find((a) => a.tipo === "rateio");
  const base = res?.avisos?.find((a) => a.startsWith("Base:") || a.startsWith("Nenhum Relatório"));
  const outrosAvisos = (res?.avisos ?? []).filter((a) => a !== base);
  const mudancas = res?.mudancas ?? [];

  return (
    <section className="rounded-[28px] border border-primary/30 bg-card p-5 sm:p-6" aria-busy={rodando}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Rotulo>Rateio ótimo · Orange</Rotulo>
        <a href="/admin/rateio/memorial" className="text-xs text-primary-text underline">
          Memorial de cálculo e premissas
        </a>
      </div>
      <h2 className="mt-2 text-xl font-bold tracking-tight sm:text-2xl">Novo rateio de uma usina</h2>
      <p className="mt-1 max-w-3xl text-sm text-muted">Escolha a usina. O robô busca no Orange o último relatório aprovado, as UCs com saldo, a geração e o contrato, e calcula o rateio ótimo.</p>

      {erroLista ? (
        <p className="mt-4 rounded-xl border border-attention/40 bg-attention-soft px-4 py-3 text-sm text-attention">{erroLista}</p>
      ) : (
        <div className="mt-5 grid gap-3 lg:grid-cols-[1fr_auto]">
          <div ref={caixa} className="relative">
            <label className="sr-only" htmlFor="busca-usina">
              Usina
            </label>
            <div className="flex items-center gap-2 rounded-xl border border-border bg-background px-3 focus-within:border-primary">
              <Search className="size-4 shrink-0 text-muted" aria-hidden />
              <input
                id="busca-usina"
                role="combobox"
                aria-expanded={aberta}
                aria-controls="lista-usinas"
                value={busca}
                onChange={(e) => {
                  setBusca(e.target.value);
                  setAberta(true);
                }}
                onFocus={(e) => {
                  e.target.select();
                  setAberta(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && filtradas[0]) fazerRateio(filtradas[0]);
                  if (e.key === "Escape") setAberta(false);
                }}
                disabled={!usinas || rodando}
                placeholder={usinas ? `Buscar entre ${usinas.length} usinas (ex.: Pajeú, Ibotirama)` : "Carregando usinas do Orange…"}
                className="h-11 w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted"
                autoComplete="off"
              />
            </div>
            {aberta && usinas && (
              <ul id="lista-usinas" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-border bg-card p-1 shadow-xl" role="listbox">
                {filtradas.length ? (
                  filtradas.map((u) => (
                    <li key={u.id} role="option" aria-selected={escolhida?.id === u.id}>
                      <button type="button" onClick={() => fazerRateio(u)} className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-primary/10">
                        <span className="min-w-0 truncate">{u.nome}</span>
                        <span className="shrink-0 font-mono text-[11px] uppercase tracking-wider text-muted">{u.distribuidora}</span>
                      </button>
                    </li>
                  ))
                ) : (
                  <li className="px-3 py-2 text-sm text-muted">Nenhuma usina com esse nome.</li>
                )}
              </ul>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select value={modoBase} onChange={(e) => setModoBase(e.target.value as "aprovado" | "mes")} disabled={rodando} aria-label="Base do rateio" className="h-11 rounded-xl border border-border bg-background px-3 text-sm text-foreground">
              <option value="aprovado">Base: último relatório aprovado</option>
              <option value="mes">Base: escolher o mês</option>
            </select>
            {modoBase === "mes" && <input type="month" value={competencia} onChange={(e) => setCompetencia(e.target.value)} disabled={rodando} className="h-11 rounded-xl border border-border bg-background px-3 text-sm text-foreground" aria-label="Mês da base" />}
            {escolhida && !rodando && (
              <Button variant="secondary" onClick={() => fazerRateio(escolhida)}>
                <RotateCcw className="size-4" /> Refazer
              </Button>
            )}
          </div>
        </div>
      )}

      {rodando && (
        <div className="mt-5 flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/10 px-4 py-4 text-sm" role="status">
          <Loader2 className="size-5 shrink-0 animate-spin text-primary-text" aria-hidden />
          <div>
            <p className="font-medium">{escolhida?.nome}</p>
            <p className="text-xs text-muted">Buscando no Orange o relatório aprovado, as UCs, a geração e o contrato, e otimizando. Leva de 10 a 40 segundos.</p>
          </div>
        </div>
      )}

      {res && !res.ok && <p className="mt-5 rounded-xl border border-attention/40 bg-attention-soft px-4 py-3 text-sm text-attention">{res.erro}</p>}

      {res?.ok && r && (
        <div className="mt-6 space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="mr-2 text-lg font-semibold">{res.usina}</h3>
            <span className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted">Base {mes(res.competencia)}</span>
            <span className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted">{r.ucs} UCs</span>
            <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs", r.status === "Optimal" ? "border-opportunity/40 text-opportunity" : "border-border text-muted")}>
              {r.status === "Optimal" && <Check className="size-3" aria-hidden />}
              {r.metodo === "otimizado" ? (r.status === "Optimal" ? "Ótima para estes dados" : r.status) : "Regra proporcional"}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi titulo="Ganho em 12 meses" valor={`${r.ganhoKwhAno >= 0 ? "+" : ""}${kwh(r.ganhoKwhAno)}`} detalhe={
                <>
                  {r.ganhoRsAno != null && r.tarifaMediaKwh != null && (
                    <p>
                      <span className="font-medium text-foreground">≈ {rs(r.ganhoRsAno)}</span> a {r.tarifaMediaKwh.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} R$/kWh médio das UCs
                    </p>
                  )}
                  {r.sensibilidade && (
                    <p>
                      Cenário conservador: <span className="font-medium text-foreground">{`${r.sensibilidade.ganhoConservadorKwh >= 0 ? "+" : ""}${kwh(r.sensibilidade.ganhoConservadorKwh)}`}</span>
                    </p>
                  )}
                  <p>
                    Compensado: {kwh(r.compensadoAtualKwh)} → {kwh(r.compensadoPropostoKwh)}
                  </p>
                </>
              }
              tom={r.ganhoKwhAno > 0 ? "bom" : undefined}
            />
            <Kpi titulo="Saldo parado no fim" valor={kwh(r.saldoFinalPropostoKwh)} detalhe={`Com o rateio atual: ${kwh(r.saldoFinalAtualKwh)}`} tom={r.saldoFinalPropostoKwh < r.saldoFinalAtualKwh ? "bom" : undefined} />
            <Kpi
              titulo="Carga sobre o contrato"
              valor={r.cargaContratoPct != null ? pct(r.cargaContratoPct) : "Sem contrato"}
              detalhe={r.cargaContratoPct != null ? (r.planilha.agregarMesKwh > 0 ? `Meta 90%: cabe agregar ${kwh(r.planilha.agregarMesKwh)}/mês` : "Meta 90%: não agregar carga") : "Sem estimada no Orange"}
              tom={r.cargaContratoPct != null && r.cargaContratoPct > 100 ? "alerta" : undefined}
            />
            <Kpi titulo="Injeção média" valor={`${kwh(r.planilha.injecaoMesKwh)}/mês`} detalhe={r.planilha.contratadaMesKwh ? `Contrato: ${kwh(r.planilha.contratadaMesKwh)}/mês` : undefined} />
          </div>

          <Confiabilidade r={r} />

          <div>
            <Rotulo>Decisão do rateio</Rotulo>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(["retirar", "reduzir", "aumentar", "manter"] as const).map((a) => (
                <div key={a} className="rounded-2xl border border-border p-4">
                  <p className={cn("text-3xl font-bold tabular-nums", ACAO[a].cor)}>{r.acoes[a]}</p>
                  <p className="text-xs text-muted">{ACAO[a].plural}</p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-sm text-muted">
              <span className="font-medium text-foreground">Linha de corte: </span>
              {linhaDeCorte(r)}
            </p>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <EconomiaCard e={res.economia ?? null} />
            <AcompanhamentoCard a={res.acompanhamento ?? null} />
          </div>

          {!!res.consumoCompetencias?.length && <ConsumoCompetencias linhas={res.consumoCompetencias} />}

          {res.parecer && (
            <div className="rounded-2xl border border-border bg-background/40 p-5">
              <div className="flex items-center justify-between gap-3">
                <Rotulo>Parecer técnico</Rotulo>
                <Button size="sm" variant="ghost" onClick={() => copiarParecer(res.parecer!.texto)}>
                  {copiado ? <Check className="size-4" /> : <Copy className="size-4" />} {copiado ? "Copiado" : "Copiar"}
                </Button>
              </div>
              <p className="mt-3 whitespace-pre-line text-sm leading-relaxed">{res.parecer.texto}</p>
              <p className="mt-3 text-[11px] text-muted">{res.parecer.fonte === "llm" ? "Redigido pela IA com os totais do cálculo; os números são conferidos antes de aparecer." : "Texto padrão (IA indisponível no momento)."}</p>
            </div>
          )}

          {mudancas.length > 0 && (
            <div>
              <Rotulo>Mudanças por UC</Rotulo>
              <div className="mt-3 overflow-x-auto rounded-2xl border border-border">
                <table className="w-full text-sm sm:min-w-[680px]">
                  <thead className="bg-background/60 text-left text-xs text-muted">
                    <tr>
                      <th className="px-4 py-2 font-medium">UC</th>
                      <th className="px-4 py-2 font-medium">Ação</th>
                      <th className="hidden px-4 py-2 font-medium sm:table-cell">Motivo</th>
                      <th className="px-4 py-2 text-right font-medium">
                        <span className="sm:hidden">%</span>
                        <span className="hidden sm:inline">% atual → proposto</span>
                      </th>
                      <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Saldo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(todas ? mudancas : mudancas.slice(0, 12)).map((m) => (
                      <tr key={`${m.instalacao}-${m.apelido}`} className="border-t border-border">
                        <td className="px-4 py-2">
                          <span className="font-medium">{m.apelido || "UC"}</span> <span className="block font-mono text-xs text-muted sm:inline">{m.instalacao}</span>
                          <span className="block text-xs text-muted sm:hidden">{motivo(m)}</span>
                        </td>
                        <td className={cn("px-4 py-2 font-medium", ACAO[m.acao]?.cor)}>{ACAO[m.acao]?.rotulo ?? m.acao}</td>
                        <td className="hidden px-4 py-2 text-xs text-muted sm:table-cell">{motivo(m)}</td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          {pct(m.pctAtual)} → <span className="font-medium">{pct(m.pctProposto)}</span>
                        </td>
                        <td className="hidden px-4 py-2 text-right tabular-nums text-muted sm:table-cell">{m.saldoKwh ? kwh(m.saldoKwh) : "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {mudancas.length > 12 && (
                <button type="button" onClick={() => setTodas((v) => !v)} className="mt-2 text-xs text-primary-text underline">
                  {todas ? "Mostrar menos" : `Mostrar as ${mudancas.length} maiores mudanças`}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {planilha && (
              <Button onClick={() => baixar(planilha)}>
                <Download className="size-4" /> Baixar planilha do rateio
              </Button>
            )}
            <Button variant="secondary" onClick={() => onAbrir((res.arquivos ?? []).filter((a) => a.tipo !== "ucs").map(arquivo))}>
              Abrir de novo na ferramenta
            </Button>
            <span className="text-xs text-muted">Gráficos e a tabela completa ficam abaixo, na aba da usina.</span>
          </div>

          {(base || outrosAvisos.length > 0) && (
            <ul className="space-y-1 border-t border-border pt-4 text-xs text-muted">
              {base && <li>{base}</li>}
              {outrosAvisos.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {historico.length > 0 && (
        <details className="mt-6 border-t border-border pt-4 text-sm">
          <summary className="cursor-pointer text-xs text-muted">Rateios anteriores ({historico.length})</summary>
          <ul className="mt-3 space-y-1.5 text-xs">
            {historico.slice(0, 20).map((h) => (
              <li key={h.chave} className="flex flex-wrap items-center gap-x-3">
                <a className="font-medium text-primary-text underline" href={`/api/admin/orange/arquivo?chave=${encodeURIComponent(h.chave)}`}>
                  {h.usina}
                </a>
                <span className="text-muted">
                  base {mes(h.competencia)} · {h.ucs} UCs · {h.ganhoKwhAno >= 0 ? "+" : ""}
                  {kwh(h.ganhoKwhAno)}
                  {h.ganhoRsAno != null ? ` (≈ ${rs(h.ganhoRsAno)})` : ""} · {h.retirar} saem · {new Date(h.em).toLocaleString("pt-BR")}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
