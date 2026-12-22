import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { acompanhamentoDoUltimoRateio, SemBanco } from "@/modules/rateio-gd/banco";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Saldo real × planejado por usina desde o último rateio salvo, com o re-rateio agendado de cada uma. */
export async function GET() {
  try {
    await requireAdmin();
    return json({ ok: true, ...(await acompanhamentoDoUltimoRateio()) });
  } catch (err) {
    if (err instanceof SemBanco) return json({ ok: false, erro: err.message });
    return errorResponse(err);
  }
}
