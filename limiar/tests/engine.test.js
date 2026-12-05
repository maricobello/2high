import { test } from "node:test";
import assert from "node:assert/strict";
import { Game, validateDeck, rng, TURNS } from "../src/engine.js";
import { aiController } from "../src/ai.js";
import { STARTERS, POOL, DEFS, ALTARS, DECK_SIZE } from "../src/cards.js";

const deck = (s) => ({ cards: STARTERS[s].cards });
const fixed = (plans) => ({ plan: async (g, pid) => plans[g.t]?.(g, pid) || [] });

function bare(altars = ["lago", "lago", "lago"]) {
  const g = new Game({ decks: [deck("C"), deck("K")], seed: 3 });
  g.altars = altars.map((id) => ({ id, sides: [[], []] }));
  g.t = 1;
  return g;
}
function put(g, id, a, pid, mod = 0) {
  const u = { uid: ++g.uid, id, owner: pid, mod, t: g.t };
  g.altars[a].sides[pid].push(u);
  return u;
}
function play(g, pid, id, a) {
  const c = { uid: ++g.uid, id };
  g.P(pid).hand.push(c);
  g.P(pid).bonus = 99;
  const plans = [[], []];
  plans[pid] = [{ uid: c.uid, a }];
  return g.resolve(plans);
}

test("baralhos iniciais são válidos", () => {
  for (const s of Object.keys(STARTERS)) assert.deepEqual(validateDeck(deck(s)), [], s);
  assert.equal(DECK_SIZE, 12);
  assert.ok(validateDeck({ cards: STARTERS.C.cards.slice(0, 11) }).length);
  assert.ok(validateDeck({ cards: [...STARTERS.C.cards.slice(0, 11), STARTERS.C.cards[0]] }).length);
});

test("toda carta tem custo, força, texto e habilidade conhecida", () => {
  const known = new Set([undefined, null, "", "draw", "energy", "weakenStrongest", "weakenAll", "halveStrongest", "weakenEverywhere", "pushStrongest", "lonely", "eatWeakest", "spawn", "owl", "hurtAllies", "killWeakest", "devour", "randomKill", "blessWeakest", "blessAll", "crowd", "blessEverywhere", "auraEnemy", "auraAllies", "auraSeita", "bloodPower", "full", "shield"]);
  for (const c of POOL) {
    assert.ok(c.cost >= 1 && c.cost <= 6, c.id);
    assert.ok(c.pow >= 1, c.id);
    assert.ok(known.has(c.k), `${c.id}: ${c.k}`);
    assert.ok(c.text || !c.k, c.id);
  }
  assert.equal(ALTARS.length, 8);
});

test("energia cresce por turno e jogadas caras demais são ignoradas", () => {
  const g = bare();
  const big = { uid: ++g.uid, id: "algoz" };
  const small = { uid: ++g.uid, id: "agente" };
  g.P(0).hand.push(big, small);
  assert.equal(g.energy(0), 1);
  const clean = g.cleanPlan(0, [{ uid: big.uid, a: 0 }, { uid: small.uid, a: 1 }]);
  assert.deepEqual(clean, [{ uid: small.uid, a: 1 }]);
});

test("altar das ruínas aceita só 2 por lado e a torre fecha depois do turno 4", () => {
  const g = bare(["ruinas", "torre", "lago"]);
  put(g, "agente", 0, 0); put(g, "agente", 0, 0);
  assert.equal(g.canPlace(0, 0), false);
  assert.equal(g.canPlace(1, 0), true);
  g.t = 5;
  assert.equal(g.canPlace(1, 0), false);
});

test("bônus de altar: seita, baratas e grandes", () => {
  const g = bare(["planalto", "floresta", "cemiterio"]);
  const a = put(g, "agente", 0, 0); // Caos 2 + 1
  const b = put(g, "fiel", 1, 0); // custo 1: 2 + 1
  const c = put(g, "algoz", 2, 0); // custo 6: 11 + 2
  assert.deepEqual([g.power(a), g.power(b), g.power(c)], [3, 3, 13]);
});

test("Hacker enfraquece o inimigo mais forte; selo protege", () => {
  const g = bare();
  const strong = put(g, "besta", 0, 1);
  put(g, "fiel", 0, 1);
  play(g, 0, "hacker", 0);
  assert.equal(g.power(strong), 5);
  const h = bare();
  const s2 = put(h, "besta", 0, 1);
  put(h, "selo", 0, 1);
  const ev = play(h, 0, "hacker", 0);
  assert.equal(h.power(s2), 7);
  assert.ok(ev.some((e) => e.type === "blocked"));
});

test("Assassino destrói o mais fraco; Ritualista cresce com destruídos", () => {
  const g = bare();
  put(g, "besta", 0, 1);
  const weak = put(g, "fiel", 0, 1);
  play(g, 0, "assassino", 0);
  assert.equal(g.altars[0].sides[1].includes(weak), false);
  const r = put(g, "ritualista", 1, 1);
  assert.equal(g.P(1).destroyed, 1);
  assert.equal(g.power(r), 3 + 2);
});

test("Rapaz da Faca devora aliado e soma a força", () => {
  const g = bare();
  put(g, "sobrevivente", 0, 0);
  play(g, 0, "faca", 0);
  const [f] = g.altars[0].sides[0];
  assert.equal(f.id, "faca");
  assert.equal(g.power(f), 1 + 3 + 1);
});

test("Gestante cria uma Cria em outro altar", () => {
  const g = bare();
  play(g, 0, "gestante", 1);
  const others = [0, 2].flatMap((i) => g.altars[i].sides[0].map((u) => u.id));
  assert.deepEqual(others, ["cria"]);
});

test("auras: Padre (+1 aliados aqui), Informante (-1 inimigos aqui), Vigia (+1 Devoção)", () => {
  const g = bare();
  const fiel = put(g, "fiel", 0, 0);
  put(g, "padre", 0, 0);
  const enemy = put(g, "besta", 0, 1);
  put(g, "informante", 0, 0);
  assert.equal(g.power(fiel), 3);
  assert.equal(g.power(enemy), 6);
  const coruja = put(g, "coruja", 2, 0);
  put(g, "vigia", 1, 0);
  assert.equal(g.power(coruja), 2);
});

test("quem vence mais altares revela primeiro", () => {
  const g = bare();
  put(g, "besta", 0, 1);
  assert.equal(g.leader(), 1);
});

test("fim: 2 de 3 altares vence; empate vai para a força total", () => {
  const g = bare();
  put(g, "besta", 0, 0); put(g, "besta", 1, 0); put(g, "algoz", 2, 1);
  g.finish();
  assert.equal(g.winner, 0);
  const h = bare();
  put(h, "besta", 0, 0); put(h, "agente", 1, 1);
  h.finish();
  assert.equal(h.winner, 0);
  assert.match(h.reason, /força total/);
  const e = bare();
  e.finish();
  assert.equal(e.winner, -1);
});

test("partida completa entre máquinas termina e é reproduzível", async () => {
  const runOne = async (seed) => {
    const r = rng(seed * 31);
    const g = new Game({ decks: [deck("C"), deck("D")], seed, controllers: [aiController({ rand: r }), aiController({ level: "dificil", rand: r })] });
    const w = await g.run();
    return { w, t: g.t, board: JSON.stringify(g.snap()) };
  };
  for (let s = 1; s <= 6; s++) {
    const a = await runOne(s), b = await runOne(s);
    assert.deepEqual(a, b);
    assert.equal(a.t, TURNS);
    assert.ok([-1, 0, 1].includes(a.w));
  }
});

test("máquina difícil vence a fácil na maioria das vezes", async () => {
  let wins = 0, games = 24;
  for (let s = 1; s <= games; s++) {
    const r = rng(s);
    const hardFirst = s % 2 === 0;
    const ctrls = [aiController({ level: hardFirst ? "dificil" : "facil", rand: r }), aiController({ level: hardFirst ? "facil" : "dificil", rand: r })];
    const g = new Game({ decks: [deck(["C", "K", "D"][s % 3]), deck(["K", "D", "C"][s % 3])], seed: s, controllers: ctrls });
    const w = await g.run();
    if (w === (hardFirst ? 0 : 1)) wins++;
  }
  assert.ok(wins >= games * 0.6, `difícil venceu ${wins}/${games}`);
});

test("plano com carta fora da mão é ignorado", async () => {
  const g = new Game({ decks: [deck("C"), deck("K")], seed: 9, controllers: [fixed({ 1: () => [{ uid: 9999, a: 0 }] }), fixed({})] });
  await g.run();
  assert.equal(g.altars.every((A) => A.sides[0].length === 0), true);
  assert.ok(DEFS.agente);
});
