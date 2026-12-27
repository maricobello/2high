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

/** Uma entrada por UC: `linha` = a da fatura mais nova, que vale para o cadastro; `faturas` = uma por mês (repetida no mês, a
 *  última; sem o mês na planilha, todas). */
export function faturasPorUc(linhas, chave) {
  const ucs = new Map();
  linhas.forEach((l, i) => {
    const k = chave(l), mes = mesDe(l.v('mes'));
    if (!ucs.has(k)) ucs.set(k, { linha: l, mes, faturas: new Map() });
    const uc = ucs.get(k);
    uc.faturas.set(mes ?? `linha ${i}`, l);
    if ((mes ?? 0) >= (uc.mes ?? 0)) Object.assign(uc, { linha: l, mes });
  });
  return [...ucs.values()].map(({ linha, faturas }) => ({ linha, faturas: [...faturas.values()] }));
}

/** Mínimo da UC: o escrito na planilha ou o da ligação. Sem saber a ligação, o maior: melhor sobrar consumo do que faltar. */
function minimoDe(l, numero) {
  const escrito = numero(l, 'minimoKwh'), textos = [l.v('ligacao'), l.v('tensao')].map(semAcento);
  if (escrito > 0) return escrito;
  if (textos.some((t) => GRUPO_A.test(t))) return 0;
  const ligacao = textos.map((t) => t.match(/\b(mono|bi|tri)/)?.[1]).find(Boolean);
  return MINIMO[ligacao ?? 'tri'];
}
/** Consumo compensável médio, mês a mês: o da planilha, se ela traz, ou o consumo menos o mínimo. */
export function compensavelMedio(faturas, numero) {
  const doMes = (l) => ('compensavelKwhMes' in l.aba.pos ? numero(l, 'compensavelKwhMes') : Math.max(0, numero(l, 'consumoKwh') - minimoDe(l, numero)));
  return +(faturas.reduce((s, l) => s + doMes(l), 0) / faturas.length).toFixed(3);
}
