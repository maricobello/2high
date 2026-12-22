import "server-only";
/**
 * Servidor MCP do Rateio GD: liga o Claude à ferramenta que lê a base (somente leitura) e
 * guarda no banco da Aferi. As ferramentas leem o banco e rodam o mesmo motor da tela; a única
 * que fala com a base é coletar_base, e só lê (guarda conferirSomenteLeitura no cliente).
 */
import { z } from "zod";
import type { createMcpHandler } from "mcp-handler";
import { env } from "@/lib/env";
import { coletar, coletarHistoricoFaturas, competenciaAnterior, lerConfig, mesesAntes, ultimaColeta } from "@/modules/base/coleta";
import { rateioDoDia } from "./automatico";
import { acompanhamentoDoUltimoRateio, entradaDoBanco, listarCiclos } from "./banco";
import { cicloDaEmpresa, EMPRESA_PADRAO, empresaPedida } from "./empresa";
import { listarDuplicados } from "./duplicados-banco";
import { motor, type CenarioBacktest } from "./motor";
import { getSql } from "@/modules/db/postgres";
import { detalheUsina, resumoAgressoras, resumoRateio } from "./resumo-mcp";

type Servidor = Parameters<Parameters<typeof createMcpHandler>[0]>[0];

const COMP = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .optional()
  .describe("Competência AAAA-MM (padrão: o mês fechado anterior).");
const EMPRESA = z.string().max(40).optional().describe('Empresa pelo cadastro da base (primeira palavra do nome da usina). Padrão "ALFA"; "*" = todas.');
const METODO = z.enum(["classico", "otimizado", "personalizado"]).optional().describe("Método do percentual: classico (fórmula da ALFA), otimizado (water-filling) ou personalizado (ótimo por UC em R$: consumo sazonal, tarifa, saldo e injeção prevista).");

const texto = (o: unknown) => ({ content: [{ type: "text" as const, text: typeof o === "string" ? o : JSON.stringify(o, null, 1) }] });
const falha = (msg: string) => ({ ...texto(msg), isError: true });

/** Roda o motor nos dois métodos com os dados guardados da competência e empresa. */
export async function calcular(competencia: string | undefined, empresa: string | undefined, metodo?: "classico" | "otimizado" | "personalizado", reincluirSaldoMeses?: number) {
  const comp = competencia ?? competenciaAnterior();
  const dados = await entradaDoBanco(comp, empresaPedida(empresa));
  if (!dados.entrada || !dados.entrada.ucs.length) return { dados, r: null, alt: null };
  const m = await motor();
  const params = { ...m.params(), ...(metodo ? { metodo } : {}), ...(reincluirSaldoMeses !== undefined ? { reincluirSaldoMeses } : {}) } as Record<string, unknown>;
  const r = m.calcular({ ...dados.entrada, params });
  // comparação: a fórmula clássica contra o método otimizador (personalizado), ou o personalizado contra a fórmula
  const outro = r.params.metodo === "classico" ? "personalizado" : "classico";
  let alt = null;
  try {
    alt = m.calcular({ ...dados.entrada, params: { ...r.params, metodo: outro, agendaRerateio: false } });
  } catch {
    /* comparação é opcional */
  }
  return { dados, r, alt };
}

const semDados = (comp: string | undefined, empresa: string | undefined, disponiveis: string[]) =>
  falha(`Sem UCs guardadas de ${empresaPedida(empresa)} até ${comp ?? competenciaAnterior()}. Competências guardadas: ${disponiveis.join(", ") || "nenhuma"}. Rode coletar_base para buscar na base.`);

const cabecalho = (d: Awaited<ReturnType<typeof entradaDoBanco>>) => ({
  empresa: d.empresa,
  competencia_pedida: d.competencia,
  foto_da_base: d.competenciaDados,
  lida_em: d.atualizadoEm,
  empresas_na_foto: d.empresas,
  // avisos gerais (UCs novas, foto usada) primeiro; depois os de cada usina
  avisos_dos_dados: [...d.avisos.filter((a) => !a.usina), ...d.avisos.filter((a) => a.usina)].slice(0, 15).map((a) => (a.usina ? `${a.usina}: ${a.texto}` : a.texto)),
  total_avisos: d.avisos.length,
  // valores em R$ líquidos: tarifa × fração que cada kWh compensado tira da fatura (Fio B, ICMS e encargos medidos)
  fator_economia_liquida: d.fatorLiquido == null ? null : Math.round(d.fatorLiquido * 1000) / 1000,
  // a foto vigente como a base mostra (Unidade Rateio GD): para conferir com o export
  foto_vigente: d.foto
    ? {
        usinas: d.foto.usinas,
        linhas: d.foto.linhas,
        linhas_com_rateio: d.foto.comRateio,
        ucs_distintas: d.foto.ucsDistintas,
        saldo_com_sinal_kwh: Math.round(d.foto.saldoKwh * 100) / 100,
        saldo_sem_sinal_kwh: Math.round(d.foto.saldoAbsKwh * 100) / 100,
        linhas_negativas: d.foto.negativos.linhas,
        negativos_kwh: Math.round(d.foto.negativos.kwh * 100) / 100,
      }
    : null,
});

export function registrarFerramentas(server: Servidor) {
  const leitura = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

  server.registerTool(
    "situacao_coleta",
    {
      title: "Situação da coleta da base",
      description: "Última leitura da base feita pelo robô (competência, empresa, usinas, pendências, erros e etapas) e o último rateio automático salvo. Comece por aqui.",
      inputSchema: z.object({ empresa: EMPRESA }),
      annotations: leitura,
    },
    async ({ empresa }) => {
      const emp = empresaPedida(empresa);
      const [c, ciclos] = await Promise.all([ultimaColeta().catch(() => null), listarCiclos(40).catch(() => [])]);
      const auto = ciclos.find((x) => x.criadoPor === "rotina" && cicloDaEmpresa(x.fonte, emp)) ?? null;
      return texto({
        coleta: c
          ? {
              competencia: c.competencia,
              empresa: c.empresa ?? EMPRESA_PADRAO,
              em: c.em,
              usinas: c.usinas,
              pendentes_relatorio: c.pendentes ?? 0,
              pendentes_ucs: c.pendentesUcs ?? 0,
              arquivos: c.arquivos.length,
              erros: c.erros.slice(0, 10),
              etapas: c.etapas,
              fora_do_login: c.foraDoLogin?.length ?? 0,
            }
          : null,
        ultimo_rateio_automatico: auto,
        rotina: "Coleta diária às 6h15, 0h e 1h30 (horário de Brasília), sempre da ALFA; a base é só lido, nada é alterado.",
      });
    },
  );

  server.registerTool(
    "rateio_da_competencia",
    {
      title: "Rateio da competência",
      description:
        "Calcula o rateio da competência com os dados guardados da base (regras ALFA: carga mínima 90%, performance < 80% limita a 90%, saldo > 12 meses zera, UC em 2 usinas fica em uma). Devolve indicadores atual × novo, validação, usinas, concessões e o outro método para comparar.",
      inputSchema: z.object({ competencia: COMP, empresa: EMPRESA, metodo: METODO, reincluir_saldo_meses: z.number().min(0).max(12).optional().describe("Simulação: UC com 0% e saldo de até N meses volta para completar a carga mínima (contratos pela energia consumida). Padrão 3; 0 = desligado."), max_usinas: z.number().int().min(1).max(300).optional() }),
      annotations: leitura,
    },
    async ({ competencia, empresa, metodo, reincluir_saldo_meses, max_usinas }) => {
      const { dados, r, alt } = await calcular(competencia, empresa, metodo, reincluir_saldo_meses);
      if (!r) return semDados(competencia, empresa, dados.disponiveis);
      const faturaUsina = new Map(dados.entrada!.usinas.filter((u) => u.faturaUsina).map((u) => [u.id, u.faturaUsina!]));
      return texto({ ...cabecalho(dados), ...resumoRateio(r, alt, { maxUsinas: max_usinas ?? 150, faturaUsina }) });
    },
  );

  server.registerTool(
    "usinas_agressoras",
    {
      title: "Curva de usinas agressoras",
      description:
        "Curva ABC das usinas pela perda evitável (consumo pago à distribuidora enquanto sobra crédito na mesma usina, em R$ pela tarifa das UCs), a economia de caixa do novo rateio e as ações de cada usina pelas regras ALFA. Use para priorizar onde agir para maximizar o ganho da ALFA.",
      inputSchema: z.object({ competencia: COMP, empresa: EMPRESA, metodo: METODO, top: z.number().int().min(1).max(200).optional().describe("Quantas usinas listar (padrão 20).") }),
      annotations: leitura,
    },
    async ({ competencia, empresa, metodo, top }) => {
      const { dados, r, alt } = await calcular(competencia, empresa, metodo);
      if (!r) return semDados(competencia, empresa, dados.disponiveis);
      return texto({ ...cabecalho(dados), ...resumoAgressoras(r, alt, top ?? 20) });
    },
  );

  server.registerTool(
    "detalhe_usina",
    {
      title: "Detalhe de uma usina",
      description: "Uma usina no rateio da competência: geração × contrato, carga, UCs com ação (Incluir/Manter/Zerar), motivo e percentual atual → novo, e a posição na curva de agressoras. Ache o id em rateio_da_competencia ou usinas_agressoras.",
      inputSchema: z.object({ id_usina: z.union([z.string(), z.number()]).describe("Id da usina na base."), competencia: COMP, empresa: EMPRESA, metodo: METODO, reincluir_saldo_meses: z.number().min(0).max(12).optional().describe("Simulação: UC com 0% e saldo de até N meses volta para completar a carga mínima (contratos pela energia consumida). Padrão 3; 0 = desligado."), max_ucs: z.number().int().min(1).max(2000).optional() }),
      annotations: leitura,
    },
    async ({ id_usina, competencia, empresa, metodo, reincluir_saldo_meses, max_ucs }) => {
      const { dados, r, alt } = await calcular(competencia, empresa, metodo, reincluir_saldo_meses);
      if (!r) return semDados(competencia, empresa, dados.disponiveis);
      const d = detalheUsina(r, alt, String(id_usina), max_ucs ?? 300);
      if (!d) return falha(`Usina ${id_usina} não está no rateio de ${dados.competenciaDados}.`);
      const prev = dados.previsao.find((p) => String(p.idUsina) === String(id_usina));
      return texto({ foto_da_base: dados.competenciaDados, ...d, previsao_injecao: prev ?? null });
    },
  );

  server.registerTool(
    "rateios_salvos",
    {
      title: "Rateios salvos",
      description: "Rateios salvos no banco da Aferi (pela tela ou pela rotina diária), do mais novo para o mais velho, com indicadores.",
      inputSchema: z.object({ limite: z.number().int().min(1).max(100).optional() }),
      annotations: leitura,
    },
    async ({ limite }) => texto(await listarCiclos(limite ?? 20)),
  );

  server.registerTool(
    "acompanhamento_rateio",
    {
      title: "Acompanhamento do rateio por usina",
      description:
        "Saldo real da base × saldo planejado de cada usina desde o último rateio salvo: meses para zerar, re-rateio agendado e desvio (fração do saldo inicial planejado). Status: refazer (desvio > 20%, saldo zerou antes ou prazo chegou), atencao (10–20%), no_plano, aguardando (rateio ainda não vigente).",
      inputSchema: z.object({}),
      annotations: leitura,
    },
    async () => {
      const a = await acompanhamentoDoUltimoRateio();
      const cont = (st: string) => a.linhas.filter((l) => l.status === st).length;
      return texto({
        rateio_salvo: a.plano ? { id: a.plano.id, competencia: a.plano.competencia } : null,
        ultima_foto: a.atual,
        resumo: { refazer: cont("refazer"), atencao: cont("atencao"), no_plano: cont("no_plano"), aguardando: cont("aguardando") },
        usinas: a.linhas.slice(0, 200).map((l) => ({ ...l, desvio_pct: l.desvio == null ? null : Math.round(l.desvio * 1000) / 10, desvio: undefined })),
      });
    },
  );

  server.registerTool(
    "serie_real_usinas",
    {
      title: "Série real por UC (faturas) para backtest",
      description:
        "Para validar a metodologia com dados reais: entrada do motor da competência (sem apelidos nem CNPJ) só das usinas pedidas, mais a série mensal de cada UC nas faturas (percentual, consumo, compensado, saldo acumulado, tarifa) e a injeção mensal de cada usina. Paginado por usina (offset/limite).",
      inputSchema: z.object({ competencia: COMP, empresa: EMPRESA, offset: z.number().int().min(0).default(0), limite: z.number().int().min(1).max(15).default(8) }),
      annotations: leitura,
    },
    async ({ competencia, empresa, offset, limite }) => {
      const comp = competencia ?? competenciaAnterior();
      const dados = await entradaDoBanco(comp, empresaPedida(empresa));
      const e = dados.entrada;
      if (!e) return falha("sem entrada");
      const ids = e.usinas.map((u) => u.id).sort((a, b) => Number(a) - Number(b));
      const pagina = new Set(ids.slice(offset, offset + limite));
      const ucs = e.ucs.filter((u) => u.usinaId && pagina.has(u.usinaId)).map((u) => ({ ...u, apelido: "", titularCnpjRaiz: "" }));
      const sql = env.databaseUrl ? getSql(env.databaseUrl) : null;
      if (!sql) return falha("sem banco");
      const idsNum = [...pagina].map(Number);
      const faturas = await sql<{ i: string; u: number; c: string; p: number; k: number; m: number; s: number; t: number }[]>`
        select instalacao i, id_usina u, to_char(competencia, 'YYYY-MM') c, percentual::float8 p, consumo_kwh::float8 k,
               compensado_kwh::float8 m, saldo_mensal_kwh::float8 s, tarifa_cativo::float8 t
          from base_faturas where id_usina = any(${idsNum}) order by 1, 3`;
      const energia = await sql<{ u: number; c: string; inj: number | null; est: number | null }[]>`
        select id_usina u, to_char(competencia, 'YYYY-MM') c, injetada_kwh::float8 inj, estimada_kwh::float8 est
          from base_energia_mensal where id_usina = any(${idsNum}) order by 1, 2`;
      return texto(JSON.stringify({ total_usinas: ids.length, offset, entrada: { ...e, usinas: e.usinas.filter((u) => pagina.has(u.id)), ucs }, faturas, energia }));
    },
  );

  server.registerTool(
    "cadastros_duplicados",
    {
      title: "Cadastros duplicados na base",
      description:
        "UCs com rateio em mais de uma usina na base (cadastro duplicado): as abertas, com as usinas e o % em cada uma e desde quando, e as corrigidas nos últimos 90 dias. A ferramenta só aponta; a correção é feita na base. Atualiza na rotina diária.",
      inputSchema: z.object({ empresa: EMPRESA }),
      annotations: leitura,
    },
    async ({ empresa }) => {
      const emp = empresaPedida(empresa);
      const d = await listarDuplicados(emp);
      return texto({ empresa: emp, abertas: d.abertas.length, corrigidas_90_dias: d.corrigidas.length, lista_abertas: d.abertas, lista_corrigidas: d.corrigidas });
    },
  );

  server.registerTool(
    "dossie_pdf",
    {
      title: "Dossiê executivo em PDF (prontuário do rateio)",
      description:
        "Gera o prontuário do rateio em PDF com os dados guardados: indicadores do rateio atual, da fórmula clássica e do otimizado lado a lado, classificação de risco por usina, gráficos (saldo projetado, consumo sem crédito, carga, performance, curva ABC, previsão de injeção), hipóteses diagnósticas, conduta e prognóstico. Devolve o link de download (abre para quem está logado no admin da Aferi) e o resumo do documento.",
      inputSchema: z.object({ competencia: COMP, empresa: EMPRESA, metodo: METODO }),
      annotations: leitura,
    },
    async ({ competencia, empresa, metodo }) => {
      const { gerarDossiePdf } = await import("./dossie-servidor");
      const d = await gerarDossiePdf({ competencia, empresa: empresaPedida(empresa), metodo });
      if (!d) return semDados(competencia, empresa, []);
      const q = new URLSearchParams({ competencia: d.competencia, empresa: d.empresa, ...(metodo ? { metodo } : {}) });
      return texto({
        prontuario: d.numero,
        arquivo: d.nome,
        folhas: d.folhas,
        tamanho_kb: Math.round(d.bytes.length / 1024),
        empresa: d.empresa,
        competencia: d.competencia,
        foto_da_base: d.fotoDaBase,
        link: `${env.appUrl}/api/rateio-gd/dossie?${q}`,
        como_abrir: "Abra o link no navegador logado no admin da Aferi (ou envie a mesma chave do MCP no cabeçalho Authorization: Bearer). Na tela do Rateio GD, o botão Exportar PDF gera o mesmo dossiê.",
      });
    },
  );

  server.registerTool(
    "coletar_base",
    {
      title: "Coletar na base (somente leitura)",
      description:
        "Roda uma rodada da coleta na base para a empresa (padrão ALFA): UCs e saldos, geração e Relatório Gerencial. Só lê a base e guarda no banco da Aferi. Cada rodada dura até ~50 s; chame de novo enquanto houver pendentes (continua de onde parou). Ao terminar, salva o rateio automático da competência.",
      inputSchema: z.object({ competencia: COMP, empresa: EMPRESA, recomecar: z.boolean().optional().describe("Baixar tudo de novo (primeira rodada do dia).") }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ competencia, empresa, recomecar }) => {
      const comp = competencia ?? competenciaAnterior();
      const emp = empresaPedida(empresa);
      try {
        const inicio = Date.now();
        const ind = await coletar(await lerConfig(), comp, { empresa: emp, refazerUcs: !!recomecar });
        const pendentes = (ind.pendentes ?? 0) + (ind.pendentesUcs ?? 0);
        // coleta + rateio (~25 s) na mesma chamada estouram os 60 s: com pouco tempo sobrando, o rateio fica para a próxima chamada
        const cabe = Date.now() - inicio <= 25_000;
        const rateio = pendentes === 0 && cabe ? await rateioDoDia(comp, emp).catch((e: unknown) => ({ erro: e instanceof Error ? e.message.slice(0, 200) : "falha" })) : null;
        const rateioPendente = pendentes === 0 && !cabe;
        return texto({
          competencia: comp,
          empresa: emp,
          usinas: ind.usinas,
          pendentes,
          concluida: pendentes === 0,
          proximo_passo: rateioPendente
            ? "Coleta concluída; falta salvar o rateio automático: chame coletar_base de novo (sem recomecar), é rápido."
            : pendentes === 0
              ? "Coleta concluída: use rateio_da_competencia e usinas_agressoras."
              : "Ainda há pendentes: chame coletar_base de novo (sem recomecar).",
          etapas: ind.etapas,
          erros: ind.erros.slice(0, 10),
          descobertas: ind.descobertas ?? [],
          rateio_automatico: rateio,
        });
      } catch (e) {
        return falha(`Coleta não concluída: ${e instanceof Error ? e.message : "falha"}`);
      }
    },
  );

  server.registerTool(
    "coletar_historico_faturas",
    {
      title: "Histórico de faturas por UC (somente leitura)",
      description:
        "Busca na base (só consulta) as faturas UC a UC dos meses fechados anteriores à competência, para medir a estabilidade do consumo de cada UC. Grava só as faturas por UC; não muda a foto do rateio. Cada chamada dura até ~50 s; chame de novo enquanto houver pendentes.",
      inputSchema: z.object({
        competencia: COMP,
        empresa: EMPRESA,
        meses: z.number().int().min(1).max(12).optional().describe("Quantos meses antes da competência (padrão 5: com a foto, fecha 6 meses)."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ competencia, empresa, meses }) => {
      const comp = competencia ?? competenciaAnterior();
      try {
        const h = await coletarHistoricoFaturas(mesesAntes(comp, meses ?? 5), { empresa: empresaPedida(empresa) });
        return texto({ ...h, concluido: h.pendentes === 0, proximo_passo: h.pendentes ? "Ainda há pendentes: chame coletar_historico_faturas de novo." : "Histórico completo." });
      } catch (e) {
        return falha(`Histórico não concluído: ${e instanceof Error ? e.message : "falha"}`);
      }
    },
  );

  server.registerTool(
    "cenario_estavel",
    {
      title: "Cenário Estável × regra ALFA (comparação em R$)",
      description:
        "Compara o rateio pela regra ALFA com o cenário Estável (completa a carga primeiro com UCs de consumo estável), aplicando os dois ao consumo real dos últimos 6 meses de cada UC: crédito convertido em desconto (R$/mês), pior mês, crédito que vira saldo e carga. Só leitura dos dados guardados.",
      inputSchema: z.object({ competencia: COMP, empresa: EMPRESA, metodo: METODO }),
      annotations: leitura,
    },
    async ({ competencia, empresa, metodo }) => {
      const comp = competencia ?? competenciaAnterior();
      const t0 = Date.now();
      const dados = await entradaDoBanco(comp, empresaPedida(empresa));
      const t1 = Date.now();
      if (!dados.entrada || !dados.entrada.ucs.length) return semDados(comp, empresa, dados.disponiveis);
      const m = await motor();
      const base = { ...m.params(), ...(metodo ? { metodo } : {}) } as Record<string, unknown>;
      const tim = m.calcular({ ...dados.entrada, params: { ...base, prioridadeEstavel: false } });
      if (!tim.backtest) return falha("Sem histórico de consumo por UC no banco: rode coletar_historico_faturas.");
      const est = m.calcular({ ...dados.entrada, params: { ...base, prioridadeEstavel: true } });
      const tempo_ms = { banco: t1 - t0, motor: Date.now() - t1 };
      const r2 = (v: number) => Math.round(v * 100) / 100;
      const cen = (c: CenarioBacktest, k?: Record<string, number>) => ({
        desconto_rs_mes: r2(c.economiaRsMes),
        pior_mes_rs: r2(c.economiaRsPiorMes),
        sobra_vira_saldo_mwh_mes: r2(c.sobraKwhMes / 1000),
        credito_em_ucs_estaveis_pct: r2(c.creditoEmEstaveis * 100),
        ...(k ? { carga_pct: r2(k.cargaNova * 100), ucs_incluidas: k.incluidas } : {}),
      });
      const dif = est.backtest!.novo.economiaRsMes - tim.backtest.novo.economiaRsMes;
      return texto({
        ...cabecalho(dados),
        metodo: tim.params.metodo,
        meses_do_historico: tim.backtest.meses,
        ucs_com_historico: tim.backtest.ucsComHistorico,
        ucs_estaveis: tim.backtest.ucsEstaveis,
        variacao_maxima_estavel_pct: r2(Number(tim.params.cvEstavel) * 100),
        rateio_atual: cen(tim.backtest.atual),
        novo_regra_tim: cen(tim.backtest.novo, tim.kpis),
        novo_estavel: cen(est.backtest!.novo, est.kpis),
        estavel_menos_tim_rs_mes: r2(dif),
        estavel_menos_tim_rs_periodo: r2(dif * tim.backtest.meses),
        tempo_ms,
        metodologia:
          "Crédito do mês = rateio × injetada média da usina; compensado no consumo real do próprio mês (faturas por UC, escaladas para a média do compensável do rateio), pela tarifa de cada UC. UC em duas usinas compensa uma vez. O Estável muda só a ordem de escolha das UCs que completam a carga: dentro de cada tipo (liberadas da ALFA antes de novas, como na regra ALFA), estáveis primeiro, depois sem histórico, por último instáveis; regras ALFA e carga mínima iguais.",
      });
    },
  );
}
