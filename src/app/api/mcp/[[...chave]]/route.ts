import { createMcpHandler } from "mcp-handler";
import { chaveConfere } from "@/modules/rateio-gd/mcp-chave";
import { registrarFerramentas } from "@/modules/rateio-gd/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// coletar_base roda uma rodada da coleta (até ~50 s)
export const maxDuration = 60;

const handler = createMcpHandler(registrarFerramentas, {
  serverInfo: { name: "aferi-rateio-gd", version: "1.0.0" },
  instructions:
    "Rateio Inteligente GD da Aferi: dados do sistema de origem lidos pelo robô (somente leitura) e guardados no banco da Aferi. Empresa padrão: ALFA. Comece por situacao_coleta; para a competência use rateio_da_competencia e usinas_agressoras (curva ABC da perda evitável da ALFA e economia do novo rateio, com ações pelas regras); detalhe_usina para uma usina; dossie_pdf para o prontuário executivo em PDF (atual × clássico × otimizado); cadastros_duplicados para as UCs com rateio em mais de uma usina na base e o acompanhamento da correção; cenario_estavel para comparar em R$ a regra ALFA com o cenário Estável no consumo real de 6 meses; coletar_base e coletar_historico_faturas para buscar dados novos na base (só consulta).",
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
