// Partida online simulada: dois motores independentes trocando só as jogadas de cada turno,
// como fazem os navegadores via Supabase. Os dois precisam terminar idênticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Game, rng } from "../src/engine.js";
import { aiController } from "../src/ai.js";
import { STARTERS } from "../src/cards.js";
import { onlineLocal, onlineRemote } from "../src/net.js";

class MemLink {
  constructor(bus, me) { this.bus = bus; this.me = me; this.store = bus.store; }
  key(p, t) { return `${p}:${t}`; }
  has(p, t) { return this.store.has(this.key(p, t)); }
  get(p, t) { return this.store.get(this.key(p, t)); }
  async wait(p, t) {
    while (!this.has(p, t)) await new Promise((r) => this.bus.waiters.push(r));
    return this.get(p, t);
  }
  async push(t, plays) {
    const k = this.key(this.me, t);
    if (this.store.has(k)) throw new Error(`jogada repetida ${k}`);
    await new Promise((r) => setTimeout(r, Math.random() * 3));
    this.store.set(k, JSON.parse(JSON.stringify({ t, plays })));
    const w = this.bus.waiters; this.bus.waiters = []; w.forEach((f) => f());
  }
}

function side(bus, me, decks, seed, level) {
  const brain = aiController({ level, rand: rng(seed * 31 + me) });
  const ui = { plan: (g, pid) => brain.plan(g, pid), setOppStatus() {} };
  const link = new MemLink(bus, me);
  const ctrls = [];
  ctrls[me] = onlineLocal(ui, link);
  ctrls[1 - me] = onlineRemote(ui, link);
  return new Game({ decks, seed, names: ["A", "B"], controllers: ctrls });
}

const snap = (g) => JSON.stringify({ w: g.winner, t: g.t, board: g.snap(), hands: g.players.map((p) => p.hand.map((c) => c.uid)) });
const deck = (s) => ({ cards: STARTERS[s].cards });

test("dois navegadores chegam ao mesmo resultado", async () => {
  const ids = ["C", "K", "D"];
  for (let i = 0; i < 9; i++) {
    const seed = 1000 + i * 7919;
    const decks = [deck(ids[i % 3]), deck(ids[(i + 1 + Math.floor(i / 3)) % 3])];
    const bus = { store: new Map(), waiters: [] };
    const a = side(bus, 0, decks, seed, "dificil"), b = side(bus, 1, decks, seed, "normal");
    const [wa, wb] = await Promise.all([a.run(), b.run()]);
    assert.equal(wa, wb, `vencedor diferente na partida ${i}`);
    assert.equal(snap(a), snap(b), `estado diferente na partida ${i}`);
  }
});

test("quem recarrega a página refaz a partida a partir das jogadas salvas", async () => {
  const decks = [deck("K"), deck("D")];
  const bus = { store: new Map(), waiters: [] };
  const a = side(bus, 0, decks, 4242, "normal"), b = side(bus, 1, decks, 4242, "normal");
  await Promise.all([a.run(), b.run()]);
  const replay = side({ store: new Map(bus.store), waiters: [] }, 0, decks, 4242, "facil");
  await replay.run();
  assert.equal(snap(replay), snap(a));
});
