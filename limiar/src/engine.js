// Motor dos Três Altares. Determinístico: mesma semente + mesmas jogadas = mesma partida.
// Os dois jogadores escolhem as jogadas do turno em segredo; depois tudo é revelado.
import { DEFS, ALTARS, POOL, DECK_SIZE } from "./cards.js";

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const TURNS = 6;
export const MAX_HAND = 7;
export const START_HAND = 3;

export function validateDeck(deck) {
  const errs = [];
  const ids = deck?.cards || [];
  if (ids.length !== DECK_SIZE) errs.push(`O baralho precisa de ${DECK_SIZE} cartas (tem ${ids.length}).`);
  if (new Set(ids).size !== ids.length) errs.push("Cada carta só pode entrar uma vez.");
  const pool = new Set(POOL.map((c) => c.id));
  for (const id of ids) if (!pool.has(id)) errs.push(`Carta desconhecida: ${id}`);
  return errs;
}

export class Game {
  constructor({ decks, seed = 1, names = ["Você", "Adversário"], controllers = [], fx = null }) {
    this.seed = seed >>> 0;
    this.rand = rng(this.seed);
    this.ctrl = controllers;
    this.fxHook = fx;
    this.onChange = () => {};
    this.t = 0;
    this.uid = 0;
    this.over = false;
    this.winner = null;
    this.reason = "";
    this.players = [0, 1].map((i) => ({
      id: i, name: names[i], hand: [], destroyed: 0, bonus: 0, nextBonus: 0, played: 0,
      deck: this.shuffle(decks[i].cards.map((id) => ({ uid: ++this.uid, id }))),
    }));
    const pick = this.shuffle(ALTARS.map((a) => a.id)).slice(0, 3);
    this.altars = pick.map((id) => ({ id, sides: [[], []] }));
    this.lastOrder = 0;
  }

  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  P(pid) { return this.players[pid]; }
  opp(pid) { return 1 - pid; }
  altarDef(i) { return ALTARS.find((a) => a.id === this.altars[i].id); }
  energy(pid) { return Math.min(this.t, TURNS) + this.P(pid).bonus; }
  capacity(i) { return this.altarDef(i).k === "small" ? 2 : 4; }
  closed(i) { return this.altarDef(i).k === "closes" && this.t > 4; }
  canPlace(i, pid, extra = 0) { return !this.closed(i) && this.altars[i].sides[pid].length + extra < this.capacity(i); }
  units() { const out = []; this.altars.forEach((A, i) => A.sides.forEach((s) => s.forEach((u) => out.push(u)))); return out; }
  where(u) { return this.altars.findIndex((A) => A.sides[u.owner].includes(u)); }

  // ------------------------------------------------------------ força
  power(u) {
    const d = DEFS[u.id];
    const i = this.where(u);
    let p = d.pow + u.mod;
    if (i >= 0) {
      const A = this.altars[i], al = this.altarDef(i);
      if (al.k === "seita" && al.s === d.s) p += 1;
      if (al.k === "cheap" && d.cost > 0 && d.cost <= 2) p += 1;
      if (al.k === "big" && d.cost >= 5) p += 2;
      for (const o of A.sides[u.owner]) if (o !== u && DEFS[o.id].k === "auraAllies") p += DEFS[o.id].n;
      for (const o of A.sides[1 - u.owner]) if (DEFS[o.id].k === "auraEnemy") p -= DEFS[o.id].n;
      if (d.k === "full" && A.sides[u.owner].length >= 4) p += d.n;
    }
    if (d.k === "bloodPower") p += d.n * this.P(u.owner).destroyed;
    for (const o of this.units()) if (o !== u && o.owner === u.owner && DEFS[o.id].k === "auraSeita" && DEFS[o.id].s === d.s) p += DEFS[o.id].n;
    return Math.max(0, p);
  }
  total(i, pid) { return this.altars[i].sides[pid].reduce((s, u) => s + this.power(u), 0); }
  altarWinner(i) { const a = this.total(i, 0), b = this.total(i, 1); return a > b ? 0 : b > a ? 1 : -1; }
  score() {
    const w = [0, 0];
    for (let i = 0; i < 3; i++) { const x = this.altarWinner(i); if (x >= 0) w[x]++; }
    return w;
  }
  leader() {
    const [a, b] = this.score();
    if (a !== b) return a > b ? 0 : 1;
    return (this.t + this.seed) % 2;
  }

  // ------------------------------------------------------------ fotografia para a tela
  snap() {
    return {
      alt: this.altars.map((A, i) => A.sides.map((s) => s.map((u) => ({ uid: u.uid, id: u.id, p: this.power(u), mod: u.mod })))),
      tot: [0, 1, 2].map((i) => [this.total(i, 0), this.total(i, 1)]),
    };
  }
  async fx(ev) {
    this.onChange();
    if (this.fxHook) await this.fxHook(ev);
  }

  // ------------------------------------------------------------ partida
  async run() {
    for (const p of this.players) this.drawN(p.id, START_HAND, null);
    while (!this.over && this.t < TURNS) {
      this.t++;
      for (const p of this.players) { p.bonus = p.nextBonus; p.nextBonus = 0; this.drawN(p.id, 1, null); }
      await this.fx({ type: "turn", t: this.t });
      const plans = await Promise.all([0, 1].map((pid) => this.ctrl[pid].plan(this, pid)));
      if (this.over) break;
      const events = this.resolve(plans);
      await this.fx({ type: "resolve", events });
    }
    if (!this.over) this.finish();
    await this.fx({ type: "end", winner: this.winner });
    return this.winner;
  }

  finish() {
    const w = this.score();
    this.over = true;
    if (w[0] !== w[1]) {
      this.winner = w[0] > w[1] ? 0 : 1;
      this.reason = `${this.P(this.winner).name} venceu ${Math.max(...w)} dos 3 altares.`;
      return;
    }
    const s = [0, 1].map((pid) => [0, 1, 2].reduce((acc, i) => acc + this.total(i, pid), 0));
    if (s[0] !== s[1]) {
      this.winner = s[0] > s[1] ? 0 : 1;
      this.reason = `Altares empatados. ${this.P(this.winner).name} venceu pela força total (${Math.max(...s)} a ${Math.min(...s)}).`;
    } else {
      this.winner = -1;
      this.reason = "Empate perfeito: mesmos altares e mesma força total.";
    }
  }

  drawN(pid, n, ev) {
    const p = this.P(pid);
    for (let k = 0; k < n; k++) {
      if (!p.deck.length || p.hand.length >= MAX_HAND) return;
      const c = p.deck.shift();
      p.hand.push(c);
      ev?.push({ type: "draw", pid, uid: c.uid });
    }
  }

  // Remove jogadas inválidas (custo, espaço, altar fechado, carta fora da mão).
  cleanPlan(pid, plan) {
    const p = this.P(pid);
    let left = this.energy(pid);
    const used = new Set(), extra = [0, 0, 0], out = [];
    for (const m of Array.isArray(plan) ? plan : []) {
      const c = p.hand.find((x) => x.uid === m?.uid);
      const a = m?.a;
      if (!c || used.has(c.uid) || ![0, 1, 2].includes(a)) continue;
      const cost = DEFS[c.id].cost;
      if (cost > left || !this.canPlace(a, pid, extra[a])) continue;
      left -= cost;
      extra[a]++;
      used.add(c.uid);
      out.push({ uid: c.uid, a });
    }
    return out;
  }

  resolve(plans) {
    const ev = [];
    const clean = [0, 1].map((pid) => this.cleanPlan(pid, plans[pid]));
    const first = this.leader();
    this.lastOrder = first;
    ev.push({ type: "order", first, snap: this.snap() });
    for (const pid of [first, 1 - first]) {
      const p = this.P(pid);
      for (const m of clean[pid]) {
        const i = p.hand.findIndex((x) => x.uid === m.uid);
        if (i < 0 || !this.canPlace(m.a, pid)) continue;
        const [c] = p.hand.splice(i, 1);
        const u = { uid: c.uid, id: c.id, owner: pid, mod: 0, t: this.t };
        this.altars[m.a].sides[pid].push(u);
        p.played++;
        ev.push({ type: "reveal", uid: u.uid, pid, a: m.a, snap: this.snap() });
        this.onReveal(u, ev);
      }
    }
    ev.push({ type: "done", snap: this.snap(), score: this.score() });
    return ev;
  }

  // ------------------------------------------------------------ habilidades
  shielded(u) {
    const i = this.where(u);
    return i >= 0 && this.altars[i].sides[u.owner].some((o) => DEFS[o.id].k === "shield");
  }
  alter(u, n, ev, src) {
    if (!n) return;
    if (n < 0 && this.shielded(u)) { ev.push({ type: "blocked", uid: u.uid, snap: this.snap() }); return; }
    u.mod += n;
    ev.push({ type: "buff", uid: u.uid, n, src, snap: this.snap() });
  }
  destroy(u, ev, src) {
    if (this.shielded(u)) { ev.push({ type: "blocked", uid: u.uid, snap: this.snap() }); return false; }
    const i = this.where(u);
    if (i < 0) return false;
    const s = this.altars[i].sides[u.owner];
    s.splice(s.indexOf(u), 1);
    if (!DEFS[u.id].token) this.P(u.owner).destroyed++;
    ev.push({ type: "destroy", uid: u.uid, id: u.id, a: i, pid: u.owner, src, snap: this.snap() });
    return true;
  }
  pickBy(list, best) {
    let r = null;
    for (const u of list) {
      if (!r) { r = u; continue; }
      const a = this.power(u), b = this.power(r);
      if (best ? a > b : a < b) r = u;
    }
    return r;
  }
  otherAltar(i, pid) {
    const opts = [0, 1, 2].filter((j) => j !== i && this.canPlace(j, pid));
    return opts.length ? opts[Math.floor(this.rand() * opts.length)] : -1;
  }
  summon(id, i, pid, ev, src) {
    const j = this.otherAltar(i, pid);
    if (j < 0) return;
    const u = { uid: ++this.uid, id, owner: pid, mod: 0, t: this.t };
    this.altars[j].sides[pid].push(u);
    ev.push({ type: "summon", uid: u.uid, pid, a: j, src, snap: this.snap() });
  }

  onReveal(u, ev) {
    const d = DEFS[u.id];
    if (!d.k) return;
    const i = this.where(u), A = this.altars[i], pid = u.owner, o = 1 - pid;
    const mine = () => A.sides[pid].filter((x) => x !== u);
    const theirs = () => A.sides[o];
    const src = u.uid;
    switch (d.k) {
      case "draw": { const before = ev.length; this.drawN(pid, d.n, ev); if (ev.length > before) ev[ev.length - 1].snap = this.snap(); break; }
      case "energy": this.P(pid).nextBonus += d.n; ev.push({ type: "energy", pid, n: d.n, src, snap: this.snap() }); break;
      case "weakenStrongest": { const t = this.pickBy(theirs(), true); if (t) this.alter(t, -d.n, ev, src); break; }
      case "weakenAll": for (const t of [...theirs()]) this.alter(t, -d.n, ev, src); break;
      case "halveStrongest": { const t = this.pickBy(theirs(), true); if (t) this.alter(t, -Math.floor(this.power(t) / 2), ev, src); break; }
      case "weakenEverywhere": for (const t of this.units().filter((x) => x.owner === o)) this.alter(t, -d.n, ev, src); break;
      case "pushStrongest": {
        const t = this.pickBy(theirs(), true);
        if (!t) break;
        if (this.shielded(t)) { ev.push({ type: "blocked", uid: t.uid, snap: this.snap() }); break; }
        const j = this.otherAltar(i, o);
        if (j < 0) break;
        A.sides[o].splice(A.sides[o].indexOf(t), 1);
        this.altars[j].sides[o].push(t);
        ev.push({ type: "move", uid: t.uid, from: i, to: j, src, snap: this.snap() });
        break;
      }
      case "lonely": if (!mine().length) this.alter(u, d.n, ev, src); break;
      case "eatWeakest": {
        const t = this.pickBy(mine(), false);
        if (!t) break;
        const gain = this.power(t) + d.n;
        if (this.destroy(t, ev, src)) this.alter(u, gain, ev, src);
        break;
      }
      case "spawn": this.summon("cria", i, pid, ev, src); break;
      case "owl": this.summon("coruja2", i, pid, ev, src); break;
      case "hurtAllies": for (const t of mine()) this.alter(t, -d.n, ev, src); break;
      case "killWeakest": { const t = this.pickBy(theirs(), false); if (t) this.destroy(t, ev, src); break; }
      case "devour": {
        let n = 0;
        for (const t of mine()) if (this.destroy(t, ev, src)) n++;
        if (n) this.alter(u, n * d.n, ev, src);
        break;
      }
      case "randomKill": {
        const all = [...mine(), ...theirs()];
        if (all.length) this.destroy(all[Math.floor(this.rand() * all.length)], ev, src);
        break;
      }
      case "blessWeakest": { const t = this.pickBy(mine(), false); if (t) this.alter(t, d.n, ev, src); break; }
      case "blessAll": for (const t of mine()) this.alter(t, d.n, ev, src); break;
      case "crowd": if (A.sides[pid].length >= 3) this.alter(u, d.n, ev, src); break;
      case "blessEverywhere": for (const t of this.units().filter((x) => x.owner === pid && x !== u)) this.alter(t, d.n, ev, src); break;
    }
  }

  // ------------------------------------------------------------ simulação (para a máquina pensar)
  // Cópia leve, com sorteio próprio: nunca mexe no sorteio da partida real.
  clone() {
    const g = Object.create(Game.prototype);
    g.seed = this.seed;
    g.rand = rng(this.seed ^ (this.t * 7919));
    g.t = this.t;
    g.uid = this.uid;
    g.over = false;
    g.ctrl = [];
    g.fxHook = null;
    g.onChange = () => {};
    g.players = this.players.map((p) => ({ ...p, hand: p.hand.slice(), deck: p.deck.slice() }));
    g.altars = this.altars.map((A) => ({ id: A.id, sides: A.sides.map((s) => s.map((u) => ({ ...u }))) }));
    return g;
  }
}
