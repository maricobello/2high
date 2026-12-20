import "server-only";
/**
 * Chave do servidor MCP (Claude → Rateio GD). Sai do AUTH_SECRET por HMAC, então não há
 * segredo novo para guardar; quem tem o login de admin vê a chave na tela. Para trocar a chave
 * sem mexer no login, defina MCP_TOKEN na Vercel (tem prioridade) ou mude a VERSAO abaixo.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

const VERSAO = "aferi-mcp-v1";

export function chaveMcp(): string | null {
  const fixa = (process.env.MCP_TOKEN ?? "").trim();
  if (fixa.length >= 24) return fixa;
  if (!env.authSecret) return null;
  return createHmac("sha256", env.authSecret).update(VERSAO).digest("base64url").slice(0, 40);
}

const igual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** A requisição traz a chave? Cabeçalho Authorization: Bearer (Claude Code) ou no caminho da URL (conector do claude.ai). */
export function chaveConfere(req: Request, chaveDoCaminho?: string): boolean {
  const certa = chaveMcp();
  if (!certa) return false;
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim();
  return [bearer, chaveDoCaminho].some((c) => !!c && igual(c, certa));
}
