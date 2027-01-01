import { NextResponse } from "next/server";
import { getAdminSession } from "@/modules/auth/admin";
import { paginaRateioGd } from "@/modules/rateio-gd/pagina";

export const dynamic = "force-dynamic";

/**
 * Módulo Rateio GD (tela inteira, fora do layout do painel).
 * A página é estática (public/rateio-gd); os dados vêm de /api/admin/rateio-gd, só para admin.
 */
const V = "110"; // muda junto com os arquivos de public/rateio-gd para furar o cache

const HTML = paginaRateioGd({ v: V });

export async function GET(req: Request) {
  if (!(await getAdminSession())) {
    const url = new URL("/admin/login", req.url);
    url.searchParams.set("next", "/admin/rateio-gd");
    return NextResponse.redirect(url);
  }
  return new NextResponse(HTML, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" },
  });
}
