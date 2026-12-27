// Eixo dos gráficos, igual na tela e no PDF.

/** Passos redondos: fator e quantas casas ele acrescenta às da potência de 10. */
const PASSOS = [[1, 0], [2, 0], [2.5, 1], [5, 0], [10, -1]];
/**
 * De 0 até cobrir `vmax`, em até `alvo` passos iguais e redondos, com as casas decimais que o passo pede: escrever 1,5 como "2"
 * põe o número no lugar errado.
 * @param {number} vmax
 * @param {{ div?: number, alvo?: number }} [opcoes] `div` = quanto vale 1 na unidade mostrada (kWh em MWh: 1000; percentual: 0,01)
 */
export function escala(vmax, { div = 1, alvo = 4 } = {}) {
  let passo = 1, passos = 1, casas = 0; // sem valores: de 0 a 1
  if (vmax > 0) {
    const v = vmax / div, n = Math.floor(Math.log10(v / alvo)), p = 10 ** n;
    const [fator, extra] = PASSOS.find(([f]) => f * p * alvo >= v * (1 - 1e-9));
    passo = fator * p;
    passos = Math.ceil(v / passo - 1e-9);
    casas = Math.max(0, extra - n);
  }
  const nf = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
  return { max: passo * passos * div, passos, fmt: (x) => (x === 0 ? '0' : nf.format(x / div)) };
}
