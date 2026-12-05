import { test } from "node:test";
import assert from "node:assert/strict";
import { Game, starterDeck, validateDeck } from "../src/engine.js";
import { aiController } from "../src/ai.js";
import { DEFS } from "../src/cards.js";

function countCards(g, pid) {
  const p = g.P(pid);
  let n = 1; // Grande Ritual
  for (const z of ["deck", "hand", "discard", "matDeck", "mats", "roteiro", "concluded"]) n += p[z].length;
  for (const q of g.players) for (const e of q.field) {
    const own = (c) => c && c.owner === pid;
    n += [e.inst, ...e.under, e.equip, e.malaCard].filter(own).length;
  }
  for (const q of g.players) for (const r of q.rituals) if (r.inst.owner === pid) n++;
  if (g.cen && g.cen.inst.owner === pid) n++;
  if (g.limbo && g.limbo.owner === pid) n++;
  return n;
}

async function play(seed, a, b, levels = [1, 1], goal = 5) {
  const g = new Game({ decks: [starterDeck(a), starterDeck(b)], seed, goal, controllers: [aiController({ level: levels[0] }), aiController({ level: levels[1] })] });
  let checks = 0;
  g.onChange = () => {
    if (++checks % 7) return;
    for (const pid of [0, 1]) assert.equal(countCards(g, pid), 60, `seed ${seed}: jogador ${pid} com ${countCards(g, pid)} cartas no turno ${g.t}`);
  };
  await g.run();
  for (const pid of [0, 1]) assert.equal(countCards(g, pid), 60);
  return g;
}

test("os baralhos iniciais seguem a regra de construção", () => {
  for (const id of ["bsb", "ilha", "sr"]) {
    const d = starterDeck(id);
    assert.deepEqual(validateDeck(d), [], id);
    assert.equal(d.main.length, 43);
    assert.equal(d.mats.length, 16);
    const vr = d.mats.reduce((s, m) => s + DEFS[m].vr, 0);
    assert.equal(vr, 40, `${id}: 40 VR`);
  }
});

test("a mesma semente repete a partida (base do modo online)", async () => {
  const a = await play(42, "bsb", "ilha");
  const b = await play(42, "bsb", "ilha");
  assert.equal(a.winner, b.winner);
  assert.equal(a.t, b.t);
  assert.deepEqual(a.logs.map((l) => l.text), b.logs.map((l) => l.text));
});

test("todas as combinações terminam sem erro e sem perder cartas", async () => {
  const decks = ["bsb", "ilha", "sr"];
  const results = {};
  let n = 0, turns = 0, grand = 0;
  for (let seed = 1; seed <= 40; seed++) {
    for (const a of decks) for (const b of decks) {
      const g = await play(seed * 97 + n, a, b, [seed % 3, (seed + 1) % 3], seed % 4 === 0 ? 7 : 5);
      n++;
      turns += g.t;
      if (/completou/.test(g.reason)) grand++;
      const k = `${a}>${b}`;
      results[k] ??= [0, 0];
      results[k][g.winner]++;
    }
  }
  console.log(`${n} partidas, média de ${(turns / n).toFixed(1)} turnos, ${grand} vitórias por Grande Ritual`);
  console.log(results);
  assert.ok(grand / n > 0.5, "a maioria das partidas deve terminar pelo Grande Ritual");
});
