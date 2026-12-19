import "server-only";
/**
 * Motor do rateio (Rust/wasm) também no servidor: a rotina diária calcula e salva o rateio
 * sem precisar abrir a tela. O mesmo wasm da tela (public/rateio-gd/pkg) é lido do disco.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { calcularRateio, initSync, paramsPadrao, versao } from "../../../public/rateio-gd/pkg/rateio_core.js";

let pronto: Promise<void> | null = null;

async function iniciar() {
  const bytes = await readFile(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm"));
  initSync({ module: bytes });
}

export interface Motor {
  calcular<T = ResultadoMotor>(entrada: unknown): T;
  params(): Record<string, unknown>;
  versao(): string;
}

export interface ResultadoMotor {
  competencia: string;
  params: { metodo: string } & Record<string, unknown>;
  kpis: Record<string, number>;
  usinas: unknown[];
  linhas: unknown[];
  validacoes: { severidade: string; codigo: string; descricao: string }[];
  [k: string]: unknown;
}

export async function motor(): Promise<Motor> {
  pronto ??= iniciar().catch((e) => {
    pronto = null;
    throw e;
  });
  await pronto;
  return {
    calcular: (entrada) => JSON.parse(calcularRateio(JSON.stringify(entrada))),
    params: () => JSON.parse(paramsPadrao()),
    versao: () => versao(),
  };
}
