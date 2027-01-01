import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { calcularRateio, gerarDemo, initSync, paramsPadrao } from "../public/rateio-gd/pkg/rateio_core.js";
import { controleDoMes } from "../public/rateio-gd/controle.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const XLSX = createRequire(import.meta.url)("../public/rateio-gd/vendor/xlsx.full.min.js");
beforeAll(() => {
  initSync({ module: readFileSync(path.join(process.cwd(), "public/rateio-gd/pkg/rateio_core_bg.wasm")) });
});

const usina = (id: string, nome: string, x = {}) => ({
  id, nome, distribuidora: "LIGHT", cliente: "ALFA", contratadaKwhMes: 10000, geradaMediaKwh: 9000, injetadaMediaKwh: 8000, periodoMedia: "jan–nov/26",
  potenciaKw: 0, modalidade: "autoconsumo_remoto", titularCnpjRaiz: "12345678", injetadaPrevistaKwh: [], ...x,
});
const uc = (instalacao: string, usinaId: string | null, pctAtual: number, saldoKwh: number, compensavelKwhMes: number, x = {}) => ({
  instalacao, apelido: `LOJA ${instalacao.slice(-2)}`, usinaId, pctAtual, saldoKwh, compensavelKwhMes, distribuidora: "LIGHT", ativa: true, temFatura: true, subgrupo: "B3",
  tarifaRsKwh: 0.9, fixaZero: false, titularCnpjRaiz: "12345678", historicoCompensavelKwh: [], ...x,
});
/** A UC 01 está nas duas usinas, a 03 tem 30 meses de saldo, a 04 e a 07 voltam do 0% e a 05 é nova. */
const carteira = () => ({
  usinas: [usina("u1", "UFV PEDRA CLARA"), usina("u2", "UFV LAGO AZUL", { contratadaKwhMes: 20000, geradaMediaKwh: 21000, injetadaMediaKwh: 21000 })],
  ucs: [
    uc("0010001", "u1", 50, 0, 4000), uc("0010002", "u1", 30, 2000, 3000), uc("0010003", "u1", 20, 30000, 1000), uc("0010004", "u1", 0, 1500, 3000), uc("0010005", null, 0, 0, 2500),
    uc("0010006", "u2", 70, 0, 14000), uc("0010001", "u2", 30, 0, 4000), uc("0010007", "u2", 0, 0, 600),
  ],
});
const abrir = (base: any, metodo = "classico") => {
  const entrada = { competencia: "2026-12", params: { ...JSON.parse(paramsPadrao()), metodo }, ...base }, res = JSON.parse(calcularRateio(JSON.stringify(entrada)));
  const { nome, bytes } = controleDoMes({ res, entrada, comprimir: XLSX.CFB.utils._deflateRaw, quando: new Date(2026, 11, 27, 14, 30) });
  const wb = XLSX.read(bytes), aba = (n: string) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "", raw: true }) as any[][];
  return { nome, wb, aba, res };
};

describe("Controle do mês", () => {
  it("tem as cinco abas da equipe, com a competência no nome", () => {
    const { nome, wb } = abrir(carteira());
    expect(nome).toBe("Controle do rateio 2026-12.xlsx");
    expect(wb.SheetNames).toEqual(["Resumo por usina", "Funil por concessão", "Ações por UC", "Ações por concessão", "Validação"]);
  });

  it("funil: atual − saem + novas + reincluídas = situação futura, e UC em duas usinas conta uma vez", () => {
    const linhas = abrir(carteira()).aba("Funil por concessão").filter((l) => l[0] === "LIGHT");
    // concessão, o quê, atual, saem, novas, reincluídas, futura, no cálculo, diferença
    expect(linhas).toEqual([
      ["LIGHT", "UCs", 4, 1, 1, 2, 6, 6, 0],
      ["LIGHT", "Consumo compensável (kWh/mês)", 22000, 1000, 2500, 3600, 27100, 27100, 0],
      ["LIGHT", "Saldo de créditos (kWh)", 32000, 30000, 0, 1500, 3500, 3500, 0],
    ]);
  });

  it("ações por UC: uma linha por UC e usina, com o rateio em fração e o papel dela na concessão", () => {
    const linhas = abrir(carteira()).aba("Ações por UC"), de = (i: string) => linhas.filter((l) => l[2] === i).map((l) => [l[1], l[9], l[10], l[12]]);
    expect(de("0010003")).toEqual([["UFV PEDRA CLARA", "Zerar", "Saldo > 12 meses", "Sai"]]);
    expect(de("0010005").map((l) => l.slice(1))).toEqual([["Incluir", "Nova sem saldo", "Entra"]]);
    expect(de("0010001").map((l) => l[3]).sort()).toEqual(["Fica", "Repetida"]);
  });

  it("usinas de nome igual não se misturam nas somas", () => {
    const { aba } = abrir({ usinas: [usina("a", "UFV RIO"), usina("b", "UFV Rio")], ucs: [uc("0010001", "a", 100, 0, 9000), uc("0010002", "b", 100, 0, 9500)] });
    expect(aba("Resumo por usina").filter((l) => /^UFV/.test(l[1])).map((l) => [l[1], l[9]])).toEqual([["UFV RIO", 9000], ["UFV Rio (2)", 9500]]);
  });

  it("tudo confere quando o rateio está certo, e a validação acusa quando não está", () => {
    const resultado = (x: any) => x.aba("Validação").filter((l: any[]) => l[3] === "OK" || l[3] === "Conferir").map((l: any[]) => l[3]);
    const certo = resultado(abrir(carteira()));
    expect(certo.length).toBeGreaterThanOrEqual(8);
    expect(new Set(certo)).toEqual(new Set(["OK"]));
    const entrada = { competencia: "2026-12", params: JSON.parse(paramsPadrao()), ...carteira() }, res = JSON.parse(calcularRateio(JSON.stringify(entrada)));
    res.linhas.find((l: any) => l.pctNovo > 1).pctNovo -= 0.5;
    const wb = XLSX.read(controleDoMes({ res, entrada, comprimir: XLSX.CFB.utils._deflateRaw }).bytes);
    expect((XLSX.utils.sheet_to_json(wb.Sheets["Validação"], { header: 1 }) as any[][]).find((l) => l[0] === "Novo rateio soma 100% em cada usina")![3]).toBe("Conferir");
  });

  it("bate com o cálculo em toda usina e concessão da carteira simulada, nos três métodos", () => {
    const demo = JSON.parse(gerarDemo(7));
    for (const metodo of ["classico", "otimizado", "personalizado"]) {
      const { aba, res } = abrir({ ...demo, params: { ...demo.params, metodo } }, metodo), resumo = aba("Resumo por usina");
      for (const u of res.usinas) {
        const l = resumo.find((x) => x[1] === u.nome)!;
        expect([l[7], l[8], l[15], l[16], l[17]]).toEqual([u.ucsAtual, u.ucsNovo, u.incluidas, u.mantidas, u.zeradas]);
        [[l[9], u.compensavelAtualKwh], [l[10], u.compensavelNovoKwh], [l[13], u.saldoAtualKwh], [l[14], u.saldoNovoKwh], [l[11], u.cargaAtual], [l[12], u.cargaNova], [l[18], u.somaPctNovo / 100]].forEach(([a, b]) => expect(a).toBeCloseTo(b, 4));
      }
      const funil = aba("Funil por concessão").filter((l) => typeof l[8] === "number");
      expect(funil).toHaveLength(3 * (res.concessoes.length + 1));
      funil.forEach((l) => expect(l[8]).toBeCloseTo(0, 3));
      expect(aba("Validação").filter((l) => l[3] === "Conferir")).toEqual([]);
    }
  });
});
