/** Texto para comparar: sem acento, maiúscula nem símbolo ("Nº Instalação" → "n instalacao"). */
export const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** "1 usina", "24 usinas", "1.200 UCs". */
export const plural = (n, um, varios = `${um}s`) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
/** Instalação para comparar: só os dígitos, sem os zeros da frente. */
export const chaveUc = (s) => String(s || '').replace(/\D/g, '').replace(/^0+/, '');
