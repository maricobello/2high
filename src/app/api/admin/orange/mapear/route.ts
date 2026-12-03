import { z } from "zod";
import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { clienteLogado, ErroOrange } from "@/modules/orange/cliente";
import { listarUsinas } from "@/modules/orange/gd";
import { mapearOrange } from "@/modules/orange/mapear";
import { storage } from "@/modules/storage";

const MAPA = "orange/mapa.json";
async function guardarMapa(m: unknown) {
  const s = storage();
  await s.remove(MAPA).catch(() => {});
  await s.save(MAPA, Buffer.from(JSON.stringify(m), "utf8"), "application/json");
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const corpo = z.object({ extras: z.array(z.string().regex(/^\/[\w\-/]+(\?[\w=&%\-.]*)?$/).max(200)).max(10).default([]) });

/** Entra no Orange e devolve a estrutura das telas de GD (sem dados de cliente nem tokens). */
export async function POST(req: Request) {
  try {
    await requireAdmin();
    const { extras } = corpo.parse(await req.json().catch(() => ({})));
    const c = await clienteLogado();
    // inclui a ficha de uma usina (abas Dados Gerais, Geração, Clientes...) para mapear as abas
    const uma = (await listarUsinas(c).catch(() => []))[0];
    const mapa = await mapearOrange(c, uma ? [...extras, `/CadastroUsinaGD/Editar/${uma.id}`] : extras);
    const resposta = { ok: true, geradoEm: new Date().toISOString(), ...mapa };
    // guarda o mapa (só estrutura das telas, sem dados de cliente) para consulta posterior
    await guardarMapa(resposta).catch(() => {});
    return json(resposta);
  } catch (err) {
    if (err instanceof ErroOrange) return json({ ok: false, erro: err.message }, { status: 200 });
    return errorResponse(err);
  }
}
