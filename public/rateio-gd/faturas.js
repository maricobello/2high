// Base de faturas → faturas de cada UC e o consumo que o crédito pode pagar. Quem entra no rateio é com o leitor (planilha.js).
import { semAcento } from './texto.js';

/** Custo de disponibilidade do grupo B, em kWh/mês: a parte da fatura que o crédito não paga. O grupo A não tem. */
const MINIMO = { mono: 30, bi: 50, tri: 100 };
const GRUPO_A = /\b(media|alta) tensao\b|^((sub)?grupo )?a ?([1-4]a?|s)?\b/;
const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Mês de referência como número que cresce: data do Excel, "11/2026", "01/11/2026", "2026-11", "nov/26". Sem mês, null. */
export function mesDe(v) {
  if (typeof v === 'number') return v > 20000 && v < 80000 ? mesDe(new Date(Date.UTC(1899, 11, 30 + Math.floor(v))).toISOString().slice(0, 10)) : null;
  const t = semAcento(v), ano = (a) => (a.length === 2 ? 2000 + +a : +a) * 12;
  const iso = t.match(/^(\d{4}) (\d{1,2})\b/), br = t.match(/^(?:\d{1,2} )?(\d{1,2}) (\d{4}|\d{2})$/), nome = t.match(/^([a-z]{3})[a-z]* (?:de )?(\d{4}|\d{2})$/);
  if (iso) return ano(iso[1]) + +iso[2];
  if (br) return ano(br[2]) + +br[1];
  return nome && MES.includes(nome[1]) ? ano(nome[2]) + MES.indexOf(nome[1]) + 1 : null;
}

const MESES_PARADA = 3;
/** Uma entrada por UC: `linha` = a da fatura mais nova, que vale para o cadastro; `faturas` = uma por mês (repetida no mês, a
 *  última; sem o mês na planilha, todas); `porMes` = as que têm mês; `parada` = sem fatura nos 3 últimos
 *  meses da base, que vai até o mês `ate` (um ou dois meses de atraso são comuns). */
export function faturasPorUc(linhas, chave, ate = Infinity) {
  const ucs = new Map();
  linhas.forEach((l, i) => {
    const k = chave(l), mes = mesDe(l.v('mes'));
    if (!ucs.has(k)) ucs.set(k, { linha: l, mes, faturas: new Map() });
    const uc = ucs.get(k);
    uc.faturas.set(mes ?? `linha ${i}`, l);
    if ((mes ?? 0) >= (uc.mes ?? 0)) Object.assign(uc, { linha: l, mes });
  });
  // o fim da base é o mês mais novo até a competência: um mês errado, no futuro, não deixa as outras UCs antigas
  const fim = [...ucs.values()].reduce((m, { faturas }) => [...faturas.keys()].reduce((x, mes) => (typeof mes === 'number' && mes <= ate && mes > x ? mes : x), m), 0);
  return [...ucs.values()].map(({ linha, mes, faturas }) => ({ linha, parada: mes != null && fim - mes >= MESES_PARADA, faturas: [...faturas.values()], porMes: new Map([...faturas].filter(([mes]) => typeof mes === 'number')) }));
}

/** Mínimo da UC: o escrito na planilha ou o da ligação. Sem saber a ligação, o maior: melhor sobrar consumo do que faltar. */
function minimoDe(l, numero) {
  const escrito = numero(l, 'minimoKwh'), textos = [l.v('ligacao'), l.v('tensao')].map(semAcento);
  if (escrito > 0) return escrito;
  if (textos.some((t) => GRUPO_A.test(t))) return 0;
  const ligacao = textos.map((t) => t.match(/\b(mono|bi|tri)/)?.[1]).find(Boolean);
  return MINIMO[ligacao ?? 'tri'];
}
/** Consumo compensável do mês: o da planilha, se ela traz, ou o consumo menos o mínimo. */
const compensavelDoMes = (l, numero) => ('compensavelKwhMes' in l.aba.pos ? numero(l, 'compensavelKwhMes') : Math.max(0, numero(l, 'consumoKwh') - minimoDe(l, numero)));
export const compensavelMedio = (faturas, numero) => +(faturas.reduce((s, l) => s + compensavelDoMes(l, numero), 0) / faturas.length).toFixed(3);

/** Com menos meses o motor não mede a estabilidade; com mais de dois anos, o consumo já é outro (e um ano errado não vira série). */
const MESES_MIN = 4, MESES_MAX = 24;
/** Consumo mês a mês das UCs: do mês mais antigo da base até a competência (`fim`, na conta de `mesDe`), vazio no
 *  mês sem fatura. A média fica igual à do rateio, que é a que vale: as faturas só dizem como o consumo varia.
 *  @returns {{ ucs: number, inicio: number } | null} quantas UCs ganharam histórico, e desde quando */
export function anexarMeses(ucs, porMesDe, fim, numero) {
  if (ucs.some((uc) => uc.historicoCompensavelKwh)) return null; // a planilha já traz: duas séries de tamanhos diferentes não se comparam
  const series = ucs.flatMap((uc) => {
    const doMes = new Map([...(porMesDe(uc) ?? [])].filter(([m]) => m <= fim && m > fim - MESES_MAX).map(([m, l]) => [m, compensavelDoMes(l, numero)]));
    const soma = [...doMes.values()].reduce((s, v) => s + v, 0);
    return doMes.size < MESES_MIN || !(soma > 0 && uc.compensavelKwhMes > 0) ? [] : [{ uc, doMes, fator: (uc.compensavelKwhMes * doMes.size) / soma }];
  });
  if (!series.length) return null;
  const inicio = series.reduce((menor, { doMes }) => Math.min(menor, ...doMes.keys()), fim);
  for (const { uc, doMes, fator } of series) uc.historicoCompensavelKwh = Array.from({ length: fim - inicio + 1 }, (_, i) => (doMes.has(inicio + i) ? +(doMes.get(inicio + i) * fator).toFixed(3) : null));
  return { ucs: series.length, inicio };
}
