/** Texto para comparar: sem acento, maiúscula nem símbolo ("Nº Instalação" → "n instalacao"). */
export const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** "1 usina", "24 usinas", "1.200 UCs". */
export const plural = (n, um, varios = `${um}s`) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
/** Concessão para comparar: "Enel-SP" é a mesma que "ENEL SP". */
export const chaveConcessao = (s) => semAcento(s).replace(/ /g, '');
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
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- formatação pt-BR
// signDisplay 'negative': zero arredondado sai "0,0", nunca "-0,0"
export const nf0 = new Intl.NumberFormat('pt-BR', { signDisplay: 'negative', maximumFractionDigits: 0 });
export const nf1 = new Intl.NumberFormat('pt-BR', { signDisplay: 'negative', minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const nf2 = new Intl.NumberFormat('pt-BR', { signDisplay: 'negative', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const brl = new Intl.NumberFormat('pt-BR', { signDisplay: 'negative', style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
export const kwh = (v) => nf0.format(v);
export const nUcs = (n, nova = '') => `${nf0.format(n)} ${nova && (n === 1 ? 'nova ' : 'novas ')}${n === 1 ? 'UC' : 'UCs'}`;
export const mwh = (v) => nf1.format(v / 1000);
export const pct = (v) => nf1.format(v * 100) + '%';
export const pp = (v) => nf2.format(v) + '%';
/** "2026-12" → "12/2026" */
export const compBR = (c) => { const [a, m] = c.split('-'); return `${m}/${a}`; };
