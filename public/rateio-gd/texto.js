/** Texto para comparar: sem acento, maiúscula nem símbolo ("Nº Instalação" → "n instalacao"). */
export const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
