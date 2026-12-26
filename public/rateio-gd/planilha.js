// Leitura de valores vindos de planilha importada.

/** Número de célula de planilha: número já pronto ou texto em pt-BR ("145.100", "1.234,56", "12,5%")
 *  ou en-US ("1,234.56"). Com vírgula e ponto, o último é o decimal; só pontos em grupos de 3 depois de
 *  um dígito não zero = milhar ("145.100" → 145100; "0.661" e "12.5" seguem decimais). Vazio = 0. */
export function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v == null || v === '') return 0;
  let s = String(v).replace(/[^\d,.-]/g, '');
  const virg = s.lastIndexOf(','), ponto = s.lastIndexOf('.');
  if (virg >= 0 && ponto >= 0) s = virg > ponto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (virg >= 0) s = (s.match(/,/g) || []).length > 1 ? s.replace(/,/g, '') : s.replace(',', '.');
  else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return +s || 0;
}
