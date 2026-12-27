/**
 * Aplicativo offline do Rateio GD: responde no navegador às mesmas rotas /api/... que o site usa,
 * com a carteira simulada montada aqui mesmo (sem servidor, sem internet, sem banco).
 * Os rateios salvos da carteira simulada ficam no localStorage, que some ao fechar a janela InPrivate; planilha importada nunca é gravada.
 * O MCP precisa do servidor e fica de fora.
 */
/** Mesma fonte da rotina do site (cicloDaEmpresa lê a empresa dela). */
const FONTE_ROTINA = "Rateio automático";

interface MotorWasm {
  default: (o: { module_or_path: URL }) => Promise<unknown>;
  calcularRateio: (entrada: string) => string;
  paramsPadrao: () => string;
}
let motorPronto: Promise<MotorWasm> | null = null;
/** O mesmo motor (Rust/wasm) que a tela usa; o caminho é resolvido em tempo de execução, fora do pacote. */
function motor(): Promise<MotorWasm> {
  const js = new URL("/rateio-gd/pkg/rateio_core.js", location.href).href;
  motorPronto ??= (import(/* @vite-ignore */ js) as Promise<MotorWasm>).then(async (m) => {
    await m.default({ module_or_path: new URL("/rateio-gd/pkg/rateio_core_bg.wasm", location.href) });
    return m;
  });
  return motorPronto;
}

import { acompanhamentoDoPlano, entradaDoBanco } from "@/modules/rateio-gd/banco";
import { acharDuplicados } from "@/modules/rateio-gd/duplicados";
import { cicloDaEmpresa, empresaPedida, TODAS_EMPRESAS } from "@/modules/rateio-gd/empresa";
import { ehImportada, NAO_GRAVA } from "@/modules/rateio-gd/gravacao";
import { competenciaAnterior, resumoSimulado } from "@/modules/rateio-gd/simulado";

declare global {
  interface Window {
    RGD_OFFLINE?: boolean;
  }
}
window.RGD_OFFLINE = true;

interface UsinaSalva {
  id: string | number;
  nome: string;
  saldoPlanejadoKwh?: number[];
  proximoRateio?: string;
  mesesParaZerar?: number | null;
  horizonteMeses?: number;
}
interface Guardado {
  id: number;
  competencia: string;
  metodo: string;
  fonte: string;
  usinas: number;
  ucs: number;
  kpis: Record<string, unknown>;
  criadoPor: string;
  criadoEm: string;
  resultado: { params?: Record<string, unknown>; usinas?: UsinaSalva[]; linhas?: unknown[]; kpis?: Record<string, unknown> };
  params: Record<string, unknown>;
}

const CHAVE = "rgd-offline-ciclos";
const MAX_GUARDADOS = 8;
const COMPETENCIA = /^\d{4}-(0[1-9]|1[0-2])$/;

function ler(): Guardado[] {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
/** Grava a lista; sem espaço, descarta os mais antigos até caber. */
function gravar(lista: Guardado[]): boolean {
  for (let l = lista; l.length; l = l.slice(0, -1)) {
    try {
      localStorage.setItem(CHAVE, JSON.stringify(l));
      return true;
    } catch {
      /* cheio: tenta com menos */
    }
  }
  return false;
}
// versões antigas guardavam a última planilha importada e os rateios dela: apaga o que ficou neste computador
localStorage.removeItem("rgd-offline-importada");
const simulados = ler().filter((c) => !ehImportada(String(c.fonte)));
if (simulados.length < ler().length && !gravar(simulados)) localStorage.removeItem(CHAVE);

const resumo = (g: Guardado) => {
  const c: Partial<Guardado> = { ...g };
  delete c.resultado;
  delete c.params;
  return c;
};
const resposta = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

async function responder(url: URL, init?: RequestInit): Promise<Response> {
  const metodo = (init?.method || "GET").toUpperCase();
  const q = url.searchParams;
  switch (url.pathname) {
    case "/api/admin/rateio-gd/entrada": {
      const comp = q.get("competencia") ?? "";
      if (!COMPETENCIA.test(comp)) return resposta({ ok: false, erro: "Competência inválida (AAAA-MM)." }, 400);
      return resposta({ ok: true, ...(await entradaDoBanco(comp, q.get("empresa") ?? undefined)) });
    }
    case "/api/admin/rateio-gd/ciclos": {
      if (metodo === "POST") {
        const c = JSON.parse(String(init?.body ?? "{}")) as { competencia?: string; fonte?: string; resultado?: Guardado["resultado"] };
        const r = c.resultado;
        if (!c.competencia || !COMPETENCIA.test(c.competencia) || !r) return resposta({ ok: false, erro: "Rateio inválido." }, 400);
        if (ehImportada(String(c.fonte ?? ""))) return resposta({ ok: false, erro: NAO_GRAVA }, 422);
        const lista = ler();
        const id = Math.max(0, ...lista.map((x) => x.id)) + 1;
        const novo: Guardado = {
          id,
          competencia: c.competencia,
          metodo: String(r.params?.metodo ?? ""),
          fonte: String(c.fonte ?? ""),
          usinas: r.usinas?.length ?? 0,
          ucs: r.linhas?.length ?? 0,
          kpis: r.kpis ?? {},
          criadoPor: "este computador",
          criadoEm: new Date().toISOString(),
          resultado: r,
          params: r.params ?? {},
        };
        if (!gravar([novo, ...lista].slice(0, MAX_GUARDADOS))) return resposta({ ok: false, erro: "Sem espaço neste computador para guardar o rateio." });
        return resposta({ ok: true, id });
      }
      const id = Number(q.get("id"));
      if (id > 0) {
        const c = ler().find((x) => x.id === id);
        return c ? resposta({ ok: true, ciclo: { resultado: c.resultado, params: c.params } }) : resposta({ ok: false, erro: "Rateio não encontrado." }, 404);
      }
      return resposta({ ok: true, ciclos: ler().map(resumo) });
    }
    case "/api/admin/rateio-gd/automatico": {
      if (metodo === "POST") return resposta(await rateioAutomatico(JSON.parse(String(init?.body ?? "{}"))));
      const empresa = empresaPedida(q.get("empresa"));
      const auto = ler().find((c) => c.criadoPor === "rotina" && cicloDaEmpresa(c.fonte, empresa));
      return resposta({ ok: true, competencia: competenciaAnterior(), carteira: resumoSimulado(), rateio: auto ? resumo(auto) : null });
    }
    case "/api/admin/rateio-gd/acompanhamento": {
      const c = ler()[0];
      if (!c) return resposta({ ok: true, plano: null, linhas: [], atual: null });
      const plano = {
        id: c.id,
        competencia: c.competencia,
        mesesAteVigencia: Number(c.params?.mesesAteVigencia ?? 1) || 0,
        usinas: (c.resultado.usinas ?? []).map((u) => ({
          id: String(u.id),
          nome: u.nome,
          saldoPlanejadoKwh: u.saldoPlanejadoKwh,
          proximoRateio: u.proximoRateio,
          mesesParaZerar: u.mesesParaZerar,
          horizonteMeses: u.horizonteMeses,
        })),
      };
      return resposta({ ok: true, ...acompanhamentoDoPlano(plano) });
    }
    case "/api/admin/rateio-gd/duplicados": {
      // calculados na hora sobre a foto (sem histórico de correção, que só o banco do site guarda)
      const empresa = empresaPedida(q.get("empresa"));
      const dados = await entradaDoBanco(competenciaAnterior(), empresa);
      const e = dados.entrada;
      if (!e) return resposta({ ok: true, empresa, abertas: [], corrigidas: [] });
      const nomes = new Map(e.usinas.map((u) => [u.id, u.nome]));
      const comp = dados.competenciaDados ?? competenciaAnterior();
      const hoje = new Date().toISOString();
      const abertas = acharDuplicados(e.ucs, (id) => nomes.get(id) ?? `Usina ${id}`).map((d) => ({ ...d, competencia: comp, primeiraVez: hoje, ultimaVez: hoje, corrigidaEm: null }));
      return resposta({ ok: true, empresa, abertas, corrigidas: [] });
    }
    case "/api/admin/mcp":
      return resposta({ ok: false, erro: "O conector do Claude precisa do servidor e não existe no aplicativo offline." });
    default:
      return resposta({ ok: false, erro: "Recurso indisponível no aplicativo offline." }, 404);
  }
}

/** "Gerar rateio": monta a entrada da carteira simulada, roda o motor e guarda (substitui o automático anterior da mesma competência e empresa). */
async function rateioAutomatico(corpo: { competencia?: string; empresa?: string }) {
  const comp = corpo.competencia && COMPETENCIA.test(corpo.competencia) ? corpo.competencia : competenciaAnterior();
  const dados = await entradaDoBanco(comp, typeof corpo.empresa === "string" ? corpo.empresa : undefined);
  const empresa = dados.empresa;
  if (!dados.entrada || !dados.entrada.ucs.length) return { ok: false, erro: "Sem UCs simuladas para a competência." };
  const m = await motor();
  const r = JSON.parse(m.calcularRateio(JSON.stringify({ ...dados.entrada, params: JSON.parse(m.paramsPadrao()) }))) as Guardado["resultado"] & {
    params: Record<string, unknown>;
    validacoes: { severidade: string }[];
  };
  const fonte = `${FONTE_ROTINA} · ${empresa === TODAS_EMPRESAS ? "todas as empresas" : empresa} · foto ${dados.competenciaDados?.slice(5)}/${dados.competenciaDados?.slice(0, 4)}`;
  const lista = ler().filter((c) => !(c.criadoPor === "rotina" && c.competencia === comp && cicloDaEmpresa(c.fonte, empresa)));
  const id = Math.max(0, ...ler().map((x) => x.id)) + 1;
  const novo: Guardado = {
    id,
    competencia: comp,
    metodo: String(r.params.metodo ?? ""),
    fonte,
    usinas: r.usinas?.length ?? 0,
    ucs: r.linhas?.length ?? 0,
    kpis: r.kpis ?? {},
    criadoPor: "rotina",
    criadoEm: new Date().toISOString(),
    resultado: { ...r, avisosDados: dados.avisos, previsao: dados.previsao } as Guardado["resultado"],
    params: { ...r.params, empresa },
  };
  if (!gravar([novo, ...lista].slice(0, MAX_GUARDADOS))) return { ok: false, erro: "Sem espaço neste computador para guardar o rateio." };
  return { ok: true, id, ucs: novo.ucs, usinas: novo.usinas, erros: r.validacoes.filter((v) => v.severidade === "erro").length, empresa };
}

const fetchOriginal = window.fetch.bind(window);
window.fetch = async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const href = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
  const url = new URL(href, location.href);
  if (url.origin === location.origin && url.pathname.startsWith("/api/")) {
    try {
      return await responder(url, init);
    } catch (e) {
      return resposta({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
    }
  }
  return fetchOriginal(entrada, init);
};

// avisa o executável que a janela segue aberta (ele fecha sozinho quando os avisos param)
const vivo = () => void fetchOriginal("/__vivo", { cache: "no-store" }).catch(() => undefined);
vivo();
setInterval(vivo, 15_000);
