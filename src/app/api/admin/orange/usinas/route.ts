import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { clienteLogado, ErroOrange } from "@/modules/orange/cliente";
import { listarUsinas } from "@/modules/orange/gd";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Usinas de GD do usuário no Orange (para escolher qual ratear). */
export async function GET() {
  try {
    await requireAdmin();
    const usinas = await listarUsinas(await clienteLogado());
    usinas.sort((a, b) => Number(/\bTIM\b/i.test(b.nome)) - Number(/\bTIM\b/i.test(a.nome)) || a.nome.localeCompare(b.nome, "pt-BR"));
    return json({ ok: true, usinas });
  } catch (err) {
    if (err instanceof ErroOrange) return json({ ok: false, erro: err.message });
    return errorResponse(err);
  }
}
