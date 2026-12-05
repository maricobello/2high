# Versões antigas

`v1/index.html` é a primeira versão do jogo, fiel ao livro de regras "Iniciativa Limiar" v0.6
(Condutores, rituais com PR/VR, intensidades I–III, Roteiro e Grande Ritual). Fica em `/v1/` no site.

Montada a partir do commit `f3f6847` com as mudanças de `v1-alteracoes.patch`:

- vitória com 7 Ruptura (o livro pede sete rituais concluídos; a versão original usava cinco);
- cronômetro do livro contra a máquina: 90 s por turno, ou 120 s (Aprendizado) e 45 s (Blitz);
  ele só corre na fase de Ação;
- só contra a máquina: o banco online agora é da versão atual;
- dados salvos com o prefixo `limiar1.`, separados do jogo atual.

Para remontar: `git worktree add /tmp/v1 f3f6847`, aplique o patch em `/tmp/v1`,
rode `node limiar/scripts/build.mjs` lá e copie `limiar/dist/index.html` para `versoes/v1/`.
