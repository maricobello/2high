import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { competenciaAnterior, ultimaColeta } from "@/modules/base/coleta";
import { listarCiclos, SemBanco } from "@/modules/rateio-gd/banco";
import { rateioDoDia } from "@/modules/rateio-gd/automatico";
import { cicloDaEmpresa, empresaPedida } from "@/modules/rateio-gd/empresa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Situação da rotina diária: última leitura da base e último rateio automático. */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const empresa = empresaPedida(new URL(req.url).searchParams.get("empresa"));
    const [coleta, ciclos] = await Promise.all([ultimaColeta().catch(() => null), listarCiclos(40).catch(() => [])]);
    const auto = ciclos.find((c) => c.criadoPor === "rotina" && cicloDaEmpresa(c.fonte, empresa)) ?? null;
    return json({
      ok: true,
      competencia: competenciaAnterior(),
      coleta: coleta
        ? { competencia: coleta.competencia, em: coleta.em, usinas: coleta.usinas ?? null, pendentes: (coleta.pendentes ?? 0) + (coleta.pendentesUcs ?? 0), erros: coleta.erros.slice(0, 5) }
        : null,
      rateio: auto,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Roda agora o rateio automático com os dados já guardados (não lê a base). */
export async function POST(req: Request) {
  try {
    await requireAdmin();
    const { competencia, empresa } = (await req.json().catch(() => ({}))) as { competencia?: string; empresa?: string };
    const comp = competencia && /^\d{4}-(0[1-9]|1[0-2])$/.test(competencia) ? competencia : competenciaAnterior();
    const r = await rateioDoDia(comp, empresaPedida(typeof empresa === "string" ? empresa : undefined));
    return r ? json({ ok: true, ...r }) : json({ ok: false, erro: "Sem UCs da base guardadas: rode a coleta primeiro." });
  } catch (err) {
    if (err instanceof SemBanco) return json({ ok: false, erro: err.message });
    return errorResponse(err);
  }
}
