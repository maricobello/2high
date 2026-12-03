# Robô do Orange (rateio GD)

O objetivo é fazer os rateios de GD da Replace (usinas da TIM e de outros clientes) com dados puxados direto do Orange System, sem exportar planilha à mão.

## Uso no dia a dia (rateio sob demanda)

1. Abra **Admin › Rateio GD**. No quadro **Novo rateio de uma usina**, digite parte do nome (sem acento e sem "UFV") e clique na usina.
2. O robô entra no Orange na hora e busca só essa usina:
   - o **último Relatório Gerencial aprovado** (até 6 meses para trás); em **Base: escolher o mês** dá para fixar a competência;
   - as **UCs do rateio** dessa competência, com saldo, compensável e R$/kWh;
   - o bloco **Energia** da Gestão de Usinas (12 meses): injetada, estimada (contrato) e compensada.
3. O otimizador (MILP no HiGHS) calcula o rateio e a tela mostra:
   - ganho em 12 meses em kWh e em R$ (pelo R$/kWh médio das UCs), saldo parado no fim, carga sobre o contrato (meta 90%) e injeção × contrato;
   - quantas UCs saem, reduzem, aumentam e ficam iguais, e a linha de corte com o motivo;
   - **Economia no mês da base**: custo cativo − fatura recebida − custos da GD (modelos TIM 40 a 43) ou a economia UC a UC do Orange (outros modelos);
   - **Rateio anterior: previsto × realizado**: a compensação prevista no último rateio desta usina contra a compensada no Orange nos meses seguintes à base dele;
   - parecer técnico (IA com guarda de números; texto padrão se a IA falhar) e a tabela das maiores mudanças.
4. O resultado também abre na ferramenta abaixo (gráficos e tabela completa). **Baixar planilha do rateio** entrega o modelo **"Análise de Rateios" (11/26)** da equipe preenchido: período do 1º mês com injeção até a base, meses de cada linha ("Meses c/ Dados"), consumo dos últimos 3 meses, fórmulas da equipe, UCs retiradas com M = 0, aba "Notas" e o rateio do otimizador nas colunas R e S. A ferramenta também lê esse modelo quando ele é enviado.
5. O quadro **Consumo das UCs por mês** mostra, para os 3 últimos meses, o consumo do Relatório Gerencial (usado na conta) e os totais da página Unidade Rateio GD, para conferir qual número a equipe usa.
6. Cada rateio fica guardado no banco (`orange/rateios.json` e a planilha em `orange/coletas/AAAA-MM/`), com a previsão usada no acompanhamento do próximo.

## Acompanhamento da carteira

Fica logo abaixo, em **Rateio GD › Quanto os rateios bateram**. Lista as usinas que já tiveram rateio feito aqui e, ao clicar em **Atualizar**, lê no Orange (só consulta):

- o bloco **Energia** dos últimos 12 meses, para comparar a compensação prevista no último rateio com a compensada nos meses fechados depois da base dele (aderência);
- o último **Relatório Gerencial aprovado** (até 3 meses para trás), com a economia em R$.

Os totais somam a carteira: aderência ponderada, economia do último relatório e ganho previsto em R$. O resultado fica em `orange/acompanhamento.json`. Se o tempo da rodada acabar, o resto fica na fila e o próximo **Atualizar** continua. Não há execução agendada; ela só será criada com autorização.

## Coleta em lote (opcional)

Fica em **Rateio GD › Conexão com o Orange**. Não há mais agenda mensal: o rateio é feito sob demanda.

- **Como trabalha:** cada rodada dura até cerca de 45 s. Ela baixa as UCs em lotes paralelos e lê o Relatório Gerencial em 6 usinas ao mesmo tempo. O que faltar fica para a rodada seguinte; **Coletar agora** continua sozinho até zerar as pendências.
- **O que guarda:** os resultados vão para o banco, em `orange/coletas/AAAA-MM/` e no índice `orange/coletas/ultimo.json`.
- **Economia:** o quadro soma a economia do Relatório Gerencial de cada usina (mesma regra do item 3).
- **Banco:** o banco é o projeto Supabase **aferi**. No plano gratuito ele pausa por inatividade; para reativar, use **Restore project**.

## Dados guardados no Supabase

Cada rateio sob demanda grava o que leu do Orange (migração `supabase/migrations/0007_orange_dados.sql`), por usina e competência:

| Tabela | Conteúdo | Chave |
|---|---|---|
| `orange_usinas` | usinas do login (nome, apelido, distribuidora) | id_usina |
| `orange_energia_mensal` | injetada, estimada (contrato) e compensada de cada mês (bloco Energia) | id_usina, competência |
| `orange_rateio_uc` | UCs do rateio de cada mês do período: percentual, saldo de créditos, compensável (médio e do mês), compensado, energia total consumida, R$/kWh | id_usina, competência, instalação (só dígitos) |
| `orange_relatorio_gerencial` | totais do Relatório Gerencial (versão aprovada quando houver): consumo, compensado, saldo, custo cativo, fatura recebida, custos da GD, economia e soma de cada coluna | id_usina, competência |

O login do Orange fica só nas variáveis `ORANGE_USUARIO` e `ORANGE_SENHA` da Vercel (sensíveis). O acesso funciona do servidor (região São Paulo), sem captcha. O robô só faz consultas; um teste confere que nenhuma ação de gravação do Orange é chamada.

**Mapear telas** (Rateio GD › Conexão com o Orange) visita as telas de empresas, faturas, validação de faturas, cadastro e ficha da usina, geração, consumo, financeiro, validação do relatório, relatório gerencial, gestão mensal e unidade rateio, e lista as chamadas que cada uma faz. O mapa (só a estrutura, sem dados de cliente) fica guardado em `orange/mapa.json` para programar as próximas capturas.

## Endereços do Orange (somente consulta)

Todos foram tirados do JavaScript público das telas. A sessão é aberta pelo login do formulário.

| Uso | Método e caminho | Parâmetros |
|---|---|---|
| Login | `POST /Login/Login` | `U`, `Tx_Email`, `Tx_Senha` (form). Se der erro, volta 302 para `/Login` com a mensagem em `#msgerro`. |
| Usinas do usuário | `GET /cadastrousinagd/usinausuario` | `data[]`: `Id_Usina`, `Tx_NomeUsina`, `Tx_Apelido`, `DistribuidoraNome` |
| UCs do rateio | `POST /unidaderateiogd/getpercentualrateiobyidsusina` | JSON `{usinaIds:[Id_Usina], competencia:"MM/AAAA"}`. Devolve `data[]` com `Nr_Numero_Instalacao`, `Tx_Apelido`, `Tx_SubGrupo`, `Nr_Percentual`, `Nr_Saldo_Kwh`, `Nr_MediaConsumoCompensavel_Kwh`, `Nr_MediaEnergiaCompensada_Kwh` e `Nr_RsKwh` (cada um também com a versão `_F`, formatada) |
| Status do relatório | `GET /gestaousinagd/resumoprocessamentocompetencia` | `id_usina`, `competencia=MM/AAAA`. `data.Nr_Status == 2` indica relatório processado |
| Clientes da usina | `GET /GestaoUsinaGD/GetClientesUsina/{Id_Usina}` | `data[]`: `Id`, `Titulo` (escolhe o cliente TIM) |
| Relatório Gerencial | `GET /GestaoUsinaGD/List` | `ClienteId`, `UsinaId`, `Competencia=MM/AAAA`. Devolve `data.list[].aaData[]` com `NrEnergiaTotalConsumida`, `NrEnergiaCompensada`, `PercentualRateioCompetencia`, `NrSaldoMensal`, `NrFaturaSimulada`, `NrFaturaRecebida`, `NrEconomiaUC` e `Nr_DespesaTotal_Final` |

**Nunca chamar** (são ações que gravam no Orange): `abrircadeado`, `aprovarversao`, `criarversao`, `RecalcularEnergia`, `ImportarTotalGD`, `SalvarAlteracoesDespesaTotal`, `InsertSchedule*` e `DeleteTotvsCgc_Pedido`.

## Código

- `src/modules/orange/cliente.ts`: sessão e login. Lê os segredos `ORANGE_USUARIO` e `ORANGE_SENHA`, guardados na Vercel como Sensitive.
- `src/modules/orange/gd.ts`: leitura das usinas, das UCs e do Relatório Gerencial, e geração das planilhas.
- `src/modules/orange/coleta.ts`: coleta automática, retomável e em paralelo.
- `src/app/api/admin/orange/buscar`: busca na hora, usada pelo Rateio GD.
- `src/app/api/admin/orange/coleta`: a coleta em si, mais o filtro de usinas.
- `src/app/api/cron/orange`: o cron mensal.

Regras: dados de clientes (UCs, faturas) nunca entram no repositório, e a senha nunca aparece no chat nem nos logs.
