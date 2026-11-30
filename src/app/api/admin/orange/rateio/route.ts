import { z } from "zod";
import { errorResponse, json } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/admin";
import { clienteLogado, ErroOrange } from "@/modules/orange/cliente";
import { guardarRateio, listarRateios } from "@/modules/orange/historico-rateios";
import { rateioSobDemanda } from "@/modules/orange/sob-demanda";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const corpo = z.object({ usinaId: z.number().int().positive(), competencia: z.string().regex(/^\d{4}-\d{2}$/).optional() });

/** Rateio ótimo de uma usina, sob demanda, a partir do último Relatório Gerencial aprovado (ou da competência pedida). */
export async function POST(req: Request) {
  try {
    await requireAdmin();
    const { usinaId, competencia } = corpo.parse(await req.json());
    // rateios anteriores desta usina: o novo resultado mostra quanto o último bateu no Orange
    const anteriores = (await listarRateios()).filter((h) => h.usinaId === usinaId);
    const r = await rateioSobDemanda(await clienteLogado(), usinaId, competencia, anteriores);
    if (!r.ok) return json(r);
    const planilha = r.arquivos.find((a) => a.tipo === "rateio");
    const detalhe = {
      periodo: r.periodo,
      planilha: r.resumo.planilha,
      saldoFinalAtualKwh: r.resumo.saldoFinalAtualKwh,
      saldoFinalPropostoKwh: r.resumo.saldoFinalPropostoKwh,
      acoes: r.resumo.acoes,
      sensibilidade: r.resumo.sensibilidade,
      qualidade: r.resumo.qualidade.map((q) => q.titulo),
      consumoCompetencias: r.consumoCompetencias,
      avisos: r.avisos.filter((a) => !a.startsWith("Base:")),
    };
    const guardado = planilha ? await guardarRateio(usinaId, r.usina, r.competencia, r.resumo, Buffer.from(planilha.base64, "base64"), detalhe) : null;
    return json({ ...r, guardado: Boolean(guardado) });
  } catch (err) {
    if (err instanceof ErroOrange) return json({ ok: false, erro: err.message });
    return errorResponse(err);
  }
}

/** Últimos rateios guardados (para baixar de novo). */
export async function GET() {
  try {
    await requireAdmin();
    return json({ ok: true, rateios: await listarRateios() });
  } catch (err) {
    return errorResponse(err);
  }
}
