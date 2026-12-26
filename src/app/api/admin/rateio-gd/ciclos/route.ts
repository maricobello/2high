import { z } from "zod";
import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { lerCiclo, listarCiclos, salvarCiclo, SemBanco } from "@/modules/rateio-gd/banco";
import { ehImportada, NAO_GRAVA } from "@/modules/rateio-gd/gravacao";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Ciclo = z.object({
  competencia: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  fonte: z.string().min(1).max(120),
  resultado: z
    .object({
      params: z.object({ metodo: z.string().max(40) }).passthrough(),
      kpis: z.record(z.string(), z.unknown()),
      usinas: z.array(z.unknown()).max(2000),
      linhas: z.array(z.unknown()).max(100_000),
    })
    .passthrough(),
});

/** Rateios salvos (mais recentes primeiro) ou um rateio pelo id. */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const id = Number(new URL(req.url).searchParams.get("id"));
    if (id > 0) {
      const c = await lerCiclo(id);
      return c ? json({ ok: true, ciclo: c }) : json({ ok: false, erro: "Rateio não encontrado." }, 404);
    }
    return json({ ok: true, ciclos: await listarCiclos() });
  } catch (err) {
    if (err instanceof SemBanco) return json({ ok: false, erro: err.message });
    return errorResponse(err);
  }
}

/** Salva o rateio calculado na tela (o cálculo roda no navegador, no motor Rust/wasm). */
export async function POST(req: Request) {
  try {
    const s = await requireAdmin();
    const c = Ciclo.parse(await req.json());
    if (ehImportada(c.fonte)) return json({ ok: false, erro: NAO_GRAVA }, 422);
    const r = c.resultado;
    const id = await salvarCiclo({
      competencia: c.competencia,
      metodo: r.params.metodo,
      fonte: c.fonte,
      params: r.params,
      kpis: r.kpis,
      resultado: r,
      usinas: r.usinas.length,
      ucs: r.linhas.length,
      criadoPor: s.email,
    });
    return json({ ok: true, id });
  } catch (err) {
    if (err instanceof SemBanco) return json({ ok: false, erro: err.message });
    return errorResponse(err);
  }
}
