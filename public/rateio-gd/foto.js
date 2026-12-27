// Foto vigente: o rateio em vigor, com os números como estão na base ou na planilha, sem nenhuma correção do cálculo.
// Serve para conferir a leitura antes de olhar a sugestão. Usada pelo app e pelo servidor.
import { chaveUc } from './texto.js';

const soma = (itens, campo) => itens.reduce((s, x) => s + x[campo], 0);
/** A mesma instalação escrita de dois jeitos é uma UC só. */
const chave = (u) => chaveUc(u.instalacao) || u.instalacao;

/**
 * @param {{ id: string, nome: string, distribuidora: string, semDados?: boolean }[]} usinas `semDados` = citada pelas UCs, mas
 *   fora do cálculo: aparece na foto sem id, porque não há sugestão para abrir
 * @param {{ usinaId?: string | null, pctAtual: number, instalacao?: string, saldoKwh?: number, compensavelKwhMes?: number, soPercentual?: boolean }[]} ucs
 *   percentual em p.p.; sem usina = UC nova, que ainda não está em vigor; `soPercentual` = conta apenas na soma da usina
 */
export function fotoVigente(usinas, ucs) {
  const porId = new Map(), usinasDaUc = new Map(), negativos = { linhas: 0, kwh: 0 };
  const usina = ({ id, nome, distribuidora, semDados }) => ({ id: semDados ? '' : id, nome, distribuidora, linhas: 0, comRateio: 0, somaPct: 0, saldoKwh: 0, saldoAbsKwh: 0, compensavelKwhMes: 0 });
  for (const u of usinas) porId.set(u.id, usina(u));
  for (const l of ucs) {
    if (l.usinaId == null) continue;
    if (!porId.has(l.usinaId)) porId.set(l.usinaId, usina({ id: l.usinaId, nome: `Usina ${l.usinaId}`, distribuidora: '' }));
    const f = porId.get(l.usinaId);
    f.somaPct += l.pctAtual;
    if (l.soPercentual) continue;
    f.linhas++;
    if (l.pctAtual > 0) f.comRateio++;
    f.saldoKwh += l.saldoKwh;
    f.saldoAbsKwh += Math.abs(l.saldoKwh);
    f.compensavelKwhMes += l.compensavelKwhMes;
    if (l.saldoKwh < 0) { negativos.linhas++; negativos.kwh += l.saldoKwh; }
    const k = chave(l);
    if (k) usinasDaUc.set(k, (usinasDaUc.get(k) ?? new Set()).add(l.usinaId)); // linha sem instalação não vira UC
  }
  const porUsina = [...porId.values()].filter((f) => f.linhas).map((f) => ({ ...f, somaPct: Math.round(f.somaPct * 100) / 100 })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return {
    usinas: porUsina.length, linhas: soma(porUsina, 'linhas'), comRateio: soma(porUsina, 'comRateio'),
    ucsDistintas: usinasDaUc.size, emMaisDeUmaUsina: [...usinasDaUc.values()].filter((s) => s.size > 1).length,
    saldoKwh: soma(porUsina, 'saldoKwh'), saldoAbsKwh: soma(porUsina, 'saldoAbsKwh'), negativos, compensavelKwhMes: soma(porUsina, 'compensavelKwhMes'),
    porUsina,
  };
}

/**
 * Da foto à sugestão: linhas que ficam de fora (usina sem dados, repetida na mesma usina, 0%) e as que entram (UC nova,
 * reativada ou de outra usina). Fecha quando lidas = usadas + semDados e usadas − repetidas − fora + novas = sugestao.
 * @param {{ linhas: number, porUsina: { id: string, linhas: number }[] }} foto
 * @param {any[]} ucs as da entrada do motor
 * @param {any[]} linhas as do resultado
 */
export function ponteVigente(foto, ucs, linhas) {
  const id = (u) => `${u.usinaId}|${chave(u)}`;
  const vigentes = ucs.filter((u) => u.usinaId != null), unicas = new Map(vigentes.map((u) => [id(u), u])), naSugestao = new Set(linhas.map(id));
  const fora = [...unicas.values()].filter((u) => !naSugestao.has(id(u)));
  return {
    lidas: foto.linhas, usadas: vigentes.length, semDados: soma(foto.porUsina.filter((u) => !u.id), 'linhas'), repetidas: vigentes.length - unicas.size,
    fora: fora.length, foraComRateio: fora.filter((u) => u.pctAtual > 0).length,
    novas: [...naSugestao].filter((k) => !unicas.has(k)).length, sugestao: linhas.length,
  };
}
