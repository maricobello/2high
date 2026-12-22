import { z } from "zod";
import { getAdminSession } from "@/modules/auth/admin";
import { gerarDossiePdf } from "@/modules/rateio-gd/dossie-servidor";
import { empresaPedida } from "@/modules/rateio-gd/empresa";
import { chaveConfere } from "@/modules/rateio-gd/mcp-chave";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Params = z.object({
  competencia: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  empresa: z.string().max(40).optional(),
  metodo: z.enum(["classico", "otimizado", "personalizado"]).optional(),
});

const erro = (status: number, msg: string) => Response.json({ ok: false, erro: msg }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Prontuário do rateio em PDF, gerado no servidor com os dados guardados da base (só leitura).
 * Abre para o admin logado (cookie) ou com a chave do MCP no cabeçalho Authorization: Bearer.
 */
export async function GET(req: Request) {
  const autorizado = chaveConfere(req) || !!(await getAdminSession().catch(() => null));
  if (!autorizado) return erro(401, "não autorizado: entre no admin da Aferi ou use a chave do MCP");
  const q = Params.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) return erro(400, "parâmetros inválidos: competencia=AAAA-MM, empresa (ex.: ALFA ou *), metodo=classico|otimizado|personalizado");
  try {
    const d = await gerarDossiePdf({ ...q.data, empresa: empresaPedida(q.data.empresa) });
    if (!d) return erro(404, "sem UCs guardadas para esta empresa e competência; rode a coleta da base");
    return new Response(Buffer.from(d.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${d.nome}"`,
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
        "X-Prontuario": d.numero,
        "X-Folhas": String(d.folhas),
      },
    });
  } catch (e) {
    console.error("dossiê PDF", e);
    return erro(500, "não foi possível gerar o PDF");
  }
}
