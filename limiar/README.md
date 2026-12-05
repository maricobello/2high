# Limiar: Três Altares

Card game online com os personagens e seitas da "Iniciativa Limiar". Partida curta: 6 turnos e 3 altares;
a energia cresce a cada turno (turno 1 = 1, turno 6 = 6), os dois jogadores colocam personagens em segredo
e as cartas viram juntas. Vence quem tiver mais força em 2 dos 3 altares (empate: força total).

Partidas contra a máquina (3 níveis), ranqueadas (Elo) e casuais: busca automática sem pontos de ranking ou sala
com amigo por código/link. Depois de jogar com um amigo, "Revanche" abre a próxima partida direto, sem código; pacotes de
3 cartas a cada 2 horas, coleção e montagem de baralhos (12 personagens diferentes). Cada partida dá XP;
cada nível e a primeira vitória do dia dão 1 pacote, e vitórias seguidas dão XP extra.

Música e efeitos sonoros são sintetizados no navegador (`src/audio.js`, sem arquivos de áudio), com
botões separados para música e som.

- `src/cards.js` 30 personagens, 8 altares, baralhos iniciais (e os textos para gerar a arte)
- `src/engine.js` motor determinístico (mesma semente + mesmas jogadas = mesma partida)
- `src/ai.js` máquina: testa combinações de cartas e altares numa cópia da partida
- `src/match.js` tela da partida e tutorial; `src/main.js` demais telas; `src/net.js` Supabase e sincronização
- `art/` retratos e altares em WebP, gerados com FLUX (Pollinations, grátis) por `scripts/arte.py`
- `supabase/` esquema, funções e cartas (projeto `limiar-jogo`); `03_tres_altares.sql` é a mecânica atual,
  `04_progresso.sql` o XP e os níveis, `05_casual_revanche.sql` a fila casual e a revanche, `functions/conta` a criação de senha

## Comandos

```
npm ci
npm test                      # regras, IA x IA e simulação online (dois motores)
npm run dev                   # build + servidor em http://localhost:5174
npm run build                 # dist/index.html + dist/art/
node tests/smoke.mjs 90       # navegador: PC e celular contra a máquina, prints em tests/prints/
node tests/online.mjs [url]   # dois navegadores: sala, revanche e casual (cria contas zzteste_*; apague depois)
node scripts/sql-cartas.mjs   # INSERT das cartas para o banco
```

`?demo=pacote` mostra a abertura de pacote sem servidor.

## Online

Entrada com usuário e senha. Não há e-mail: a conta usa um endereço interno derivado do usuário, e a
senha é gravada pela função `conta` (que confirma o endereço sem enviar nada). Contas antigas, só com
apelido, continuam funcionando e veem um aviso para criar senha. Cada navegador roda o motor inteiro; só as jogadas de
cada turno vão para a tabela `moves` (uma por jogador por turno, função `push_play`). Ao recarregar,
as jogadas salvas são refeitas. Um cliente modificado consegue ver a mão do adversário: aceitável para
jogar entre amigos, não para torneio com prêmio. O resultado é confirmado pelos dois lados (quem admite
derrota encerra na hora; empate e vitória precisam dos dois; divergência vira "disputed").
