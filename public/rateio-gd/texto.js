/** Texto para comparar: sem acento, maiúscula nem símbolo ("Nº Instalação" → "n instalacao"). */
export const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** "1 usina", "24 usinas", "1.200 UCs". */
export const plural = (n, um, varios = `${um}s`) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
/** Instalação para comparar: só os dígitos, sem os zeros da frente. */
export const chaveUc = (s) => String(s || '').replace(/\D/g, '').replace(/^0+/, '');
/** Motivo da ação de cada UC, em poucas palavras (o texto completo vem do motor). */
export const MOTIVO = {
  permanece: 'Permanece', novaSemSaldo: 'Nova sem saldo', reativada: 'Reincluída (0% na base)', realocada: 'Transferida (entrada)',
  saldoAcimaLimite: 'Saldo > 12 meses', semConsumoCompensavel: 'Sem consumo compensável', desativada: 'Desativada',
  semFatura: 'Sem fatura', outraDistribuidora: 'Outra distribuidora', duplicidade: 'Duplicidade (2 usinas)',
  liberadaPerformance: 'Liberada por performance', transferidaExcedente: 'Excedente transferido', fixaZero: 'Travada em zero',
};
export const nomeMetodo = (m) => ({ personalizado: 'Personalizado', otimizado: 'Otimizado', classico: 'Fórmula clássica' })[m] || m;
