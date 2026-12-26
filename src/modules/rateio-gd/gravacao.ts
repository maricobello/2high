/**
 * Planilha importada pode trazer dado real: passa só pela memória de quem está usando o app e nunca é
 * gravada, nem no banco do site nem neste computador. Quem quiser guardar exporta o arquivo.
 */
export const ehImportada = (fonte: string): boolean => /^\s*importado/i.test(fonte);
export const NAO_GRAVA = "Planilha importada não é gravada. Para continuar depois: Exportar › JSON.";
