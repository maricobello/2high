# Limiar

Card game online baseado no livro de regras "Iniciativa Limiar" (v0.6): três seitas, rituais com PR/VR,
intensidades I–III e Grande Ritual. Partidas contra a máquina, com amigos (sala por código/link) e
ranqueadas (Elo), pacotes de 3 cartas a cada 2 horas, coleção e montagem de baralhos.

- `src/engine.js` motor de regras determinístico (mesma semente + mesmas decisões = mesma partida)
- `src/ai.js` adversário da máquina (3 níveis)
- `src/match.js` tela da partida; `src/main.js` demais telas; `src/net.js` Supabase e sincronização
- `supabase/` esquema, funções e cartas (projeto `limiar-jogo`)

## Comandos

```
npm ci
npm test          # 360 partidas IA x IA + simulação online (dois motores)
npm run dev       # build + servidor em http://localhost:5174
npm run build     # dist/index.html (arquivo único)
node tests/smoke.mjs 60   # navegador: PC e celular, prints em tests/prints/
```

`?demo=pacote` mostra a abertura de pacote sem servidor.

## Online

Login só com apelido (login anônimo do Supabase: precisa estar ligado em Authentication → Providers).
Cada navegador roda o motor inteiro; só as decisões vão para a tabela `moves`. Por isso um cliente
modificado consegue ver a mão do adversário: aceitável para jogar entre amigos, não para torneio com prêmio.
O resultado é confirmado pelos dois lados (quem admite derrota encerra na hora; divergência vira "disputed").
