import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { listarDuplicados } from "@/modules/rateio-gd/duplicados-banco";
import { empresaPedida } from "@/modules/rateio-gd/empresa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Cadastros duplicados na base (só leitura): abertos e corrigidos nos últimos 90 dias. */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const empresa = empresaPedida(new URL(req.url).searchParams.get("empresa"));
    return json({ ok: true, empresa, ...(await listarDuplicados(empresa)) });
  } catch (err) {
    return errorResponse(err);
  }
}
