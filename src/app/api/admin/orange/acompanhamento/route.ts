import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { atualizarCarteira, lerCarteira } from "@/modules/orange/acompanhamento-carteira";
import { clienteLogado, ErroOrange } from "@/modules/orange/cliente";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Último acompanhamento guardado (previsto × realizado e economia das usinas já rateadas). */
export async function GET() {
  try {
    await requireAdmin();
    return json({ ok: true, carteira: await lerCarteira() });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Atualiza o acompanhamento agora, lendo o Orange (só consulta). Continua de onde parou se faltar tempo. */
export async function POST() {
  try {
    await requireAdmin();
    return json({ ok: true, carteira: await atualizarCarteira(await clienteLogado()) });
  } catch (err) {
    if (err instanceof ErroOrange) return json({ ok: false, erro: err.message });
    return errorResponse(err);
  }
}
