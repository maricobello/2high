import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { chaveMcp } from "@/modules/rateio-gd/mcp-chave";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Dados para conectar o Claude ao servidor MCP (só para o admin logado). */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const chave = chaveMcp();
    if (!chave) return json({ ok: false, erro: "AUTH_SECRET não configurado na Vercel." });
    const origem = new URL(req.url).origin;
    return json(
      { ok: true, url: `${origem}/api/mcp`, urlComChave: `${origem}/api/mcp/${chave}`, chave },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
