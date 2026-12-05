// Cartas dos três baralhos do Livro de Regras v0.6.
// Cada efeito recebe o jogo (g) e um contexto; as escolhas passam por g.ask*,
// que pergunta ao jogador humano ou à máquina.

export const AFF_NAME = { C: "Caos", K: "Carne", D: "Devoção", N: "Neutra" };
export const TYPE_NAME = {
  cond: "Condutor",
  ritual: "Ritual",
  equip: "Equipamento",
  interv: "Intervenção",
  mat: "Material",
  cen: "Cenário",
  grand: "Grande Ritual",
};

// ---------------------------------------------------------------- atalhos de efeito
const other = (ctx) => (r) => r !== ctx.ritual;

async function suppressOpp(g, ctx, max, extra) {
  const es = await g.chooseEntries(ctx.pid, "opp", { title: max > 1 ? `Suprima até ${max} adversários` : "Suprima um adversário", purpose: "suppress", max, filter: extra });
  for (const e of es) g.suppress(e);
  return es;
}
async function dmgOpp(g, ctx, n, max) {
  const es = await g.chooseEntries(ctx.pid, "opp", { title: max > 1 ? `${n} de dano a até ${max} adversários` : `${n} de dano a um adversário`, purpose: "damage", amount: n, max });
  for (const e of es) await g.damage(e, n, { pid: ctx.pid });
}
async function dmgAllOpp(g, ctx, n) {
  for (const e of [...g.P(g.opp(ctx.pid)).field]) await g.damage(e, n, { pid: ctx.pid });
}
async function interfereOpp(g, ctx, kinds, max = 1, title) {
  const rs = await g.chooseRits(ctx.pid, "opp", { title: title ?? kinds.map((k) => g.verb(k)).join(" e ") + " um ritual adversário", purpose: kinds[0], max });
  for (const r of rs) for (const k of kinds) await g.interfere(r, k, ctx.pid);
  return rs;
}
async function protectAlly(g, ctx, max = 1) {
  const rs = await g.chooseRits(ctx.pid, "ally", { title: max > 1 ? `Proteja até ${max} outros rituais aliados` : "Proteja outro ritual aliado", purpose: "protect", max, filter: other(ctx) });
  for (const r of rs) g.protect(r);
  return rs;
}
async function accelAlly(g, ctx, total = 1) {
  // "Remova até N PR de outros rituais aliados": distribui um a um.
  for (let i = 0; i < total; i++) {
    const rs = await g.chooseRits(ctx.pid, "ally", { title: total > 1 ? `Acelere outro ritual aliado (${i + 1}/${total})` : "Acelere outro ritual aliado", purpose: "accel", filter: (r) => other(ctx)(r) && r.pr > 0, optional: i > 0 });
    if (!rs.length) break;
    g.accel(rs[0], 1);
  }
}
async function healAlly(g, ctx, n) {
  const es = await g.chooseEntries(ctx.pid, "ally", { title: `Cure ${n} de um aliado`, purpose: "heal", amount: n, filter: (e) => e.dmg > 0 });
  for (const e of es) g.heal(e, n);
}
async function recoverMats(g, ctx, max, maxVr) {
  await g.recoverMat(ctx.pid, (c) => maxVr == null || g.def(c).vr <= maxVr, { max, title: maxVr == null ? `Recupere até ${max} materiais` : `Recupere ${max > 1 ? `até ${max} materiais` : "um material"} de até ${maxVr} VR` });
}

// ---------------------------------------------------------------- definições
const D = [];
const add = (deck, type, qty, o) => D.push({ deck, type, qty, ...o });

// ================================================================ BRASÍLIA (Caos)
add("bsb", "cond", 2, {
  id: "cesar", name: "César Alencar", sub: "O Deputado", aff: ["C"], mob: 1, imp: 1, int: 6, rr: 1,
  text: "Articulação política: ativa; observe a mão adversária e escolha uma carta para ser embaralhada no baralho do dono. Ele compra uma substituta.",
  active: {
    can: (g, e) => g.P(g.opp(e.owner)).hand.length > 0,
    run: async (g, e) => {
      const o = g.opp(e.owner);
      const [c] = await g.askCards(e.owner, g.P(o).hand, { title: "Escolha uma carta da mão adversária para embaralhar", purpose: "oppHandBest" });
      if (c) { g.moveToDeck(o, c, "shuffle"); await g.draw(o, 1); }
    },
  },
});
add("bsb", "cond", 2, {
  id: "alexandre", name: "Alexandre Nascimento", aff: ["C"], mob: 1, imp: 2, int: 6, rr: 0,
  text: "Em busca de respostas: ao mobilizar, observe as três primeiras cartas do próprio baralho. Coloque uma na mão e as demais no fundo.",
  onMobilize: (g, e) => g.topArrange(e.owner, e.owner, 3, "oneToHandRestBottom"),
});
add("bsb", "cond", 2, {
  id: "rubens", name: "Delegado Rubens Nogueira", aff: ["N"], mob: 1, imp: 2, int: 7, rr: 0,
  text: "Eu preciso voltar para casa: uma vez por rodada, pode receber um ataque destinado a outro Condutor aliado.",
});
add("bsb", "cond", 2, {
  id: "karina", name: "Karina Pereira", sub: "A Engenheira", aff: ["C"], mob: 1, imp: 1, int: 5, rr: 1,
  text: "Engenharia de contingência: ativa; descarte um material disponível para recuperar outro de VR igual ou inferior.",
  active: {
    can: (g, e) => g.P(e.owner).mats.length > 0 && g.P(e.owner).discard.some((c) => g.def(c).type === "mat"),
    run: async (g, e) => {
      const p = g.P(e.owner);
      const [m] = await g.askCards(e.owner, p.mats, { title: "Descarte um material disponível", purpose: "discardMatHigh" });
      if (!m) return;
      const vr = g.def(m).vr;
      g.discardMatInst(e.owner, m);
      await g.recoverMat(e.owner, (c) => g.def(c).vr <= vr && c !== m, { max: 1, title: `Recupere um material de até ${vr} VR` });
    },
  },
});
add("bsb", "cond", 2, {
  id: "militar", name: "Militar do Regime", aff: ["N"], mob: 1, imp: 2, int: 5, rr: 0, tags: ["mob"],
  text: "Repressão: +1 de dano contra Condutores vinculados a rituais. Mob.",
});
add("bsb", "cond", 1, {
  id: "operador", name: "Operador da AuroraEnergia", aff: ["N"], mob: 1, imp: 1, int: 4, rr: 0, tags: ["mob"],
  text: "Abastecimento: ao mobilizar, carregue um material adicional. Mob.",
  onMobilize: (g, e) => g.loadMat(e.owner, 1),
});
add("bsb", "cond", 1, {
  id: "agente", name: "Agente do Governo", aff: ["N"], mob: 1, imp: 1, int: 5, rr: 0, tags: ["mob"],
  text: "Vigilância governamental: ao mobilizar, observe uma carta aleatória da mão adversária. Mob.",
  onMobilize: async (g, e) => {
    const h = g.P(g.opp(e.owner)).hand;
    if (h.length) await g.showCards(e.owner, [h[Math.floor(g.rand() * h.length)]], "Carta aleatória da mão adversária");
  },
});

add("bsb", "ritual", 2, {
  id: "esquecimento", name: "Esquecimento", aff: ["C"], pr: 1, costs: [2, 4, 7],
  texts: ["Suprima um adversário.", "Suprima até dois.", "Suprima até três."],
  fx: [(g, c) => suppressOpp(g, c, 1), (g, c) => suppressOpp(g, c, 2), (g, c) => suppressOpp(g, c, 3)],
});
add("bsb", "ritual", 2, {
  id: "desestabilizacao", name: "Desestabilização", aff: ["C"], pr: 0, costs: [2, 4, 6],
  texts: ["Atrase um ritual adversário.", "Atrase e Corrompa um ritual adversário.", "Atrase até dois e Corrompa um deles."],
  fx: [
    (g, c) => interfereOpp(g, c, ["delay"]),
    (g, c) => interfereOpp(g, c, ["delay", "corrupt"]),
    async (g, c) => {
      const rs = await interfereOpp(g, c, ["delay"], 2, "Atrase até dois rituais adversários");
      if (rs.length) {
        const [r] = await g.chooseRits(c.pid, "opp", { title: "Corrompa um deles", purpose: "corrupt", filter: (x) => rs.includes(x) });
        if (r) await g.interfere(r, "corrupt", c.pid);
      }
    },
  ],
});
add("bsb", "ritual", 2, {
  id: "abertura", name: "Abertura do Limiar", aff: ["C"], pr: 2, costs: [3, 5, 7],
  texts: ["Acelere outro ritual aliado.", "Remova até dois PR de outros rituais aliados.", "Zere os PR de outro ritual aliado."],
  fx: [
    (g, c) => accelAlly(g, c, 1),
    (g, c) => accelAlly(g, c, 2),
    async (g, c) => {
      const [r] = await g.chooseRits(c.pid, "ally", { title: "Zere os PR de outro ritual aliado", purpose: "accel", filter: (r) => other(c)(r) && r.pr > 0 });
      if (r) g.accel(r, r.pr);
    },
  ],
});
add("bsb", "ritual", 2, {
  id: "colapso", name: "Colapso Estrutural", aff: ["C"], pr: 1, costs: [2, 4, 6],
  texts: ["2 de dano a um adversário.", "2 de dano a até dois adversários.", "3 de dano a todos os adversários."],
  fx: [(g, c) => dmgOpp(g, c, 2, 1), (g, c) => dmgOpp(g, c, 2, 2), (g, c) => dmgAllOpp(g, c, 3)],
});
add("bsb", "ritual", 2, {
  id: "distorcao", name: "Distorção Ritualística", aff: ["C"], pr: 1, costs: [2, 4, 6],
  texts: ["Corrompa um ritual adversário.", "Corrompa e Contamine um ritual adversário.", "Corrompa e Contamine até dois."],
  fx: [
    (g, c) => interfereOpp(g, c, ["corrupt"]),
    (g, c) => interfereOpp(g, c, ["corrupt", "contam"]),
    (g, c) => interfereOpp(g, c, ["corrupt", "contam"], 2, "Corrompa e Contamine até dois rituais"),
  ],
});
add("bsb", "ritual", 1, {
  id: "supressao", name: "Supressão", aff: ["C"], pr: 0, costs: [2, 4, 6],
  texts: ["Suprima um adversário.", "Suprima-o e descarte seu equipamento.", "Suprima até dois adversários."],
  fx: [
    (g, c) => suppressOpp(g, c, 1),
    async (g, c) => { for (const e of await suppressOpp(g, c, 1)) g.discardEquip(e); },
    (g, c) => suppressOpp(g, c, 2),
  ],
});
add("bsb", "ritual", 1, {
  id: "apagamento", name: "Apagamento de Vestígios", aff: ["C"], pr: 1, costs: [2, 4, 6],
  texts: ["Descarte um material adversário de até 2 VR.", "Descarte até dois de até 2 VR cada.", "Descarte até dois de qualquer VR."],
  fx: [
    (g, c) => g.discardOppMats(c.pid, 1, 2),
    (g, c) => g.discardOppMats(c.pid, 2, 2),
    (g, c) => g.discardOppMats(c.pid, 2, 99),
  ],
});
add("bsb", "ritual", 1, {
  id: "vortex", name: "O Vórtex", aff: ["C"], pr: 2, costs: [2, 4, 6],
  texts: ["1 de dano a cada adversário.", "2 de dano a cada adversário.", "3 de dano a todos os Condutores, inclusive aliados."],
  fx: [
    (g, c) => dmgAllOpp(g, c, 1),
    (g, c) => dmgAllOpp(g, c, 2),
    async (g, c) => {
      for (const e of [...g.P(g.opp(c.pid)).field, ...g.P(c.pid).field]) await g.damage(e, 3, { pid: c.pid });
    },
  ],
});
add("bsb", "ritual", 1, {
  id: "ruido", name: "Ruído na Realidade", aff: ["C"], pr: 1, costs: [2, 4, 6],
  texts: ["O adversário embaralha uma carta aleatória da mão no deck e compra outra.", "Observe a mão adversária; escolha até duas para embaralhar. Ele compra igual número.", "O adversário embaralha toda a mão e compra quatro."],
  fx: [
    async (g, c) => {
      const o = g.opp(c.pid), h = g.P(o).hand;
      if (!h.length) return;
      g.moveToDeck(o, h[Math.floor(g.rand() * h.length)], "shuffle");
      await g.draw(o, 1);
    },
    async (g, c) => {
      const o = g.opp(c.pid);
      const cs = await g.askCards(c.pid, g.P(o).hand, { title: "Escolha até duas cartas da mão adversária", purpose: "oppHandBest", max: 2 });
      for (const x of cs) g.moveToDeck(o, x, "shuffle");
      await g.draw(o, cs.length);
    },
    (g, c) => g.shuffleHandDraw(g.opp(c.pid), 4),
  ],
});

add("bsb", "equip", 2, { id: "pistola", name: "Pistola Funcional", imp: 1, text: "+1 IMP ao equipado." });
add("bsb", "equip", 1, { id: "credencial", name: "Credencial Governamental", text: "Uma vez por turno, mobilize outro humano de MOB 1 por 0 AP; respeite o limite normal de mobilização." });
add("bsb", "equip", 1, { id: "ferramentas", name: "Ferramentas de Engenharia", text: "Autoriza produzir um material Preparado por turno, pela regra de produção." });
add("bsb", "equip", 1, {
  id: "docaurora", name: "Documentos da AuroraEnergia", tags: ["invest"],
  text: "Ao equipar, observe os três primeiros materiais do baralho e reorganize-os. Investigação.",
  onEquip: (g, e) => g.matArrange(e.owner, 3),
});
add("bsb", "equip", 1, { id: "colete", name: "Colete Balístico", text: "Reduza em 1 o dano de ataques ao equipado (mínimo 1)." });

add("bsb", "interv", 1, { id: "elanaopode", name: "Ela Não Pode Saber", ap: 2, text: "O adversário embaralha sua mão no baralho principal e compra quatro cartas.", run: (g, pid) => g.shuffleHandDraw(g.opp(pid), 4), ai: (g, pid) => (g.P(g.opp(pid)).hand.length >= 5 ? 14 : 2) });
add("bsb", "interv", 1, {
  id: "essafoi", name: "Essa Foi a Última", ap: 1, text: "Descarte duas outras cartas da mão para comprar três.",
  can: (g, pid, self) => g.P(pid).hand.filter((c) => c !== self).length >= 2,
  run: async (g, pid) => {
    const cs = await g.askCards(pid, g.P(pid).hand, { title: "Descarte duas cartas", purpose: "discardLow", min: 2, max: 2 });
    for (const c of cs) g.discardFromHand(pid, c);
    await g.draw(pid, 3);
  },
  ai: (g, pid) => (g.P(pid).hand.length >= 4 ? 9 : 0),
});
add("bsb", "interv", 1, { id: "verdadeirmao", name: "A Verdade Sobre Meu Irmão", ap: 1, text: "Busque Alexandre ou Documentos da AuroraEnergia.", run: (g, pid) => g.search(pid, (c) => ["alexandre", "docaurora"].includes(c.id), { title: "Busque Alexandre ou Documentos" }), ai: () => 6 });
add("bsb", "interv", 1, { id: "contencao", name: "Operação de Contenção", ap: 1, text: "Atrase um ritual adversário.", can: (g, pid) => g.P(g.opp(pid)).rituals.some((r) => !r.delayed), run: (g, pid) => interfereOpp(g, { pid }, ["delay"]), ai: (g, pid) => g.aiDelayValue(pid) });
add("bsb", "interv", 1, { id: "naovoltaram", name: "Os Que Não Voltaram", ap: 1, text: "Recupere até dois equipamentos do descarte para a mão.", can: (g, pid) => g.P(pid).discard.some((c) => g.def(c).type === "equip"), run: (g, pid) => g.recoverToHand(pid, (c) => g.def(c).type === "equip", { max: 2, title: "Recupere até dois equipamentos" }), ai: () => 7 });
add("bsb", "interv", 1, { id: "arqconfid", name: "Arquivos Confidenciais", ap: 1, text: "Observe as cinco primeiras cartas do baralho principal, coloque uma na mão e reorganize as demais no topo.", run: (g, pid) => g.topArrange(pid, pid, 5, "oneToHandReorderRest"), ai: () => 8 });
add("bsb", "interv", 1, { id: "arqconsp", name: "Arquivos da Conspiração", ap: 1, text: "Busque um ritual de Caos.", run: (g, pid) => g.search(pid, (c) => c.type === "ritual" && c.aff.includes("C"), { title: "Busque um ritual de Caos" }), ai: (g, pid) => g.aiRitualNeed(pid) });
add("bsb", "interv", 1, {
  id: "reconstrucao", name: "Reconstrução dos Registros", ap: 1, text: "Devolva até dois materiais e/ou rituais não concluídos do descarte aos baralhos, embaralhe e compre uma carta principal.",
  run: async (g, pid) => {
    await g.returnFromDiscard(pid, (c) => c.type === "mat" || (c.type === "ritual" && !g.isConcluded(pid, c.name)), 2, "Devolva até dois materiais ou rituais");
    await g.draw(pid, 1);
  },
  ai: () => 5,
});

add("bsb", "mat", 2, { id: "vela_planalto", name: "Vela do Planalto", vr: 1, tags: ["prep"], text: "Preparado." });
add("bsb", "mat", 2, { id: "papel", name: "Papel Fragmentado", vr: 1, text: "" });
add("bsb", "mat", 2, { id: "frag_metalico", name: "Fragmento Metálico", vr: 2, text: "" });
add("bsb", "mat", 2, { id: "vestigios", name: "Vestígios de Sangue", vr: 2, text: "" });
add("bsb", "mat", 2, { id: "cinzas", name: "Cinzas do Arquivo", vr: 3, text: "" });
add("bsb", "mat", 2, { id: "doc_impregnado", name: "Documento Impregnado", vr: 3, tags: ["prep"], text: "Preparado; em Esquecimento, compre uma carta.", inRitual: async (g, ctx) => { if (ctx.def.id === "esquecimento") await g.draw(ctx.pid, 1); } });
add("bsb", "mat", 2, { id: "frag_planalto", name: "Fragmento do Planalto", vr: 4, text: "Em ritual de Caos, reduza Desgaste em 1.", wear: (ctx) => (ctx.def.aff.includes("C") ? -1 : 0) });
add("bsb", "mat", 2, { id: "componente", name: "Componente da AuroraEnergia", vr: 4, text: "Em Abertura do Limiar, carregue um material.", inRitual: async (g, ctx) => { if (ctx.def.id === "abertura") await g.loadMat(ctx.pid, 1); } });

add("bsb", "cen", 1, { id: "palacio", name: "Palácio do Planalto", principal: true, text: "Uma vez por turno, o jogador ativo pode descartar uma carta da mão para comprar outra. A primeira Sabotagem de Caos do turno custa 0 AP. Ao concluir intensidade III, Condutores vinculados a outros rituais sofrem 1 de dano." });
add("bsb", "cen", 1, { id: "instalacoes", name: "Instalações da AuroraEnergia", text: "A primeira Reorganização de cada jogador em seu turno custa 0 AP. Ao executar, pode consumir um material adicional de nome distinto para Atrasar um ritual adversário." });
add("bsb", "cen", 1, { id: "intervencao", name: "Brasília sob Intervenção", text: "Neutros recebem +1 IMP. Uma vez por jogador durante esta permanência, um ataque contra Condutor vinculado também o Suprime." });

add("bsb", "grand", 1, {
  id: "colapso_limiar", name: "O Colapso do Limiar", aff: ["C"], mandatory: ["esquecimento", "desestabilizacao", "abertura"],
  text: "Dois Condutores de Caos em campo.",
  check: (g, pid) => g.P(pid).field.filter((e) => g.affOf(e).includes("C")).length >= 2,
});

// ================================================================ ILHA DUCIE (Carne)
add("ilha", "cond", 2, {
  id: "assassino", name: "Assassino da Ilha", aff: ["K", "C"], mob: 1, imp: 2, int: 7, rr: 1,
  text: "Uma morte por dia: na primeira derrota da rodada, Acelere um ritual aliado ou recupere um material de até 2 VR.",
});
add("ilha", "cond", 1, { id: "jc_sobrev", name: "João Carlos", sub: "Sobrevivente", uniq: "jc", aff: ["K"], mob: 1, imp: 2, int: 7, rr: 0, text: "Algo está mudando: +1 IMP se possuir 3 ou mais de dano." });
add("ilha", "cond", 1, { id: "jc_bestial", name: "João Carlos", sub: "Transformação Bestial", uniq: "jc", aff: ["K"], mob: "esp", imp: 3, int: 8, rr: 1, tags: ["manif"], text: "Manifestação. Perda de controle: +1 IMP por cada 3 de dano acumulado; após atacar, sofra 1 de dano. Entra por Transformação Bestial." });
add("ilha", "cond", 1, {
  id: "roberta", name: "Roberta", sub: "A Herbologista", aff: ["K"], mob: 1, imp: 1, int: 6, rr: 1,
  text: "Herbologia: ativa; observe quatro materiais do topo, coloque um Vegetal no campo e embaralhe os demais de volta.",
  active: { can: (g, e) => g.P(e.owner).matDeck.length > 0 && g.P(e.owner).mats.length < 5, run: (g, e) => g.herbology(e.owner) },
});
add("ilha", "cond", 1, { id: "alexandra", name: "Alexandra", sub: "A Gestante", aff: ["K", "D"], mob: 1, imp: 0, int: 6, rr: 0, text: "Gestação impossível: ao fim de cada turno próprio, ganhe 1 marcador de Gestação (máximo 3)." });
add("ilha", "cond", 1, { id: "reik", name: "Reik", sub: "O Pianista Cego", uniq: "reik", aff: ["N"], mob: 1, imp: 1, int: 5, rr: 0, text: "Outros sentidos: ao mobilizar, observe dois materiais do topo e reorganize-os.", onMobilize: (g, e) => g.matArrange(e.owner, 2) });
add("ilha", "cond", 1, {
  id: "reik_olhos", name: "Reik", sub: "De Olhos Abertos", uniq: "reik", aff: ["C"], mob: "esp", imp: 1, int: 5, rr: 1,
  text: "Eu consigo ver: ativa; observe as três primeiras cartas de cada baralho principal e reorganize-as. Entra por Restituição dos Sentidos.",
  active: { run: async (g, e) => { await g.topArrange(e.owner, e.owner, 3, "reorder"); await g.topArrange(e.owner, g.opp(e.owner), 3, "reorder"); } },
});
add("ilha", "cond", 1, { id: "dilma", name: "Dona Dilma", aff: ["N"], mob: 1, imp: 1, int: 4, rr: 0, text: "Vínculos familiares: ao ser derrotada, busque Roberta, Astro ou Yunu no baralho principal." });
add("ilha", "cond", 1, { id: "homem_mala", name: "O Homem da Mala", aff: ["N"], mob: 1, imp: 0, int: 4, rr: 0, text: "Informações fragmentadas: na primeira cura após sofrer dano nesta permanência, busque um ritual." });
add("ilha", "cond", 2, { id: "passageiro", name: "Passageiro Sobrevivente", aff: ["N"], mob: 1, imp: 1, int: 3, rr: 0, tags: ["mob"], text: "Os pertences dos mortos: ao ser derrotado, recupere um equipamento para a mão. Mob." });

add("ilha", "ritual", 2, {
  id: "oferenda", name: "Oferenda de Sangue", aff: ["K"], pr: 0, costs: [2, 4, 6],
  texts: ["Recupere um material de até 2 VR.", "Recupere até dois de até 2 VR cada.", "Recupere até dois de qualquer VR."],
  fx: [(g, c) => recoverMats(g, c, 1, 2), (g, c) => recoverMats(g, c, 2, 2), (g, c) => recoverMats(g, c, 2, null)],
});
const sacrificeBase = async (g, c) => {
  const [e] = await g.chooseEntries(c.pid, "ally", { title: "Derrote outro aliado", purpose: "sacrifice", filter: (x) => x !== c.executor });
  if (e) await g.defeat(e, "sacrifício");
  await g.loadMat(c.pid, 2);
};
add("ilha", "ritual", 2, {
  id: "sacrificio", name: "Sacrifício", aff: ["K"], pr: 0, costs: [2, 4, 6],
  texts: ["Derrote outro aliado; carregue dois materiais.", "Faça o mesmo e compre duas cartas.", "Faça o efeito I e cause 3 de dano a um adversário."],
  fx: [sacrificeBase, async (g, c) => { await sacrificeBase(g, c); await g.draw(c.pid, 2); }, async (g, c) => { await sacrificeBase(g, c); await dmgOpp(g, c, 3, 1); }],
});
add("ilha", "ritual", 2, {
  id: "conexao", name: "Conexão Espiritual", aff: ["K", "D"], pr: 2, costs: [2, 4, 6],
  texts: ["Recupere um Condutor para a mão.", "Recupere um Condutor e um material.", "Recupere até dois Condutores e um material."],
  fx: [
    (g, c) => g.recoverToHand(c.pid, (x) => g.def(x).type === "cond", { max: 1, title: "Recupere um Condutor" }),
    async (g, c) => { await g.recoverToHand(c.pid, (x) => g.def(x).type === "cond", { max: 1, title: "Recupere um Condutor" }); await recoverMats(g, c, 1, null); },
    async (g, c) => { await g.recoverToHand(c.pid, (x) => g.def(x).type === "cond", { max: 2, title: "Recupere até dois Condutores" }); await recoverMats(g, c, 1, null); },
  ],
});
add("ilha", "ritual", 2, {
  id: "cura", name: "Cura", aff: ["K"], pr: 0, costs: [2, 4, 6],
  texts: ["Cure 2 de dano de um aliado.", "Cure 4 de um aliado.", "Distribua 6 de cura entre aliados."],
  fx: [(g, c) => healAlly(g, c, 2), (g, c) => healAlly(g, c, 4), (g, c) => g.distributeHeal(c.pid, 6)],
});
add("ilha", "ritual", 2, {
  id: "transf_bestial", name: "Transformação Bestial", aff: ["K"], pr: 1, costs: [2, 4, 6],
  texts: ["Aliado recebe +1 IMP permanente.", "Transforme João Carlos ou aliado recebe +2 IMP.", "Transforme João Carlos e cure 2 de dano dele, ou aliado ganha +2 IMP e +2 INT máxima."],
  fx: [
    (g, c) => g.beastBonus(c.pid, 1, 0),
    async (g, c) => { if (!(await g.tryTransform(c.pid, "jc_sobrev", "jc_bestial"))) await g.beastBonus(c.pid, 2, 0); },
    async (g, c) => {
      const e = await g.tryTransform(c.pid, "jc_sobrev", "jc_bestial");
      if (e) g.heal(e, 2); else await g.beastBonus(c.pid, 2, 2);
    },
  ],
});
add("ilha", "ritual", 1, {
  id: "rajada", name: "Rajada", aff: ["C"], pr: 0, costs: [2, 4, 6],
  texts: ["2 de dano a um adversário.", "4 de dano a um adversário.", "6 de dano a um adversário."],
  fx: [(g, c) => dmgOpp(g, c, 2, 1), (g, c) => dmgOpp(g, c, 4, 1), (g, c) => dmgOpp(g, c, 6, 1)],
});
add("ilha", "ritual", 1, {
  id: "restituicao", name: "Restituição dos Sentidos", aff: ["K", "C"], pr: 1, costs: [2, 4, 6],
  texts: ["Remova Supressão de um aliado.", "Transforme Reik ou cure 3 de um aliado.", "Transforme Reik e revele a mão adversária, ou cure 4 e remova Supressão de um aliado."],
  fx: [
    async (g, c) => { const [e] = await g.chooseEntries(c.pid, "ally", { title: "Remova a Supressão de um aliado", purpose: "unsuppress", filter: (x) => g.isSuppressed(x) }); if (e) g.unsuppress(e); },
    async (g, c) => { if (!(await g.tryTransform(c.pid, "reik", "reik_olhos"))) await healAlly(g, c, 3); },
    async (g, c) => {
      if (await g.tryTransform(c.pid, "reik", "reik_olhos")) await g.showCards(c.pid, g.P(g.opp(c.pid)).hand, "Mão adversária revelada");
      else {
        const [e] = await g.chooseEntries(c.pid, "ally", { title: "Cure 4 e remova a Supressão de um aliado", purpose: "heal", amount: 4 });
        if (e) { g.heal(e, 4); g.unsuppress(e); }
      }
    },
  ],
});
add("ilha", "ritual", 1, {
  id: "barreira", name: "A Barreira de Espinhos", aff: ["K"], pr: 1, costs: [2, 4, 6],
  texts: ["Proteja outro ritual aliado.", "Proteja outro ritual; na próxima Sabotagem contra ele, cause 2 de dano ao sabotador.", "Faça o efeito II em até dois outros rituais."],
  fx: [
    (g, c) => protectAlly(g, c, 1),
    async (g, c) => { for (const r of await protectAlly(g, c, 1)) r.thorns = true; },
    async (g, c) => { for (const r of await protectAlly(g, c, 2)) r.thorns = true; },
  ],
});
add("ilha", "ritual", 1, {
  id: "chamado_mens", name: "O Chamado do Mensageiro", aff: ["C"], pr: 0, costs: [2, 4, 6],
  texts: ["Observe três cartas do topo próprio e reorganize.", "Coloque uma delas na mão e reorganize as demais.", "Coloque até duas na mão e envie o restante ao fundo."],
  fx: [
    (g, c) => g.topArrange(c.pid, c.pid, 3, "reorder"),
    (g, c) => g.topArrange(c.pid, c.pid, 3, "oneToHandReorderRest"),
    (g, c) => g.topArrange(c.pid, c.pid, 3, "twoToHandRestBottom"),
  ],
});

add("ilha", "equip", 1, { id: "mala", name: "A Mala", text: "Ao equipar, oculte a carta do topo sob a Mala. Antes de cada compra natural, escolha comprar o topo ou a carta oculta, colocando o topo em seu lugar.", onEquip: (g, e) => g.malaHide(e) });
add("ilha", "equip", 1, {
  id: "caderno", name: "Caderno de Rituais", text: "Uma vez por turno, 1 AP e descarte uma carta da mão para buscar um ritual de Carne ou Caos ou recuperar um ritual não concluído dessas afinidades.",
  active: {
    once: true, ap: 1,
    can: (g, e) => g.P(e.owner).hand.length > 0,
    run: async (g, e) => {
      const pid = e.owner;
      const [c] = await g.askCards(pid, g.P(pid).hand, { title: "Descarte uma carta da mão", purpose: "discardLow" });
      if (!c) return;
      g.discardFromHand(pid, c);
      const f = (x) => g.def(x).type === "ritual" && g.def(x).aff.some((a) => a === "K" || a === "C") && !g.isConcluded(pid, g.def(x).name);
      await g.search(pid, (d, inst) => f(inst), { title: "Busque ou recupere um ritual de Carne ou Caos", from: ["deck", "discard"] });
    },
  },
});
add("ilha", "equip", 1, { id: "caixa_preta", name: "Caixa-Preta", tags: ["invest"], text: "Ao equipar, observe quatro cartas do topo principal, coloque uma na mão e as demais no fundo. Investigação.", onEquip: (g, e) => g.topArrange(e.owner, e.owner, 4, "oneToHandRestBottom") });
add("ilha", "equip", 1, {
  id: "radio", name: "Rádio de Emergência", tags: ["sobrev"], text: "1 AP e descarte o equipamento para buscar um humano de MOB 1. Sobrevivência.",
  active: { ap: 1, discard: true, run: (g, e) => g.search(e.owner, (d) => d.type === "cond" && d.mob === 1 && !(d.tags || []).includes("manif"), { title: "Busque um humano de MOB 1" }) },
});
add("ilha", "equip", 1, {
  id: "kit", name: "Kit de Primeiros Socorros", tags: ["sobrev"], text: "1 AP e descarte o equipamento: cure 3 de dano de um aliado. Sobrevivência.",
  active: { ap: 1, discard: true, can: (g, e) => g.P(e.owner).field.some((x) => x.dmg > 0), run: (g, e) => healAlly(g, { pid: e.owner }, 3) },
});
add("ilha", "equip", 1, { id: "faca", name: "Faca de Sobrevivência", imp: 1, tags: ["sobrev"], text: "+1 IMP. Sobrevivência." });

const roberta = (g, pid) => g.P(pid).field.find((e) => g.def(e.inst).id === "roberta");
add("ilha", "interv", 1, { id: "astro", name: "Astro", ap: 1, text: "Se Roberta estiver em campo, cure 2 de dano dela e compre uma carta.", can: (g, pid) => !!roberta(g, pid), run: async (g, pid) => { g.heal(roberta(g, pid), 2); await g.draw(pid, 1); }, ai: () => 9 });
add("ilha", "interv", 1, { id: "yunu", name: "Yunu", ap: 1, text: "Se Roberta estiver em campo, busque Dona Dilma, Astro ou um equipamento de Sobrevivência.", can: (g, pid) => !!roberta(g, pid), run: (g, pid) => g.search(pid, (d) => d.id === "dilma" || d.id === "astro" || (d.type === "equip" && (d.tags || []).includes("sobrev")), { title: "Busque Dona Dilma, Astro ou Sobrevivência" }), ai: () => 6 });
add("ilha", "interv", 1, { id: "sete_dias", name: "Sete Dias", ap: 1, text: "Embaralhe sua mão no baralho principal e compre cinco cartas.", run: (g, pid) => g.shuffleHandDraw(pid, 5), ai: (g, pid) => (g.P(pid).hand.length <= 3 ? 10 : 0) });
add("ilha", "interv", 1, { id: "penelope", name: "Por Penélope", ap: 1, text: "Busque Assassino da Ilha ou Conexão Espiritual.", run: (g, pid) => g.search(pid, (d) => d.id === "assassino" || d.id === "conexao", { title: "Busque Assassino ou Conexão" }), ai: () => 7 });
add("ilha", "interv", 1, { id: "anuncio", name: "O Anúncio do Mensageiro", ap: 2, text: "Revele três cartas do topo de cada baralho principal. Escolha uma de cada para ir ao fundo; as demais voltam ao topo na ordem original.", run: (g, pid) => g.announce(pid), ai: () => 3 });
add("ilha", "interv", 1, {
  id: "petra", name: "Petra", sub: "Uma Nova Vida", ap: 1, text: "Remova três marcadores de Gestação de Alexandra; cure 2 de dano dela e compre três cartas.",
  can: (g, pid) => g.P(pid).field.some((e) => g.def(e.inst).id === "alexandra" && e.gest >= 3),
  run: async (g, pid) => { const e = g.P(pid).field.find((x) => g.def(x.inst).id === "alexandra" && x.gest >= 3); e.gest -= 3; g.heal(e, 2); await g.draw(pid, 3); },
  ai: () => 16,
});
add("ilha", "interv", 1, {
  id: "preco", name: "O Preço da Sobrevivência", ap: 1, text: "Derrote um Condutor aliado para comprar três cartas.",
  can: (g, pid) => g.P(pid).field.length > 0,
  run: async (g, pid) => { const [e] = await g.chooseEntries(pid, "ally", { title: "Derrote um Condutor aliado", purpose: "sacrifice" }); if (e) { await g.defeat(e, "sacrifício"); await g.draw(pid, 3); } },
  ai: (g, pid) => (g.P(pid).field.length >= 3 && g.def(g.P(pid).grand).id === "sete_mortes" ? 10 : 0),
});
add("ilha", "interv", 1, { id: "ficaram", name: "Os Que Ficaram para Trás", ap: 2, text: "Devolva até três Condutores e/ou materiais do descarte aos respectivos baralhos; embaralhe os afetados.", can: (g, pid) => g.P(pid).discard.some((c) => ["cond", "mat"].includes(g.def(c).type)), run: (g, pid) => g.returnFromDiscard(pid, (d) => d.type === "cond" || d.type === "mat", 3, "Devolva até três Condutores ou materiais"), ai: (g, pid) => (g.P(pid).matDeck.length < 3 ? 6 : 0) });

add("ilha", "mat", 2, { id: "acerolas", name: "Acerolas da Ilha", vr: 1, tags: ["veg"], text: "Vegetal. Com Roberta em campo, 1 AP e consuma para curar 1 de um aliado." });
add("ilha", "mat", 2, { id: "ervas", name: "Ervas Encontradas", vr: 1, tags: ["veg"], text: "Vegetal." });
add("ilha", "mat", 2, { id: "agua", name: "Água Recolhida", vr: 2, text: "" });
add("ilha", "mat", 2, { id: "osseo", name: "Fragmento Ósseo", vr: 2, text: "" });
add("ilha", "mat", 2, { id: "ervas_prep", name: "Ervas Preparadas por Roberta", vr: 3, tags: ["veg", "prep"], text: "Vegetal; Preparado." });
add("ilha", "mat", 2, { id: "sangue_vitima", name: "Sangue de uma Vítima", vr: 3, text: "Em Sacrifício, cure 1 do executor antes do Desgaste.", inRitual: (g, ctx) => { if (ctx.def.id === "sacrificio" && ctx.executor) g.heal(ctx.executor, 1); } });
add("ilha", "mat", 2, { id: "espinho", name: "Espinho da Barreira", vr: 4, text: "Em ritual de Carne, cause 1 de dano a um adversário.", inRitual: async (g, ctx) => { if (ctx.def.aff.includes("K")) await dmgOpp(g, ctx, 1, 1); } });
add("ilha", "mat", 2, { id: "agua_lago", name: "Água do Lago Central", vr: 4, text: "Em Conexão Espiritual, cure 2 do executor antes do Desgaste.", inRitual: (g, ctx) => { if (ctx.def.id === "conexao" && ctx.executor) g.heal(ctx.executor, 2); } });

add("ilha", "cen", 1, { id: "ilha_ducie", name: "Ilha Ducie", principal: true, text: "Na primeira derrota de cada turno, o controlador do derrotado compra uma carta. Carne com 3 ou mais de dano recebe +1 IMP. Ao fim de uma rodada inteira sem derrotas, cada jogador escolhe um Condutor próprio para sofrer 1 de dano." });
add("ilha", "cen", 1, { id: "acampamento", name: "Acampamento dos Sobreviventes", text: "No início do turno, cure 1 de cada Condutor do jogador ativo. Condutores com exatamente 1 INT restante ganham +1 IMP." });
add("ilha", "cen", 1, { id: "lago", name: "Lago Central", text: "Intensidade II e III custam −1 VR. Antes de executar, o Condutor pode sofrer 2 de dano para reduzir o custo em mais 1 VR, se sobreviver." });

add("ilha", "grand", 1, {
  id: "sete_mortes", name: "As Sete Mortes", aff: ["K"], mandatory: ["oferenda", "sacrificio", "conexao"],
  text: "Sete derrotas registradas, somando os dois jogadores.",
  check: (g) => g.totalDefeats >= 7,
});

// ================================================================ SÃO ROMÃO (Devoção)
add("sr", "cond", 1, {
  id: "fernando", name: "Fernando Fernandes", sub: "Mago dos Mistérios", uniq: "fernando", aff: ["D"], mob: 1, imp: 1, int: 6, rr: 0, tags: ["birutuber"],
  text: "Birutuber. Carisma: ao mobilizar, compre uma carta ou busque Lorde. Controle: ativa; Suprima uma Manifestação adversária. Alternância.",
  onMobilize: async (g, e) => {
    const hasLorde = g.P(e.owner).deck.some((c) => g.def(c).id === "lorde");
    const opts = [{ id: "draw", label: "Comprar uma carta" }];
    if (hasLorde) opts.push({ id: "lorde", label: "Buscar Lorde dos Mistérios" });
    const [o] = await g.askOptions(e.owner, opts, { title: "Carisma", purpose: "carisma" });
    if (o?.id === "lorde") await g.search(e.owner, (d) => d.id === "lorde", { title: "Busque Lorde" });
    else await g.draw(e.owner, 1);
  },
  active: {
    can: (g, e) => g.P(g.opp(e.owner)).field.some((x) => g.isManif(x)),
    run: async (g, e) => { const [x] = await g.chooseEntries(e.owner, "opp", { title: "Suprima uma Manifestação", purpose: "suppress", filter: (y) => g.isManif(y) }); if (x) g.suppress(x); },
  },
});
add("sr", "cond", 1, { id: "lorde", name: "Lorde dos Mistérios", uniq: "fernando", aff: ["C", "D"], mob: "esp", imp: 2, int: 6, rr: 2, tags: ["birutuber"], text: "Birutuber. Domínio do oculto: ao executar, pode descartar uma carta para reduzir o custo em 1 VR. Só entra por Alternância." });
add("sr", "cond", 1, {
  id: "reverendo", name: "Reverendo Paulo Paulino", aff: ["D"], mob: 1, imp: 1, int: 7, rr: 1, tags: ["ocultista"],
  text: "Ocultista. Pregação: ativa; sofra 1 de dano para Acelerar um ritual aliado. Com dois outros aliados de Devoção, anule a primeira tentativa de Atraso adversária em cada turno.",
  active: {
    can: (g, e) => g.P(e.owner).rituals.some((r) => r.pr > 0),
    run: async (g, e) => {
      await g.damage(e, 1, { pid: e.owner });
      const [r] = await g.chooseRits(e.owner, "ally", { title: "Acelere um ritual aliado", purpose: "accel", filter: (x) => x.pr > 0 });
      if (r) g.accel(r, 1);
    },
  },
});
add("sr", "cond", 1, { id: "jackson", name: "Jackson Jurandir Júnior", aff: ["D"], mob: 1, imp: 1, int: 6, rr: 1, tags: ["ocultista"], text: "Ocultista. O poder da palavra: quando concluir um ritual, pode Corromper um ritual adversário." });
add("sr", "cond", 1, { id: "rodrigo", name: "Rodrigo Sakamoto", sub: "Cinegrafista", aff: ["D"], mob: 1, imp: 1, int: 5, rr: 1, tags: ["birutuber"], text: "Birutuber. Revisão das gravações: quando o adversário concluir ritual, observe três cartas do próprio topo; coloque uma no topo, as demais no fundo. Com Câmera, observe cinco." });
add("sr", "cond", 1, {
  id: "douglas", name: "Douglas das Fontes", sub: "O Religioso", aff: ["D"], mob: 1, imp: 2, int: 6, rr: 1,
  text: "Conhecimento proibido: ativa; revele quatro cartas do topo principal, coloque um ritual revelado na mão, demais no fundo.",
  active: { can: (g, e) => g.P(e.owner).deck.length > 0, run: (g, e) => g.revealTake(e.owner, 4, (d) => d.type === "ritual", "bottom", "Coloque um ritual na mão") },
});
add("sr", "cond", 1, { id: "daniel", name: "Daniel Donizete", sub: "O Tenente", aff: ["N"], mob: 1, imp: 3, int: 7, rr: 0, text: "Intervenção policial: +2 de dano em ataques contra Manifestações." });
add("sr", "cond", 1, { id: "arlindo", name: "Arlindo Orlando", sub: "O Rastreador", aff: ["N"], mob: 1, imp: 2, int: 6, rr: 0, text: "Vestígios da criatura: ao mobilizar, revele cinco cartas do topo; coloque uma Manifestação na mão e embaralhe o restante de volta.", onMobilize: (g, e) => g.revealTake(e.owner, 5, (d) => (d.tags || []).includes("manif"), "shuffle", "Coloque uma Manifestação na mão") });
add("sr", "cond", 1, { id: "jose_roberto", name: "José Roberto", sub: "Fazenda Boa Vista", aff: ["N"], mob: 1, imp: 1, int: 5, rr: 0, text: "Relatos da fazenda: ao mobilizar, revele quatro cartas do topo; coloque um equipamento de Investigação ou ritual de Carne na mão e embaralhe o restante.", onMobilize: (g, e) => g.revealTake(e.owner, 4, (d) => (d.type === "equip" && (d.tags || []).includes("invest")) || (d.type === "ritual" && d.aff.includes("K")), "shuffle", "Investigação ou ritual de Carne para a mão") });
add("sr", "cond", 1, { id: "coruja", name: "Coruja da Vigília", aff: ["D"], mob: 1, imp: 1, int: 3, rr: 0, tags: ["manif", "coruja", "mob"], text: "Manifestação, Coruja, mob. Olhos em toda parte: 1 AP e descarte da mão para observar a mão adversária, em vez de mobilizar." });
add("sr", "cond", 1, { id: "jc_mendigo", name: "João Carlos", sub: "O Mendigo", uniq: "jc", aff: ["K"], mob: 1, imp: 1, int: 5, rr: 0, text: "Em busca de uma cura: ao mobilizar, busque Rito de Transformação.", onMobilize: (g, e) => g.search(e.owner, (d) => d.id === "rito_transf", { title: "Busque Rito de Transformação" }) });
add("sr", "cond", 1, { id: "jc_besta", name: "João Carlos", sub: "A Besta", uniq: "jc", aff: ["K"], mob: "esp", imp: 4, int: 9, rr: 1, tags: ["manif"], text: "Manifestação, Marcado. Instinto bestial: +1 IMP por cada 3 de dano. Fome: cure 2 ao derrotar por ataque. Entra por Rito de Transformação." });

add("sr", "ritual", 2, {
  id: "palavra", name: "Palavra de Vigília", aff: ["D"], pr: 1, costs: [2, 4, 6],
  texts: ["Suprima um adversário.", "Suprima até dois.", "Suprima até dois e Atrase um ritual adversário."],
  fx: [(g, c) => suppressOpp(g, c, 1), (g, c) => suppressOpp(g, c, 2), async (g, c) => { await suppressOpp(g, c, 2); await interfereOpp(g, c, ["delay"]); }],
});
add("sr", "ritual", 2, {
  id: "olhos", name: "Olhos da Vigília", aff: ["D"], pr: 1, costs: [2, 4, 6],
  texts: ["Revele a mão adversária e compre uma carta.", "Revele a mão e compre duas.", "Faça o efeito II e escolha uma carta adversária para descarte."],
  fx: [
    async (g, c) => { await g.showCards(c.pid, g.P(g.opp(c.pid)).hand, "Mão adversária revelada"); await g.draw(c.pid, 1); },
    async (g, c) => { await g.showCards(c.pid, g.P(g.opp(c.pid)).hand, "Mão adversária revelada"); await g.draw(c.pid, 2); },
    async (g, c) => {
      const o = g.opp(c.pid);
      const [x] = await g.askCards(c.pid, g.P(o).hand, { title: "Mão adversária: escolha uma carta para descarte", purpose: "oppHandBest" });
      if (x) g.discardFromHand(o, x);
      await g.draw(c.pid, 2);
    },
  ],
});
add("sr", "ritual", 2, {
  id: "laco", name: "Laço Ritual", aff: ["D"], pr: 2, costs: [2, 4, 6],
  texts: ["Proteja outro ritual aliado.", "Proteja até dois outros.", "Proteja todos os outros rituais aliados e Acelere um deles."],
  fx: [
    (g, c) => protectAlly(g, c, 1),
    (g, c) => protectAlly(g, c, 2),
    async (g, c) => { for (const r of g.P(c.pid).rituals) if (r !== c.ritual) g.protect(r); await accelAlly(g, c, 1); },
  ],
});
add("sr", "ritual", 2, {
  id: "comunhao", name: "Comunhão", aff: ["D"], pr: 1, costs: [2, 4, 6],
  texts: ["Distribua 2 de cura entre aliados.", "Distribua 4 de cura.", "Distribua 6 de cura e remova uma Supressão."],
  fx: [
    (g, c) => g.distributeHeal(c.pid, 2),
    (g, c) => g.distributeHeal(c.pid, 4),
    async (g, c) => {
      await g.distributeHeal(c.pid, 6);
      const [e] = await g.chooseEntries(c.pid, "ally", { title: "Remova uma Supressão", purpose: "unsuppress", filter: (x) => g.isSuppressed(x) });
      if (e) g.unsuppress(e);
    },
  ],
});
add("sr", "ritual", 2, {
  id: "palavras_circ", name: "Palavras em Circulação", aff: ["D"], pr: 0, costs: [2, 4, 6],
  texts: ["Acelere outro ritual aliado.", "Remova até dois PR de outros rituais aliados.", "Remova até três PR de outros rituais aliados."],
  fx: [(g, c) => accelAlly(g, c, 1), (g, c) => accelAlly(g, c, 2), (g, c) => accelAlly(g, c, 3)],
});
add("sr", "ritual", 1, {
  id: "selo", name: "Selo de Quietude", aff: ["D"], pr: 0, costs: [2, 4, 6],
  texts: ["Proteja outro ritual aliado.", "Proteja outro aliado e Contamine um ritual adversário.", "Proteja até dois outros e Contamine até dois adversários."],
  fx: [
    (g, c) => protectAlly(g, c, 1),
    async (g, c) => { await protectAlly(g, c, 1); await interfereOpp(g, c, ["contam"]); },
    async (g, c) => { await protectAlly(g, c, 2); await interfereOpp(g, c, ["contam"], 2, "Contamine até dois rituais adversários"); },
  ],
});
add("sr", "ritual", 1, {
  id: "rito_transf", name: "Rito de Transformação", aff: ["K"], pr: 2, costs: [2, 4, 6],
  texts: ["Busque A Besta no baralho ou descarte.", "Transforme João Carlos, O Mendigo, em A Besta.", "Transforme João Carlos e cure 3 de dano dele."],
  fx: [
    (g, c) => g.search(c.pid, (d) => d.id === "jc_besta", { title: "Busque A Besta", from: ["deck", "discard"] }),
    (g, c) => g.tryTransform(c.pid, "jc_mendigo", "jc_besta"),
    async (g, c) => { const e = await g.tryTransform(c.pid, "jc_mendigo", "jc_besta"); if (e) g.heal(e, 3); },
  ],
});
add("sr", "ritual", 1, {
  id: "chamado_corujas", name: "Chamado das Corujas", aff: ["D"], pr: 1, costs: [2, 4, 6],
  texts: ["Busque uma Coruja no baralho ou descarte.", "Mobilize uma Coruja da mão, baralho ou descarte.", "Faça o efeito II e revele a mão adversária."],
  fx: [
    (g, c) => g.search(c.pid, (d) => (d.tags || []).includes("coruja"), { title: "Busque uma Coruja", from: ["deck", "discard"] }),
    (g, c) => g.summonOwl(c.pid),
    async (g, c) => { await g.summonOwl(c.pid); await g.showCards(c.pid, g.P(g.opp(c.pid)).hand, "Mão adversária revelada"); },
  ],
});
add("sr", "ritual", 1, {
  id: "sermao", name: "Sermão da Vigília", aff: ["D"], pr: 1, costs: [2, 4, 6],
  texts: ["Reative um Condutor aliado.", "Reative até dois.", "Reative até três e Proteja outro ritual aliado."],
  fx: [
    (g, c) => g.reactivateAllies(c.pid, 1),
    (g, c) => g.reactivateAllies(c.pid, 2),
    async (g, c) => { await g.reactivateAllies(c.pid, 3); await protectAlly(g, c, 1); },
  ],
});

add("sr", "equip", 1, {
  id: "sino", name: "Sino da Vigília", text: "Uma vez por turno, 1 AP e exaura o equipado. Remova um PR de um ritual aliado e Atrase um ritual adversário elegível. Ambos os alvos precisam estar disponíveis.",
  active: {
    once: true, ap: 1, exhaust: true,
    can: (g, e) => g.P(e.owner).rituals.some((r) => r.pr > 0) && g.P(g.opp(e.owner)).rituals.some((r) => !r.delayed),
    run: async (g, e) => {
      const [r] = await g.chooseRits(e.owner, "ally", { title: "Remova um PR de um ritual aliado", purpose: "accel", filter: (x) => x.pr > 0 });
      if (r) g.accel(r, 1);
      await interfereOpp(g, { pid: e.owner }, ["delay"]);
    },
  },
});
add("sr", "equip", 1, { id: "camera", name: "Câmera de Gravação", tags: ["invest"], text: "Quando o adversário concluir ritual, observe a primeira carta do próprio baralho. Em Rodrigo, amplia a habilidade dele para cinco cartas. Investigação." });
add("sr", "equip", 1, {
  id: "docs_jorn", name: "Documentos do Jornalista", tags: ["invest"], text: "1 AP e descarte este equipamento para buscar ritual de Devoção ou recuperar ritual de Devoção não concluído. Investigação.",
  active: { ap: 1, discard: true, run: (g, e) => g.search(e.owner, (d, inst) => d.type === "ritual" && d.aff.includes("D") && !g.isConcluded(e.owner, d.name), { title: "Busque ou recupere um ritual de Devoção", from: ["deck", "discard"] }) },
});
add("sr", "equip", 1, { id: "escrituras", name: "Escrituras da Vigília", text: "Ao equipar, Proteja um ritual aliado.", onEquip: async (g, e) => { const [r] = await g.chooseRits(e.owner, "ally", { title: "Proteja um ritual aliado", purpose: "protect" }); if (r) g.protect(r); } });
add("sr", "equip", 1, { id: "biblia", name: "Bíblia do Reverendo", text: "Uma vez por turno, ao preparar ritual de Devoção vinculado ao equipado, remova 1 PR." });
add("sr", "equip", 1, { id: "pistola_tenente", name: "Pistola do Tenente", imp: 1, text: "+1 IMP; se equipada em Daniel, +1 de dano adicional contra Manifestações." });

const hasField = (g, pid, ids) => g.P(pid).field.some((e) => ids.includes(g.def(e.inst).id));
add("sr", "interv", 1, { id: "quem_fala", name: "Quem Está Falando?", ap: 1, text: "Busque Fernando ou Lorde no baralho ou descarte.", run: (g, pid) => g.search(pid, (d) => d.id === "fernando" || d.id === "lorde", { title: "Busque Fernando ou Lorde", from: ["deck", "discard"] }), ai: () => 6 });
add("sr", "interv", 1, { id: "legado", name: "O Legado do Jornalista", ap: 1, text: "Se Jackson estiver no descarte, busque até dois rituais de Devoção.", can: (g, pid) => g.P(pid).discard.some((c) => g.def(c).id === "jackson"), run: (g, pid) => g.search(pid, (d) => d.type === "ritual" && d.aff.includes("D"), { title: "Busque até dois rituais de Devoção", max: 2 }), ai: () => 12 });
add("sr", "interv", 1, {
  id: "revolta", name: "Revolta Popular", ap: 2, text: "Cause 3 de dano a adversário vinculado a ritual ou Ocultista; +1 por humano neutro aliado (máximo +2).",
  can: (g, pid) => g.P(g.opp(pid)).field.some((e) => g.isBound(e) || (g.def(e.inst).tags || []).includes("ocultista")),
  run: async (g, pid) => {
    const bonus = Math.min(2, g.P(pid).field.filter((e) => g.affOf(e).includes("N") && !g.isManif(e)).length);
    const n = 3 + bonus;
    const [e] = await g.chooseEntries(pid, "opp", { title: `${n} de dano a um vinculado ou Ocultista`, purpose: "damage", amount: n, filter: (x) => g.isBound(x) || (g.def(x.inst).tags || []).includes("ocultista") });
    if (e) await g.damage(e, n, { pid });
  },
  ai: () => 15,
});
add("sr", "interv", 1, { id: "publicacao", name: "Publicação do Vídeo", ap: 1, text: "Embaralhe sua mão no baralho principal e compre cinco.", run: (g, pid) => g.shuffleHandDraw(pid, 5), ai: (g, pid) => (g.P(pid).hand.length <= 3 ? 10 : 0) });
add("sr", "interv", 1, { id: "palavras_arvores", name: "Palavras nas Árvores", ap: 1, text: "Busque ritual de Devoção.", run: (g, pid) => g.search(pid, (d) => d.type === "ritual" && d.aff.includes("D"), { title: "Busque um ritual de Devoção" }), ai: (g, pid) => g.aiRitualNeed(pid) });
add("sr", "interv", 1, {
  id: "acalmando", name: "Acalmando a Besta", ap: 1, text: "Se Fernando estiver em campo, Suprima Manifestação adversária e cure 1 de dano dela.",
  can: (g, pid) => hasField(g, pid, ["fernando"]) && g.P(g.opp(pid)).field.some((e) => g.isManif(e)),
  run: async (g, pid) => { const [e] = await g.chooseEntries(pid, "opp", { title: "Suprima uma Manifestação", purpose: "suppress", filter: (x) => g.isManif(x) }); if (e) { g.suppress(e); g.heal(e, 1); } },
  ai: () => 10,
});
add("sr", "interv", 1, { id: "jornal", name: "O Jornal Abandonado", ap: 1, text: "Recupere um ritual não concluído para a mão.", can: (g, pid) => g.P(pid).discard.some((c) => g.def(c).type === "ritual" && !g.isConcluded(pid, g.def(c).name)), run: (g, pid) => g.recoverToHand(pid, (c) => g.def(c).type === "ritual" && !g.isConcluded(pid, g.def(c).name), { max: 1, title: "Recupere um ritual" }), ai: (g, pid) => g.aiRitualNeed(pid) });
add("sr", "interv", 1, { id: "revisando", name: "Revisando as Filmagens", ap: 1, text: "Se possuir Birutuber em campo, recupere uma Intervenção do descarte, exceto Revisando as Filmagens.", can: (g, pid) => g.P(pid).field.some((e) => (g.def(e.inst).tags || []).includes("birutuber")) && g.P(pid).discard.some((c) => g.def(c).type === "interv" && g.def(c).id !== "revisando"), run: (g, pid) => g.recoverToHand(pid, (c) => g.def(c).type === "interv" && g.def(c).id !== "revisando", { max: 1, title: "Recupere uma Intervenção" }), ai: () => 6 });

add("sr", "mat", 2, { id: "vela_igreja", name: "Vela da Igreja", vr: 1, tags: ["prep"], text: "Preparado." });
add("sr", "mat", 2, { id: "pena", name: "Pena de Coruja", vr: 1, text: "Em Olhos da Vigília, observe e reorganize duas cartas do topo próprio.", inRitual: async (g, ctx) => { if (ctx.def.id === "olhos") await g.topArrange(ctx.pid, ctx.pid, 2, "reorder"); } });
add("sr", "mat", 2, { id: "cera", name: "Cera Consagrada", vr: 2, text: "" });
add("sr", "mat", 2, { id: "frag_escritura", name: "Fragmento de Escritura", vr: 2, text: "" });
add("sr", "mat", 2, { id: "tinta", name: "Tinta Ritualística", vr: 3, tags: ["prep"], text: "Preparado." });
add("sr", "mat", 2, { id: "casca", name: "Casca de Árvore Inscrita", vr: 3, text: "Em Palavra de Vigília, Acelere outro ritual aliado.", inRitual: async (g, ctx) => { if (ctx.def.id === "palavra") await accelAlly(g, ctx, 1); } });
add("sr", "mat", 2, { id: "pagina", name: "Página Original do Jornalista", vr: 4, text: "Em ritual de Devoção, reduza Desgaste em 1.", wear: (ctx) => (ctx.def.aff.includes("D") ? -1 : 0) });
add("sr", "mat", 2, { id: "marca", name: "Fragmento da Marca Bestial", vr: 4, text: "Em Rito de Transformação, cure 1 de dano de João Carlos.", inRitual: (g, ctx) => { if (ctx.def.id === "rito_transf") { const e = g.P(ctx.pid).field.find((x) => g.def(x.inst).uniq === "jc"); if (e) g.heal(e, 1); } } });

add("sr", "cen", 1, { id: "sao_romao", name: "São Romão da Vigília", principal: true, text: "Antes da compra natural, observe o topo próprio; mantenha ou envie ao fundo. Uma vez por turno, com dois Condutores ativos de Devoção, exaura um para Proteger ritual aliado (0 AP). O primeiro ataque de cada jogador no turno causa −1 de dano." });
add("sr", "cen", 1, { id: "igreja", name: "Igreja da Vigília", text: "Anule a primeira interferência ritualística sofrida por cada jogador nesta permanência. Uma vez por turno, com três Condutores ativos, exaura um para reduzir em 1 VR o próximo ritual do turno." });
add("sr", "cen", 1, { id: "floresta", name: "Floresta das Inscrições", text: "O primeiro ritual preparado de cada jogador no turno recebe −1 PR. Quando um ritual sofrer Atraso, seu Condutor vinculado sofre 1 de dano." });

add("sr", "grand", 1, {
  id: "grande_vigilia", name: "A Grande Vigília", aff: ["D"], mandatory: ["palavra", "olhos", "laco"],
  text: "Quatro Condutores em campo, ao menos dois de Devoção.",
  check: (g, pid) => g.P(pid).field.length >= 4 && g.P(pid).field.filter((e) => g.affOf(e).includes("D")).length >= 2,
});

// ---------------------------------------------------------------- índices
export const DEFS = Object.fromEntries(D.map((d) => [d.id, d]));
for (const d of D) {
  if (d.type === "cond") d.uniq ??= (d.tags || []).includes("mob") ? null : d.id;
}

export const DECKS = {
  bsb: { id: "bsb", name: "Brasília", force: "Caos", entity: "O Mensageiro", aff: "C", grand: "colapso_limiar", principal: "palacio", year: 2018, blurb: "Interferência, informação e desestabilização. Suprima, atrase e corrompa até o Limiar ceder." },
  ilha: { id: "ilha", name: "Ilha Ducie", force: "Carne", entity: "O Algoz", aff: "K", grand: "sete_mortes", principal: "ilha_ducie", year: 2019, blurb: "Sacrifício, sobrevivência e transformação. Cada derrota, sua ou do inimigo, aproxima as Sete Mortes." },
  sr: { id: "sr", name: "São Romão", force: "Devoção", entity: "O Vigia", aff: "D", grand: "grande_vigilia", principal: "sao_romao", year: 2021, blurb: "Observação, vínculos e proteção. Reúna quatro fiéis e mantenha a vigília inviolada." },
};

export function deckList(deckId) {
  return D.filter((d) => d.deck === deckId);
}

// ---------------------------------------------------------------- raridade (pacotes)
// Não existe no livro: vale só para a coleção online. Grandes Rituais não saem em pacotes.
export const RARITY_NAME = { comum: "Comum", incomum: "Incomum", rara: "Rara", lendaria: "Lendária" };
const LEND = ["jc_besta", "jc_bestial", "lorde", "reik_olhos", "vortex", "rajada", "elanaopode", "fernando", "palacio", "ilha_ducie", "sao_romao", "mala", "revolta"];
const RARA = ["cesar", "karina", "assassino", "roberta", "alexandra", "reverendo", "douglas", "daniel", "jackson", "ruido", "supressao", "apagamento", "barreira", "restituicao", "selo", "chamado_corujas", "rito_transf", "chamado_mens", "credencial", "ferramentas", "caderno", "sino", "biblia", "legado", "petra", "anuncio", "sete_dias", "publicacao", "instalacoes", "intervencao", "acampamento", "lago", "igreja", "floresta", "frag_planalto", "componente", "espinho", "agua_lago", "pagina", "marca"];
const COMUM_IDS = ["militar", "operador", "agente", "passageiro", "coruja"];
for (const d of D) {
  if (d.type === "grand") d.rarity = null;
  else if (LEND.includes(d.id)) d.rarity = "lendaria";
  else if (RARA.includes(d.id)) d.rarity = "rara";
  else if (COMUM_IDS.includes(d.id) || (d.type === "mat" && d.vr <= 2)) d.rarity = "comum";
  else d.rarity = "incomum";
}
export const ALL_CARDS = D;
