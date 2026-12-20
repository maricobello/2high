import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { entradaDoBanco, SemBanco } from "@/modules/rateio-gd/banco";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Entrada do motor de rateio montada com o que o robô guardou da base (só leitura). */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const q = new URL(req.url).searchParams;
    const comp = q.get("competencia") ?? "";
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(comp)) return json({ ok: false, erro: "Competência inválida (AAAA-MM)." }, 400);
    return json({ ok: true, ...(await entradaDoBanco(comp, q.get("empresa") ?? undefined)) });
  } catch (err) {
    if (err instanceof SemBanco) return json({ ok: false, erro: err.message });
    return errorResponse(err);
  }
}
