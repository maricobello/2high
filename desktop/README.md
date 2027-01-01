# Rateio GD: aplicativo offline (Windows)

Um único `RateioGD.exe` (~3 MB) com as telas, o motor (Rust/wasm) e a carteira simulada dentro.
Não usa internet, banco nem login: os dados são fictícios e, ao fechar, nada fica gravado no computador.

## Baixar

Cada mudança no main gera o exe, testa num Windows de verdade e publica na release `rateio-gd-app`
(workflow `.github/workflows/rateio-gd-windows.yml`, com o print e o resultado do teste):
https://github.com/maricobello/2high/releases/download/rateio-gd-app/RateioGD.exe

## Usar com a carteira de verdade

Arraste os arquivos para a janela, ou Dados › Importar planilha:

1. O export *Unidade Rateio GD* da base, como sai de lá: Excel, `.xls` ou CSV, um ou vários de uma vez, sem
   renomear aba nem coluna.
2. A planilha das usinas, porque o export não traz contrato nem geração. Na primeira vez o app a monta com as
   usinas do export; falta preencher contratada, gerada média e, se tiver, a tarifa. Nas seguintes, importe os dois juntos.
   Com as colunas CNPJ e Modalidade, o app confere se cada UC é do titular da usina (V13); sem elas, diz que não conferiu.
   Coluna com MWh no título é convertida para kWh (P17). Valor em MWh sem dizer no título é apontado como erro (P18).
   Título que o app não conhece: ele mostra as colunas do arquivo, a pessoa diz qual é, e fica anotado (P19).
3. A base de faturas do mês, se quiser que as UCs novas entrem sozinhas para completar a carga: pode ir junto, com uma
   linha por fatura (UC, distribuidora e consumo; ligação, mês, mercado e situação, se tiver). Do consumo sai o mínimo da
   ligação (30, 50 ou 100 kWh; média tensão, zero). A Validação conta quantas podem entrar e por que as outras ficam
   fora: já em usina, de outra concessão ou titular, do mercado livre, desativada, sem consumo ou de pessoa física (P20).
   Das UCs que já estão nas usinas, a base também confere: desativada sai do rateio (P21); no mercado livre (P22) ou sem
   fatura nos 3 últimos meses da base (P23) o app só avisa, com a lista das UCs.
   Com 4 meses ou mais na base, o consumo mês a mês de cada UC entra no cálculo (P24): o rateio Personalizado prevê a
   sazonalidade e a *Visão geral* compara o cenário Estável em R$.
4. Confira a leitura na aba *Foto vigente*: linhas, saldo e consumo de cada usina como estão na planilha, antes de
   qualquer cálculo. Arquivo cortado é apontado sozinho: as linhas têm que somar o *Totais* do export (P16).

5. **Exportar › Pacote do mês (zip)**, tudo do mesmo cálculo:
   - *Planilhas/*: uma por usina, em pastas por concessão, com *Resumo do rateio* (atual × novo × total da concessão),
     *Análise do Rateio* com as fórmulas e *Notas*. Mudar uma célula amarela ou a Ação refaz a conta no Excel. No método
     clássico a fórmula chega sozinha no rateio; nos outros, a coluna *Ajuste* traz a diferença.
   - *Emails/*: o e-mail de cada concessão em Word (tabela por usina com TOTAL, gráfico do saldo, observações e o nome
     dos anexos) e um arquivo com todos.
   - *Controle/*: resumo por usina, funil por concessão (UCs, consumo e saldo), ações por UC e por concessão e a
     validação, refeita por fórmula sobre as ações. Esperado: tudo *OK*.

   Avulsos: o botão *Planilha*, na página da usina, e *Copiar e-mail* e *Word*, na aba Concessões.

Também servem o modelo Excel (Parâmetros) e o JSON que o app exporta. O que a planilha não traz:

- Distribuidora: a da usina sai do nome dela e a da UC é a da usina (P08).
- UC nova, para completar a carga: é a linha sem usina, com a distribuidora dela (se as usinas são de uma só, pode ficar
  em branco). Repetida, ou já em alguma usina, conta uma vez (P14); sem dar para saber a distribuidora, fica de fora (P15).
- Tarifa: a da usina vale para as UCs dela; sem nenhuma, R$ 0,85/kWh, com alerta (P12).
- Usina citada pelas UCs e sem dados: as UCs ficam fora do cálculo, com erro e a contagem (P11).

A planilha fica **só na memória**: nunca é gravada (nem no navegador, nem em banco) nem enviada, e some ao
fechar. Para continuar depois, Exportar › JSON guarda o arquivo onde a pessoa escolher, e ele importa de volta.

## Gerar

```bash
npm run app:windows
```

Sai em `desktop/dist/RateioGD.exe`. Precisa do Rust com o alvo `x86_64-pc-windows-gnu` e do MinGW
(`apt-get install gcc-mingw-w64-x86-64`). Com `--sem-exe` só monta `desktop/resources`.

## Como funciona

- `offline.ts` responde no navegador às rotas `/api/admin/rateio-gd/...` que o site usa
  (carteira simulada, previsão, gerar rateio, rateios salvos em `localStorage`, duplicados).
- `launcher/` é um servidor HTTP só em `127.0.0.1:47391` que entrega os arquivos embutidos e abre uma
  janela **InPrivate** do Edge em modo aplicativo: ao fechar, o Edge apaga tudo o que passou por ela, inclusive
  os rateios salvos (para guardar, Exportar). Fecha sozinho 3 minutos depois que a janela é fechada.
- Cada conexão tem o próprio atendente: o navegador abre várias juntas, e uma sem resposta deixaria a tela
  parada em "Carregando…" (`teste-servidor.mjs` confere).
- A página é a mesma do site (`src/modules/rateio-gd/pagina.ts`, com `offline: true`).
- A página tem uma política de segurança (CSP em `pagina.ts`) que faz o próprio navegador barrar
  qualquer envio para fora do endereço que a entregou. O corretor, a sugestão de texto e o tradutor on-line do
  Edge mandariam o texto da tela para a Microsoft: a página os desliga.

## LGPD

O auditor (`public/rateio-gd/lgpd.js`) passa em tudo o que a planilha ou o JSON traz, antes do cálculo.
O resultado fica no cartão "Auditoria LGPD" e na lista da aba Validação:

| O que acha | O que faz | Código |
|---|---|---|
| Coluna de dado pessoal (CPF, e-mail, telefone, endereço, titular, responsável…) | descarta na leitura; de CPF/CNPJ fica só a raiz do CNPJ | L02 |
| CPF, RG, CNH, e-mail, telefone ou nome de pessoa num texto usado (apelido, usina…) | apaga o texto | L03 |
| UC ou usina de pessoa física (CPF, ou nome de pessoa no titular sem CNPJ) | tira do cálculo, em todas as linhas dela, e aponta como erro, com a linha | L01 |
| UC sem CPF nem CNPJ | calcula, com o titular "por conferir" | L04 |

Base: dado pessoal é o de **pessoa natural** (Lei 13.709/2018, art. 5º, I) e só entra o necessário ao
cálculo (art. 6º, III). Para a [ANPD](https://www.gov.br/anpd/pt-br/perguntas-frequentes.pdf), dado de
pessoa jurídica fica fora da lei.

O que o auditor **não** garante, e por isso a palavra final é do encarregado de dados (DPO) da empresa:

- Nome de pessoa é reconhecido por lista: os comuns são pegos, um nome raro pode passar.
- CNPJ de MEI ou de empresário individual é de uma pessoa, e o número não mostra isso.
- Dado de empresa fica fora da LGPD, mas pode ser sigiloso por contrato.
- Se a empresa bloqueia o InPrivate, e também no site, a janela é comum: a planilha continua só na memória, mas o
  Edge pode guardar no perfil dele o que se digita na busca. A página evita quase sempre, sem garantia.
- As primeiras versões do exe guardavam a planilha importada no Edge. Quem usou uma delas com dado real deve apagar
  os dados do site `127.0.0.1` em `edge://settings/privacy/cookies/AllCookies`.

`desktop/teste-lgpd.mjs` prova tudo isso a cada versão, no Windows, com dado pessoal falso: nada na tela,
nos arquivos exportados, na memória, na rede, no endereço, no armazenamento nem no disco do navegador (nem o
endereço do aplicativo). O resultado sai em `teste-windows.txt`, na release.

## Limites

- Sem o conector do Claude (MCP) e sem login: precisam do servidor.
- Sem histórico de correção de duplicados (só o banco do site guarda).
- O executável não é assinado: o Windows pode pedir "Mais informações → Executar assim mesmo".
