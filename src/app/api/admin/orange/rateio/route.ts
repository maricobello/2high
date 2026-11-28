import { z } from "zod";
import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { clienteLogado, ErroOrange } from "@/modules/orange/cliente";
import { rateioSobDemanda } from "@/modules/orange/sob-demanda";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const corpo = z.object({ usinaId: z.number().int().positive(), competencia: z.string().regex(/^\d{4}-\d{2}$/).optional() });

/** Rateio ótimo de uma usina, sob demanda, a partir do último Relatório Gerencial aprovado (ou da competência pedida). */
export async function POST(req: Request) {
  try {
    await requireAdmin();
    const { usinaId, competencia } = corpo.parse(await req.json());
    return json(await rateioSobDemanda(await clienteLogado(), usinaId, competencia));
  } catch (err) {
    if (err instanceof ErroOrange) return json({ ok: false, erro: err.message });
    return errorResponse(err);
  }
}
