# Memorial de cálculo do Rateio GD

Este memorial explica como a ferramenta calcula o rateio de créditos de geração distribuída: de onde vêm os dados, quais premissas assume, que contas faz, como o otimizador decide e quanto se pode confiar em cada número. Ele descreve o código que está no ar; quando o cálculo mudar, este texto muda junto.

## Índice

1. [Escopo e uso](#1-escopo-e-uso)
2. [Fontes de dados](#2-fontes-de-dados)
3. [Premissas](#3-premissas)
4. [Período, injeção, contrato e geração](#4-periodo-injecao-contrato-e-geracao)
5. [Projeção mês a mês](#5-projecao-mes-a-mes)
6. [Otimizador (programação linear inteira)](#6-otimizador-programacao-linear-inteira)
7. [Regra do contrato e metodologia da planilha](#7-regra-do-contrato-e-metodologia-da-planilha)
8. [Linha de corte e ações por UC](#8-linha-de-corte-e-acoes-por-uc)
9. [Indicadores do resultado](#9-indicadores-do-resultado)
10. [Economia em R$](#10-economia-em-r)
11. [Acompanhamento do previsto e realizado](#11-acompanhamento-do-previsto-e-realizado)
12. [Parecer técnico](#12-parecer-tecnico)
13. [Verificações de qualidade dos dados](#13-verificacoes-de-qualidade-dos-dados)
14. [Exemplo verificado: Alto do Pajeú I](#14-exemplo-verificado-alto-do-pajeu-i)
15. [Grau de confiança de cada número](#15-grau-de-confianca-de-cada-numero)
16. [Pendências de confirmação](#16-pendencias-de-confirmacao)
17. [Glossário](#17-glossario)

## 1. Escopo e uso

- O rateio é feito **por usina e sob demanda**: no Rateio GD, a pessoa escolhe a usina e o robô busca os dados no Orange na hora.
- O resultado é uma **proposta**. Nada é gravado no Orange: o robô só usa endereços de consulta. Aplicar o rateio continua sendo um passo humano.
- Todos os valores de energia estão em kWh. Consumo, compensação e injeção são **médias mensais**; ganhos e saldos são somas de **12 meses**.

## 2. Fontes de dados

Tudo vem do Orange System, com o login configurado no servidor (variáveis `ORANGE_USUARIO` e `ORANGE_SENHA`, guardadas como sensíveis na Vercel).

| Dado | Tela do Orange | Endereço consultado | Campos usados |
|---|---|---|---|
| Lista de usinas | Cadastro de usinas GD | `GET /cadastrousinagd/usinausuario` | Id_Usina, Tx_NomeUsina, DistribuidoraNome |
| UCs do rateio | Unidade Rateio GD | `POST /unidaderateiogd/getpercentualrateiobyidsusina` | Nr_Percentual, Nr_Saldo_Kwh, Nr_MediaConsumoCompensavel_Kwh, Nr_MediaEnergiaCompensada_Kwh, Nr_RsKwh, Tx_SubGrupo, Tx_Apelido |
| Relatório Gerencial | Gestão de Usinas GD | `GET /GestaoUsinaGD/List` (com a versão aprovada) | consumo, compensado, saldo, tarifa e colunas em R$ por UC (base e os 2 meses anteriores) |
| Versões do relatório | Gestão de Usinas GD | mesma resposta (`relatoriosGerencial`) | Id, aprovação, data e responsável |
| Energia da usina | Gestão de Usinas (bloco Energia) | filtro lido da própria tela | Injetada, Estimada e Compensada por mês; Geração realizada do período |

Regras de leitura:

- **Base do rateio:** a competência mais recente, até 6 meses para trás a partir do mês anterior, que tenha Relatório Gerencial **aprovado**. Dentro dela, vale a versão aprovada mais recente. Sem versão aprovada, usa a versão atual e avisa.
- **UCs:** as da usina escolhida, na competência da base. Para conferir UCs compartilhadas, o robô também lê (só consulta) a lista do rateio das outras usinas da mesma distribuidora e a injeção das que têm UC em comum (até 8).
- **Números:** formato brasileiro ("1.234,56"; "3.239.006" sem vírgula vale milhar). Quando o campo numérico vem zerado e a versão formatada (`_F`) traz valor, vale o valor diferente de zero.
- O robô nunca chama ações de gravação (abrir cadeado, criar ou aprovar versão, recalcular, importar, salvar, agendar, excluir). Há teste automático que confere isso.

## 3. Premissas

| Premissa | Valor usado | Efeito |
|---|---|---|
| Consumo de cada UC por mês | "Consumo Compensável" médio do Orange, constante nos 12 meses | Define quanto crédito cada UC consegue usar |
| Saldo de cada UC no início | "Saldo kWh" do Orange | UCs com saldo podem receber menos |
| Injeção por mês | Média dos meses com fatura da usina lida no Orange, constante (sem sazonalidade) | Define o crédito a dividir |
| Horizonte da projeção | 12 meses, a partir do mês 1 | Ganhos e saldos são somas de 12 meses |
| Validade dos créditos | 60 meses (não vencem dentro da projeção) | Crédito não usado vira saldo |
| Cenário de consumo menor | 90% do consumo, com peso 40% (cenário médio pesa 60%) | Deixa o rateio robusto a uma queda de consumo |
| Reserva de saldo | 1 mês de consumo compensável por UC | Só desempata: guardar crédito não tem valor |
| Percentual mínimo de quem fica | 0,01% | UC que fica no rateio recebe ao menos isso |
| Precisão do percentual | 2 casas decimais (0,01%) | Grade aceita pela distribuidora |
| Meta de carga pelo contrato | 90% da energia contratada | Teto para agregar carga nova |
| Incluir UCs novas | Não, no rateio sob demanda | Só redistribui entre as UCs atuais |
| Crédito entre UCs | Não passa de uma UC para outra | O saldo é de cada UC |

## 4. Período, injeção, contrato e geração

Segue o modelo "Análise de Rateios" (11/26) da equipe: cada linha do cabeçalho tem os próprios meses (coluna "Meses c/ Dados").

```
início        = janeiro do ano da base (1º mês com dados, se a usina começou depois;
                12 meses até a base, se o ano ainda não tem injeção lida)
fim           = mês da base (último Relatório Gerencial aprovado)
contratada    = Σ Estimada de todos os meses do período        D6 = meses do período
gerada        = Geração realizada do período                    D7 = meses do período
injetada      = Σ Injetada dos meses com fatura da usina lida   D8 = esses meses
consumida     = Σ "Energia Total Consumida" das UCs em todos os meses do período (Unidade Rateio GD)
                D9 = meses com consumo (a média divide pela quantidade certa de competências)
média por mês = total da linha ÷ meses da própria linha         (coluna E)
```

O Orange registra Injetada 0 quando a fatura da usina ainda não foi lida, por isso a injeção só conta os meses lidos. O consumo de cada mês é o total "Energia Total Consumida" da página Unidade Rateio GD naquela competência; sem ele, o consumo do Relatório Gerencial daquele mês. Conferido com a planilha da equipe: os meses batem ao centavo. A planilha da equipe usou só os 3 últimos meses por ser um recorte daquela usina; a regra é somar todos os meses do período e dividir pelos que têm consumo. O Relatório Gerencial pode vir incompleto (em Pajeú I, agosto/2026 somava 38.015 kWh contra 921.029 na Unidade Rateio GD), por isso ele é só reserva.

Por que janeiro: com a janela de 12 meses, a usina da CPFL Paulista entrava com out–dez/2025 (sol forte) e a injeção média subia de 203.741 para 241.550 kWh/mês, inflando o ganho. A equipe usa o ano da base.

A projeção usa as médias por mês: injeção = E8, contrato = E6, consumo = E9.

## 5. Projeção mês a mês

Para um rateio (percentual `pᵢ` de cada UC), a projeção repete por 12 meses, UC a UC:

```
crédito      = pᵢ/100 × injeção do mês
uso direto   = mín(crédito, consumo)
uso de saldo = mín(saldo, consumo − uso direto)
saldo        = saldo + crédito − uso direto − uso de saldo
compensado   = uso direto + uso de saldo
```

Somando todas as UCs, a energia compensada em 12 meses é igual a injeção + saldo inicial − saldo final. Como a injeção é fixa, **maximizar a compensação é o mesmo que minimizar o crédito que fica parado em saldo**. O ganho de um rateio vem de tirar crédito de quem não consegue usar e dar a quem consome sem crédito. Ele não cria energia.

## 6. Otimizador (programação linear inteira)

O rateio é calculado por um modelo de programação linear inteira mista (MILP), resolvido pelo HiGHS, um solver aberto de alto desempenho.

**Variáveis por UC:** percentual `x` (0 a 100), crédito usado em cada mês e cenário, saldo acima da reserva no fim, afastamento do percentual atual e, quando a UC pode sair, uma variável binária "fica/sai".

**Restrições:**

```
Σ x = 100
saldo nunca negativo:   Σ uso até o mês t − x/100 × Σ injeção até o mês t ≤ saldo inicial
uso do mês ≤ consumo do cenário
quem fica:              x ≥ 0,01%;  quem sai: x = 0
saída permitida só para UC sem consumo compensável ou com saldo ≥ 3 meses de consumo
```

**Objetivo (minimizar):**

```
Σ cenários peso × ( − Σ crédito usado × valor do kWh  +  1 × saldo acima da reserva no fim × valor do kWh )
+ 0,25 × injeção média/100 × Σ |x − x atual|        (estabilidade: muda pouco quem já está bem)
+ 0,05 × falta de reserva                           (só desempate)
```

Os cenários são o consumo médio (peso 60%) e o consumo 10% menor (peso 40%). O "valor do kWh" é 1 para todas as UCs, porque a coluna R$/kWh do Orange é o preço médio da conta e não a tarifa. Assim, maximizar kWh é o mesmo que maximizar R$. Quando há valor por subgrupo informado, o objetivo passa a ser em reais.

**Refino exato:** o ótimo do modelo é arredondado para a grade de 0,01% e refinado por trocas entre pares de UCs de 1%, 0,1% e 0,01%, até nenhuma troca melhorar. O objetivo se separa por UC e é côncavo em cada percentual, então esse ponto é o ótimo da grade.

**Trava de segurança:** o resultado é comparado com a regra proporcional nas mesmas condições, no mesmo critério (60% cenário médio + 40% consumo menor). Se a regra proporcional for melhor, por exemplo porque o solver parou no limite de 25 s, fica a regra proporcional e a tela avisa.

**Regra proporcional (reserva e comparação):**

```
queima     = mín(consumo, máx(0, saldo − 1 mês de consumo) ÷ 12)
necessidade = máx(0, mín(cobertura × consumo, consumo − queima))
percentual ∝ necessidade
```

"Solução ótima" quer dizer ótima **para os dados e premissas acima**. Se o consumo ou o saldo vierem errados do Orange, o ótimo também sai errado. A seção 13 trata disso.

## 7. Regra do contrato e metodologia da planilha

A carga das UCs deve ficar até 90% da energia contratada. A ferramenta não agrega carga para compensar uma geração baixa. Conta da planilha modelo (D12, "Quantidade ideal de consumo a ser agregado"):

```
carga sobre o contrato = consumo médio das UCs ÷ contratada/mês
se 90% × contratada > consumida:  agregar = 90% × contratada − compensável + 10% × saldo
senão:                            agregar = 0
```

O consumo médio vem do Relatório Gerencial; sem ele, é estimado pela lista de UCs.

A planilha baixada (pelo robô ou pela tela) é o modelo "Análise de Rateios" (11/26), com as mesmas fórmulas da equipe (colunas L a Q):

```
L = saldo × 30%   se (E10 compensável + E13 agregado > E8 injeção média), senão 0
M = se L > compensável: compensável × M8;  senão: compensável − L
N = M ÷ Σ M          O = N × injeção média          P = se saldo > 0: compensável − O
```

- As UCs que o otimizador retira ficam com **M = 0**, como o analista faz à mão. A aba "Notas" lista as UCs com novo rateio zero e as sem consumo compensável com saldo.
- As colunas R e S trazem o **percentual proposto pelo otimizador** e a ação de cada UC. É esse o rateio recomendado; a coluna N é a fórmula da planilha.
- O "Máximo Compensável" (M8) sai de uma busca de 0% a 200% com a projeção completa e o mesmo critério do otimizador, já com as retiradas zeradas. Se a planilha importada já tinha um M8 que rende o mesmo, ele é mantido.

## 8. Linha de corte e ações por UC

Cada UC recebe uma ação comparando o percentual proposto com o atual: **sai** (proposto 0), **reduz**, **aumenta** ou **fica igual**.

A linha de corte explica quem sai:

- **sem consumo compensável:** o crédito iria direto para saldo parado;
- **saldo alto:** saem as UCs cujo saldo cobre pelo menos N meses de consumo (N é o menor valor entre as que saem);
- **carga acima do contrato:** quando a saída não se explica pelo saldo.

A tabela "Mudanças por UC" mostra até 60 UCs: primeiro as que saem, depois as maiores mudanças de percentual, com o motivo de cada uma.

## 9. Indicadores do resultado

| Indicador | Conta |
|---|---|
| Ganho em 12 meses (kWh) | compensado com o rateio proposto − compensado com o atual, cenário médio |
| Cenário conservador | o mesmo ganho, com consumo = o maior entre compensável e compensado médio de cada UC |
| Descontando outras usinas | o mesmo ganho, com consumo = compensável − crédito que a UC já recebe de outras usinas (percentual × injeção média de cada uma) |
| Ganho em R$ | ganho em kWh × mediana do R$/kWh das UCs |
| Saldo parado no fim | Σ saldo das UCs no fim dos 12 meses, proposto e atual |
| Carga sobre o contrato | consumo médio ÷ contratada/mês |
| Injeção média | injeção/mês (seção 4), comparada com a contratada/mês |

## 10. Economia em R$

"Economia no mês da base" vem do Relatório Gerencial aprovado, somando as UCs:

- **Modelo TIM** (regras 40 a 43 do Orange):
  `economia = consumo × tarifa cativo − fatura recebida − (fatura da usina/demanda + arrendamento + O&M + aluguel do terreno)`
- **Outros modelos:** soma da coluna "Economia da UC" do próprio Orange.

A tela mostra o total de cada coluna do relatório, para conferir com a linha TOTAL do Orange. **A fórmula do modelo TIM ainda não foi confirmada pela Replace** (seção 16).

O **ganho em R$** do rateio (seção 9) é outra coisa: é o valor estimado dos kWh a mais que o rateio proposto compensa, pela mediana do R$/kWh. Essa coluna é o preço médio da conta, não a tarifa de energia, então o valor é aproximado.

## 11. Acompanhamento do previsto e realizado

Cada rateio feito fica guardado com a compensação prevista por mês:

```
previsto/mês = compensado do rateio proposto em 12 meses ÷ 12
realizado/mês = média da "Compensada" do bloco Energia nos meses fechados depois da base
aderência = realizado ÷ previsto
```

O quadro "Quanto os rateios bateram" faz isso para todas as usinas já rateadas e soma a carteira. A aderência da carteira é Σ realizado ÷ Σ previsto. Ela só vale se o rateio proposto foi aplicado no Orange. A "Compensada" do bloco Energia é a compensação da usina; a previsão inclui uso de saldo das UCs.

## 12. Parecer técnico

O parecer é redigido pela IA (Groq), que recebe **só totais e apelidos**, nunca números de instalação. Uma guarda confere se todo número do texto existe no cálculo. Se a IA falhar, inventar número ou passar do tempo, vale um texto padrão com os mesmos números. A IA não decide nada no rateio: quem decide é o otimizador. Os pontos de atenção dos dados (seção 13) entram no parecer.

## 13. Verificações de qualidade dos dados

Todo resultado traz o quadro "Confiabilidade dos dados", com estas verificações:

| Verificação | Quando aparece | Por que importa |
|---|---|---|
| Saldo zero em todas as UCs | 10 UCs ou mais, todas com saldo 0 | Se houver saldo real, as UCs com saldo deveriam receber menos |
| Relatório com saldo, lista sem | Relatório Gerencial tem saldo e a lista do rateio não | O saldo não chegou ao cálculo |
| UCs em outras usinas | a mesma instalação aparece, com percentual, no rateio de outra usina da mesma distribuidora | Parte do consumo da UC já é coberta por outra usina; o ganho é recalculado descontando esse crédito |
| Compensado muito acima da injeção | Σ compensado médio > 1,2 × injeção | As UCs usam saldo ou recebem crédito de outra usina; o consumo pode não estar todo disponível para esta usina |
| Compensado acima do compensável | UCs com compensado > 105% do compensável | O consumo usado na conta pode estar subestimado |
| Poucos meses de injeção | menos de 6 meses com fatura lida | A média pode não representar o ano |
| UCs sem R$/kWh | R$/kWh ausente | O valor em R$ usa a mediana das demais |

## 14. Exemplo verificado: Alto do Pajeú I

Dados reais do Orange, base 09/2026: 405 UCs.

| Entrada | Valor | Conferência |
|---|---|---|
| Meses com injeção | 4 (01, 06, 08 e 09/2026) | demais meses com Injetada 0 |
| Injeção/mês | 458.836 kWh | (461.889 + 355.738 + 480.283 + 537.434) ÷ 4 |
| Contratada/mês | 352.638 kWh | (358.419 + 346.857 + 358.419 + 346.857) ÷ 4 |
| Consumo compensável | 936.876 kWh/mês | soma da coluna nas 405 UCs |
| Carga sobre o contrato | 265,7% | 936.876 ÷ 352.638 |
| Saldo das UCs | 0 kWh | as 405 UCs vieram com saldo 0 |

Resultado:

| Indicador | Valor | Conferência independente |
|---|---|---|
| Ganho em 12 meses (base) | +729.488 kWh | 49 UCs recebem hoje mais crédito que o compensável: 60.791 kWh/mês parados × 12 = 729.488, recalculado fora da ferramenta |
| Compensado proposto | 5.506.032 kWh | = injeção × 12: o proposto usa todo o crédito |
| Ganho em R$ | ≈ R$ 413.682 | 729.488 × 0,5671 (mediana do R$/kWh) |
| Ganho no cenário conservador | +31.512 kWh (≈ R$ 17.870) | mesmo recálculo, com consumo = o maior entre compensável e compensado |

**Leitura honesta:** a aritmética confere. Mas o ganho depende de uma premissa que os dados não sustentam bem. O compensado médio das UCs (1.119.303 kWh/mês) é 2,4 vezes a injeção da usina, 94 UCs compensam mais do que o compensável e todas vieram com saldo 0. Enquanto isso não for esclarecido no Orange, o ganho de Pajeú I deve ser tratado como uma faixa de **+31.512 a +729.488 kWh em 12 meses**, não como um número exato.

### Segundo exemplo: planilha da equipe (CPFL Paulista, base 09/26)

A planilha que a equipe preencheu à mão, importada na ferramenta: 132 UCs, 136.650 kWh de saldo (46 UCs com saldo).

| Conferência | Resultado |
|---|---|
| Cabeçalho refeito pela ferramenta (LibreOffice) | igual ao da equipe: contratada 218.400/mês, gerada 200.651, injeção 203.740,6, consumo 308.452,88, compensável 288.780,47, saldo 136.649,85, agregar 0 |
| UCs retiradas pelo otimizador | as mesmas 2 que a equipe zerou à mão: uma com saldo de 28 meses de consumo, outra sem consumo compensável |
| Compensado em 12 meses | rateio atual 2.500.116 kWh; fórmula da equipe (M8 10%) 2.561.196; otimizador 2.561.196 |
| Saldo parado no fim | atual 81.421 kWh; proposto 20.341 kWh |

Nesta usina, a fórmula da equipe com as 2 UCs zeradas já chega ao ótimo da compensação: o ganho sobre o rateio atual é de +61.080 kWh em 12 meses, e o otimizador confirma as mesmas decisões.

## 15. Grau de confiança de cada número

| Número | Origem | Confiança | Observação |
|---|---|---|---|
| Percentuais atuais, UCs, subgrupo | Orange (lista do rateio) | Alta | lidos direto, soma 100% conferida |
| Injeção/mês | Orange (bloco Energia) | Média | média dos meses com fatura lida; sem sazonalidade |
| Contratada/mês | Orange (Estimada) | Média | convenção da planilha: Estimada ÷ meses |
| Consumo compensável | Orange (média) | **A confirmar** | pode não ser todo disponível para esta usina (seção 13) |
| Saldo das UCs | Orange | **A confirmar** | veio 0 em todas as UCs de Pajeú I e Rajada |
| Rateio proposto | Otimizador | Alta para os dados | ótimo matemático para as entradas; herda os erros delas |
| Ganho em kWh | Projeção | Média | mostrar como faixa (base e conservador) |
| Ganho em R$ | Projeção × mediana R$/kWh | Baixa | preço médio da conta, não tarifa |
| Economia do mês (TIM) | Relatório Gerencial | **A confirmar** | fórmula a validar com a Replace |
| Aderência | Orange (Compensada) ÷ previsão | Média | só vale se o rateio foi aplicado |

## 16. Pendências de confirmação

1. **Consumo e saldo das UCs:** confirmar no Orange se o saldo das UCs de Pajeú I é mesmo 0. O robô já confere sozinho se as UCs estão no rateio de outras usinas da mesma distribuidora visíveis no login e mostra o ganho descontando esse crédito; usinas fora do login não entram nessa conferência.
2. **Fórmula de economia TIM:** confirmar se a Replace usa custo cativo − fatura recebida − custos da GD, ou a coluna Despesa Total GD.
3. **Valor do kWh:** se houver a tarifa de energia por subgrupo, informar para o ganho em R$ deixar de ser aproximado.
4. **Sazonalidade:** com 12 meses de injeção lidos, a projeção pode usar o perfil mensal em vez da média.

## 17. Glossário

- **Compensável:** consumo da UC que pode ser abatido com crédito (média mensal do Orange).
- **Compensado:** consumo efetivamente abatido com crédito (média mensal do Orange).
- **Saldo:** crédito acumulado da UC, que ela usa quando o crédito do mês não cobre o consumo.
- **Injeção:** energia que a usina entrega à rede e vira crédito para as UCs do rateio.
- **Contratada (Estimada):** energia que a usina deve gerar pelo contrato.
- **Rateio:** percentual da injeção que vai para cada UC; soma 100%.
- **Aderência:** compensação realizada ÷ prevista.
