// Partida online simulada: dois motores independentes trocando só as decisões,
// como fazem os navegadores via Supabase. Os dois precisam terminar idênticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Game, starterDeck, rng } from "../src/engine.js";
import { aiController, aiChoose } from "../src/ai.js";
import { onlineLocal, onlineRemote } from "../src/net.js";

class MemLink {
  constructor(bus, me) { this.bus = bus; this.me = me; this.seq = 0; this.store = bus.store; }
  replaying() { return this.store.has(this.seq); }
  take() { return this.store.get(this.seq++).payload; }
  async next() {
    const s = this.seq;
    while (!this.store.has(s)) await new Promise((r) => this.bus.waiters.push(r));
    this.seq++;
    return this.store.get(s).payload;
  }
  async push(payload) {
    const s = this.seq++;
    if (this.store.has(s)) throw new Error(`conflito na jogada ${s}`);
    this.store.set(s, { seq: s, player: this.me, payload: JSON.parse(JSON.stringify(payload)) });
    await new Promise((r) => setTimeout(r, 0));
    const w = this.bus.waiters; this.bus.waiters = []; w.forEach((f) => f());
  }
}

function side(bus, me, decks, seed, level) {
  const brain = aiController({ level, rand: rng(seed * 31 + me) });
  const ui = {
    fast: false, catchUp() {}, setStatus() {},
    awaitAction: () => brain.getAction(ui.g, me),
    prompt: async (spec) => aiChoose(ui.g, me, spec),
  };
  const link = new MemLink(bus, me);
  const ctrls = [];
  ctrls[me] = onlineLocal(ui, link);
  ctrls[1 - me] = onlineRemote(ui, link);
  const g = new Game({ decks, seed, goal: 5, names: ["A", "B"], controllers: ctrls });
  ui.g = g;
  return g;
}

const snap = (g) => JSON.stringify({ w: g.winner, t: g.t, logs: g.logs.map((l) => l.text), p: g.players.map((p) => [p.hand.map((c) => c.uid), p.field.map((e) => [e.inst.uid, e.dmg]), p.concluded.length]) });

test("dois navegadores chegam ao mesmo resultado", async () => {
  const ids = ["bsb", "ilha", "sr"];
  for (let i = 0; i < 9; i++) {
    const seed = 1000 + i * 7919;
    const decks = [starterDeck(ids[i % 3]), starterDeck(ids[(i + 1 + Math.floor(i / 3)) % 3])];
    const bus = { store: new Map(), waiters: [] };
    const a = side(bus, 0, decks, seed, 2), b = side(bus, 1, decks, seed, 1);
    const [wa, wb] = await Promise.all([a.run(), b.run()]);
    assert.equal(wa, wb, `vencedor diferente na partida ${i}`);
    assert.equal(snap(a), snap(b), `estado diferente na partida ${i}`);
  }
});

test("quem recarrega a página refaz a partida a partir das jogadas salvas", async () => {
  const decks = [starterDeck("ilha"), starterDeck("sr")];
  const bus = { store: new Map(), waiters: [] };
  const a = side(bus, 0, decks, 4242, 2), b = side(bus, 1, decks, 4242, 2);
  await Promise.all([a.run(), b.run()]);
  // um terceiro motor, só com as jogadas gravadas, reconstrói tudo
  const replay = side({ store: new Map(bus.store), waiters: [] }, 0, decks, 4242, 0);
  await replay.run();
  assert.equal(snap(replay), snap(a));
});
