# Rateio GD: aplicativo offline (Windows)

Um único `RateioGD.exe` (~3 MB) com as telas, o motor (Rust/wasm) e a carteira simulada dentro.
Não usa internet, banco nem login: os dados são fictícios e os rateios salvos (só da carteira simulada)
ficam no próprio computador.

## Baixar

Cada mudança no main gera o exe, testa num Windows de verdade e publica na release `rateio-gd-app`
(workflow `.github/workflows/rateio-gd-windows.yml`, com o print e o resultado do teste):
https://github.com/maricobello/2high/releases/download/rateio-gd-app/RateioGD.exe

## Gerar

```bash
npm run app:windows
```

Sai em `desktop/dist/RateioGD.exe`. Precisa do Rust com o alvo `x86_64-pc-windows-gnu` e do MinGW
(`apt-get install gcc-mingw-w64-x86-64`). Com `--sem-exe` só monta `desktop/resources`.

## Como funciona

- `offline.ts` responde no navegador às rotas `/api/admin/rateio-gd/...` que o site usa
  (carteira simulada, previsão, gerar rateio, rateios salvos em `localStorage`, duplicados).
- `launcher/` é um servidor HTTP só em `127.0.0.1:47391` que entrega os arquivos embutidos e abre a
  janela no Edge em modo aplicativo. Fecha sozinho 3 minutos depois que a janela é fechada.
- A página é a mesma do site (`src/modules/rateio-gd/pagina.ts`, com `offline: true`).
- Carteira própria: Parâmetros › Modelo Excel, preencher e importar. A planilha importada fica **só na
  memória**: nunca é gravada (nem no navegador, nem em banco) nem enviada, e some ao fechar. Para
  continuar depois, Exportar › JSON guarda o arquivo onde a pessoa escolher, e ele importa de volta.
- A página tem uma política de segurança (CSP em `pagina.ts`) que faz o próprio navegador barrar
  qualquer envio para fora do endereço que a entregou.

## Limites

- Sem o conector do Claude (MCP) e sem login: precisam do servidor.
- Sem histórico de correção de duplicados (só o banco do site guarda).
- O executável não é assinado: o Windows pode pedir "Mais informações → Executar assim mesmo".
