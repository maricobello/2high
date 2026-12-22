import { createMcpHandler } from "mcp-handler";
import { chaveConfere } from "@/modules/rateio-gd/mcp-chave";
import { registrarFerramentas } from "@/modules/rateio-gd/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// motor + PDF podem levar alguns segundos
export const maxDuration = 60;

const handler = createMcpHandler(registrarFerramentas, {
  serverInfo: { name: "aferi-rateio-gd", version: "1.0.0" },
  instructions:
    "Rateio Inteligente GD (protótipo com dados fictícios). Empresas: ALFA (padrão) e BETA. Comece por situacao; para a competência use rateio_da_competencia e usinas_agressoras (curva ABC da perda evitável e economia do novo rateio, com ações pelas regras); detalhe_usina para uma usina; dossie_pdf para o prontuário executivo em PDF (atual × clássico × otimizado); cadastros_duplicados para as UCs com rateio em mais de uma usina; cenario_estavel para comparar em R$ a regra padrão com o cenário Estável no consumo de 6 meses.",
});

/**
 * Servidor MCP (Streamable HTTP). Chave no cabeçalho Authorization: Bearer (Claude Code) ou no
 * caminho, /api/mcp/<chave> (conector do claude.ai). Sem chave: 401, sem dizer nada dos dados.
 */
async function atender(req: Request, ctx: { params: Promise<{ chave?: string[] }> }) {
  const { chave } = await ctx.params;
  if (!chaveConfere(req, chave?.[0])) {
    return Response.json({ error: "não autorizado" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  return handler(req);
}

export { atender as GET, atender as POST, atender as DELETE };
