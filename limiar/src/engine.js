// Motor de regras de Iniciativa Limiar (Livro de Regras v0.6).
// Determinístico: com a mesma semente, os mesmos baralhos e as mesmas decisões,
// toda partida se repete igual. O modo online depende disso: os dois aparelhos
// rodam o motor e trocam só as decisões dos jogadores.
//
// Controladores (um por jogador):
//   getAction(game, pid) -> Promise<ação>   (fase de ação)
//   choose(game, pid, spec) -> Promise<ids>  (escolhas no meio de efeitos)

import { DEFS, DECKS, deckList } from "./cards.js";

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

const WEAR = [1, 2, 4];
const ROMAN = ["I", "II", "III"];
export { ROMAN };

// Baralho inicial do livro no formato de lista.
export function starterDeck(deckId) {
  const main = [], mats = [];
  let grand = null;
  for (const d of deckList(deckId)) {
    if (d.type === "grand") grand = d.id;
    else for (let i = 0; i < d.qty; i++) (d.type === "mat" ? mats : main).push(d.id);
  }
  return { name: DECKS[deckId].name, faction: deckId, grand, principal: DECKS[deckId].principal, main, mats };
}

// Regras de construção (livro, cap. 10).
export function validateDeck(deck) {
  const errs = [];
  const count = (arr) => arr.reduce((m, id) => ((m[id] = (m[id] || 0) + 1), m), {});
  if (!DEFS[deck.grand] || DEFS[deck.grand].type !== "grand") errs.push("Escolha um Grande Ritual.");
  if (deck.main.length !== 43) errs.push(`Baralho principal com ${deck.main.length} de 43 cartas.`);
  if (deck.mats.length !== 16) errs.push(`Materiais: ${deck.mats.length} de 16.`);
  const all = count([...deck.main, ...deck.mats]);
  for (const [id, n] of Object.entries(all)) {
    if (!DEFS[id]) errs.push(`Carta desconhecida: ${id}`);
    else if (n > 3) errs.push(`${DEFS[id].name}: máximo de 3 cópias.`);
  }
  if (deck.main.some((id) => DEFS[id]?.type === "mat")) errs.push("Materiais vão no baralho de materiais.");
  if (deck.mats.some((id) => DEFS[id]?.type !== "mat")) errs.push("O baralho de materiais só aceita materiais.");
  const cens = deck.main.filter((id) => DEFS[id]?.type === "cen");
  if (cens.length !== 3 || new Set(cens).size !== 3) errs.push("Inclua exatamente 3 cenários distintos.");
  if (!cens.includes(deck.principal)) errs.push("Marque um dos cenários como principal.");
  const g = DEFS[deck.grand];
  if (g) for (const m of g.mandatory) if (!deck.main.includes(m)) errs.push(`Inclua ${DEFS[m].name} (obrigatório do Grande Ritual).`);
  if (!deck.main.some((id) => DEFS[id]?.type === "cond" && DEFS[id].mob === 1)) errs.push("Inclua ao menos um Condutor de MOB 1.");
  return errs;
}

export class Game {
  constructor({ decks, seed = 1, goal = 5, controllers, fx, onChange, names = ["Você", "Adversário"] }) {
    this.seed = seed >>> 0;
    this.rand = rng(this.seed);
    this.goal = goal;
    this.ctrl = controllers;
    this.fxHook = fx || null;
    this.onChange = onChange || (() => {});
    this.uid = 0;
    this.ekey = 0;
    this.t = 0;
    this.active = 0;
    this.first = 0;
    this.cen = null;
    this.over = false;
    this.winner = null;
    this.reason = "";
    this.logs = [];
    this.totalDefeats = 0;
    this.roundDefeats = 0;
    this.roundStartT = 1;
    this.tf = this.freshTurnFlags();
    this.phase = "setup";
    this.ap = 0;
    this.decisions = 0;
    this.pendingQ = []; // gatilhos disparados por curas, resolvidos em ordem
    this.players = [0, 1].map((i) => this.makePlayer(i, decks[i], names[i]));
  }

  // ------------------------------------------------------------ montagem
  makePlayer(id, deck, name) {
    const mk = (cid) => ({ uid: ++this.uid, id: cid, owner: id });
    return {
      id, name, deckSpec: deck, faction: deck.faction || DEFS[deck.grand].aff[0],
      grand: mk(deck.grand), principal: deck.principal,
      deck: deck.main.map(mk), hand: [], discard: [], matDeck: deck.mats.map(mk), mats: [],
      field: [], rituals: [], roteiro: [], concluded: [], defeats: 0, mulligans: 0,
      stats: { damage: 0, kills: 0, rituals: 0, iii: 0, cards: 0 },
    };
  }
  freshTurnFlags() {
    return { mobilized: false, attacks: 0, sabotages: 0, offensive: 0, loaded: false, cenPlaced: false, ended: false, executed: false, used: {}, palSab: false, palSwap: false, instReorg: false, firstPrep: false, firstAttack: false, revNull: [false, false], credUsed: false, produced: false, alt: false, srProt: false, igUsed: false, igReduce: false, turnDefeats: 0 };
  }

  def(inst) { return DEFS[inst.id]; }
  P(pid) { return this.players[pid]; }
  opp(pid) { return 1 - pid; }
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  log(text, pid = null) {
    this.logs.push({ t: this.t, pid, text });
    if (this.logs.length > 200) this.logs.shift();
  }
  async fx(ev) {
    this.onChange(ev);
    if (this.fxHook) await this.fxHook(ev, this);
  }
  changed() { this.onChange(null); }

  async run() {
    await this.setup();
    while (!this.over) await this.playTurn();
    await this.fx({ type: "over", winner: this.winner, reason: this.reason });
    return this.winner;
  }

  async setup() {
    for (const p of this.players) {
      const g = this.def(p.grand);
      for (const m of g.mandatory) {
        const i = p.deck.findIndex((c) => c.id === m);
        if (i >= 0) p.roteiro.push(p.deck.splice(i, 1)[0]);
      }
    }
    const coin = this.rand() < 0.5 ? 0 : 1;
    this.log(`${this.P(coin).name} venceu o cara ou coroa.`);
    const [o] = await this.ask(coin, { kind: "option", title: "Você venceu o cara ou coroa", purpose: "firstPlayer", options: [{ id: "first", label: "Começar jogando" }, { id: "second", label: "Jogar em segundo e abrir com seu cenário principal" }] });
    this.first = o === "second" ? 1 - coin : coin;
    const second = 1 - this.first;
    const sp = this.P(second);
    const ci = sp.deck.findIndex((c) => c.id === sp.principal);
    if (ci >= 0) {
      this.cen = { inst: sp.deck.splice(ci, 1)[0], owner: second, since: 0, flags: { iv: [false, false], ig: [false, false] } };
    }
    for (const p of this.players) {
      for (;;) {
        this.shuffle(p.deck);
        p.hand = p.deck.splice(0, 7);
        if (p.hand.some((c) => this.def(c).type === "cond" && this.def(c).mob === 1)) break;
        p.deck.push(...p.hand);
        p.hand = [];
        p.mulligans++;
      }
    }
    for (const pid of [this.first, second]) {
      const p = this.P(pid);
      const opts = p.hand.filter((c) => this.def(c).type === "cond" && this.def(c).mob === 1);
      const [u] = await this.askCards(pid, opts, { title: "Escolha seu Condutor inicial", purpose: "initial", min: 1 });
      const inst = opts.find((c) => c === u) || opts[0];
      p.hand.splice(p.hand.indexOf(inst), 1);
      const e = this.newEntry(inst, 0);
      if (p.mulligans) e.dmg = 1;
      p.field.push(e);
    }
    for (const p of this.players) {
      this.shuffle(p.matDeck);
      p.mats.push(p.matDeck.shift());
    }
    this.log(`${this.P(this.first).name} começa.`);
    this.changed();
  }

  newEntry(inst, t) {
    return { key: "e" + ++this.ekey, inst, owner: inst.owner, dmg: 0, exhausted: false, equip: null, suppUntil: 0, enteredT: t, gest: 0, tbImp: 0, tbInt: 0, under: [], wasDamaged: false, malaUsed: false, rubensRound: -1, malaCard: null };
  }

  // ------------------------------------------------------------ consultas
  get round() { return Math.ceil(this.t / 2); }
  affOf(e) { return this.def(e.inst).aff; }
  isManif(e) { return (this.def(e.inst).tags || []).includes("manif"); }
  isHuman(d) { return !(d.tags || []).includes("manif"); }
  isSuppressed(e) { return e.suppUntil > 0 && this.t <= e.suppUntil; }
  intOf(e) { return this.def(e.inst).int + e.tbInt; }
  hpOf(e) { return this.intOf(e) - e.dmg; }
  rrOf(e) { return this.def(e.inst).rr; }
  isBound(e) { return this.P(e.owner).rituals.some((r) => r.bound === e.key); }
  boundRitual(e) { return this.P(e.owner).rituals.find((r) => r.bound === e.key); }
  entryByKey(key) { for (const p of this.players) for (const e of p.field) if (e.key === key) return e; return null; }
  ritByKey(key) { for (const p of this.players) for (const r of p.rituals) if (r.key === key) return r; return null; }
  canConduct(e) { return !e.exhausted && !this.isSuppressed(e) && !this.affOf(e).includes("N"); }
  compatible(e, rdef) { return this.affOf(e).some((a) => a !== "N" && rdef.aff.includes(a)); }
  isConcluded(pid, name) { return this.P(pid).concluded.some((c) => this.def(c).name === name); }
  cenId() { return this.cen ? this.cen.inst.id : null; }
  hasEquip(e, id) { return e.equip && e.equip.id === id && !this.isSuppressed(e); }
  verb(k) { return { delay: "Atrase", corrupt: "Corrompa", contam: "Contamine", undo: "Desfaça" }[k]; }
  ruptura(pid) { return this.P(pid).concluded.length; }

  impOf(e, target = null) {
    const d = this.def(e.inst);
    let v = d.imp + e.tbImp;
    if (!this.isSuppressed(e)) {
      if (e.equip && this.def(e.equip).imp) v += this.def(e.equip).imp;
      if (d.id === "jc_sobrev" && e.dmg >= 3) v += 1;
      if (d.id === "jc_bestial" || d.id === "jc_besta") v += Math.floor(e.dmg / 3);
      if (target) {
        if (d.id === "militar" && this.isBound(target)) v += 1;
        if (d.id === "daniel" && this.isManif(target)) v += 2;
        if (d.id === "daniel" && this.hasEquip(e, "pistola_tenente") && this.isManif(target)) v += 1;
      }
    }
    const c = this.cenId();
    if (c === "intervencao" && d.aff.includes("N")) v += 1;
    if (c === "ilha_ducie" && d.aff.includes("K") && e.dmg >= 3) v += 1;
    if (c === "acampamento" && this.hpOf(e) === 1) v += 1;
    return Math.max(0, v);
  }

  maxPay(pid) {
    const best = {};
    for (const m of this.P(pid).mats) {
      const d = this.def(m);
      best[d.name] = Math.max(best[d.name] || 0, d.vr);
    }
    return Object.values(best).reduce((a, b) => a + b, 0);
  }

  execCost(pid, r, lvl) {
    const d = this.def(r.inst);
    let c = d.costs[lvl] + r.corrupt;
    if (this.cenId() === "lago" && lvl >= 1) c -= 1;
    if (this.tf.igReduce && this.active === pid) c -= 1;
    return c;
  }
  optionalReductions(pid, r) {
    const e = this.entryByKey(r.bound);
    let n = 0;
    if (e && this.def(e.inst).id === "lorde" && !this.isSuppressed(e) && this.P(pid).hand.length) n++;
    if (e && this.cenId() === "lago" && this.hpOf(e) > 2) n++;
    return n;
  }
  canAfford(pid, r, lvl) {
    return this.maxPay(pid) >= Math.max(1, this.execCost(pid, r, lvl) - this.optionalReductions(pid, r));
  }
  wearPreview(r, lvl) {
    const e = this.entryByKey(r.bound);
    return Math.max(1, WEAR[lvl] - (e ? this.rrOf(e) : 0) + r.contam);
  }

  grandReady(pid) {
    const p = this.P(pid);
    const g = this.def(p.grand);
    const names = new Set(p.concluded.map((c) => c.id));
    if (names.size < this.goal) return false;
    if (!g.mandatory.every((m) => names.has(m))) return false;
    if (!g.check(this, pid)) return false;
    return p.field.some((e) => this.canConduct(e) && this.affOf(e).includes(g.aff[0]));
  }

  // ------------------------------------------------------------ escolhas
  async ask(pid, spec) {
    if (this.over && spec.kind !== "view") return spec.kind === "yesno" ? false : [];
    const s = { min: 0, max: 1, ...spec, pid };
    if (s.kind === "yesno") {
      const r = await this.ctrl[pid].choose(this, pid, s);
      this.decisions++;
      return !!r;
    }
    if (s.kind === "view") {
      await this.ctrl[pid].choose(this, pid, s);
      return [];
    }
    const n = s.options.length;
    if (!n) return [];
    s.max = Math.min(s.max ?? 1, n);
    s.min = Math.min(s.min ?? 0, s.max);
    if (s.kind === "order") s.min = s.max = n;
    if (s.kind !== "order" && s.kind !== "pay" && s.min === s.max && s.max === n && !s.always) return s.options.map((o) => o.id);
    if (s.kind === "order" && n === 1) return [s.options[0].id];
    const ans = await this.ctrl[pid].choose(this, pid, s);
    this.decisions++;
    const ids = (Array.isArray(ans) ? ans : [ans]).filter((id) => s.options.some((o) => o.id === id));
    const uniq = [...new Set(ids)].slice(0, s.max);
    if (uniq.length < s.min) return s.options.slice(0, s.min).map((o) => o.id);
    return uniq;
  }

  async askOptions(pid, options, spec) {
    const ids = await this.ask(pid, { kind: "option", options, min: 1, max: 1, ...spec });
    return ids.map((id) => options.find((o) => o.id === id));
  }
  async askYesNo(pid, title, purpose, extra = {}) {
    return this.ask(pid, { kind: "yesno", title, purpose, ...extra });
  }
  async askCards(pid, cards, spec) {
    const options = cards.map((c) => ({ id: "c" + c.uid, inst: c }));
    const min = spec.min ?? (spec.optional ? 0 : 1);
    const ids = await this.ask(pid, { kind: "pick", options, ...spec, min, max: spec.max ?? 1 });
    return ids.map((id) => options.find((o) => o.id === id).inst);
  }
  async showCards(pid, cards, title) {
    await this.ask(pid, { kind: "view", title, options: cards.map((c) => ({ id: "c" + c.uid, inst: c })) });
  }
  async chooseEntries(pid, side, { title, purpose, amount, max = 1, min, filter, optional }) {
    const pool = side === "opp" ? this.P(this.opp(pid)).field : side === "ally" ? this.P(pid).field : [...this.P(pid).field, ...this.P(this.opp(pid)).field];
    const es = pool.filter((e) => !filter || filter(e));
    const options = es.map((e) => ({ id: e.key, entry: e }));
    const ids = await this.ask(pid, { kind: "pick", title, purpose, amount, options, side, min: min ?? (optional ? 0 : 1), max });
    return ids.map((id) => es.find((e) => e.key === id)).filter(Boolean);
  }
  async chooseRits(pid, side, { title, purpose, max = 1, min, filter, optional }) {
    const pool = side === "opp" ? this.P(this.opp(pid)).rituals : this.P(pid).rituals;
    const rs = pool.filter((r) => !filter || filter(r));
    const options = rs.map((r) => ({ id: r.key, rit: r }));
    const ids = await this.ask(pid, { kind: "pick", title, purpose, options, side, min: min ?? (optional ? 0 : 1), max });
    return ids.map((id) => rs.find((r) => r.key === id)).filter(Boolean);
  }

  // ------------------------------------------------------------ zonas
  removeInst(inst) {
    for (const p of this.players) {
      for (const z of ["hand", "deck", "discard", "matDeck", "mats", "roteiro"]) {
        const i = p[z].indexOf(inst);
        if (i >= 0) { p[z].splice(i, 1); return z; }
      }
    }
    return null;
  }
  toDiscard(inst) { this.P(inst.owner).discard.push(inst); }
  discardFromHand(pid, inst) {
    const p = this.P(pid);
    const i = p.hand.indexOf(inst);
    if (i >= 0) { p.hand.splice(i, 1); p.discard.push(inst); }
  }
  moveToDeck(pid, inst, where) {
    this.removeInst(inst);
    const p = this.P(inst.owner);
    const deck = this.def(inst).type === "mat" ? p.matDeck : p.deck;
    if (where === "bottom") deck.push(inst);
    else if (where === "top") deck.unshift(inst);
    else { deck.push(inst); this.shuffle(deck); }
  }
  discardMatInst(pid, m) {
    const p = this.P(pid);
    const i = p.mats.indexOf(m);
    if (i >= 0) { p.mats.splice(i, 1); p.discard.push(m); }
  }
  discardEquip(e) {
    if (!e.equip) return;
    this.leaveEquip(e);
  }
  leaveEquip(e) {
    const eq = e.equip;
    e.equip = null;
    if (!eq) return;
    if (eq.id === "mala" && e.malaCard) { this.P(e.owner).deck.push(e.malaCard); e.malaCard = null; }
    this.toDiscard(eq);
  }

  async draw(pid, n = 1) {
    const p = this.P(pid);
    for (let i = 0; i < n; i++) {
      if (this.over) return;
      if (!p.deck.length) return this.lose(pid, "tentou comprar sem cartas no baralho");
      p.hand.push(p.deck.shift());
      p.stats.cards++;
    }
    if (n > 0) await this.fx({ type: "draw", pid, n });
  }

  lose(pid, reason) {
    if (this.over) return;
    this.over = true;
    this.winner = this.opp(pid);
    this.reason = `${this.P(pid).name} ${reason}.`;
    this.log(this.reason);
  }
  concede(pid) { this.lose(pid, "concedeu a partida"); this.tf.ended = true; }

  async loadMat(pid, n = 1, natural = false) {
    const p = this.P(pid);
    for (let i = 0; i < n; i++) {
      if (!p.matDeck.length) return;
      const m = p.matDeck.shift();
      if (p.mats.length < 5) {
        p.mats.push(m);
      } else {
        const [keep] = await this.askCards(pid, [m, ...p.mats], { title: `Espaços cheios: escolha o material a descartar (${this.def(m).name} acabou de chegar)`, purpose: "discardMatLow", min: 1 });
        if (keep === m || !keep) p.discard.push(m);
        else { this.discardMatInst(pid, keep); p.mats.push(m); }
      }
      await this.fx({ type: "load", pid, uid: m.uid });
    }
  }
  async recoverMat(pid, filter, { max = 1, title }) {
    const p = this.P(pid);
    for (let i = 0; i < max; i++) {
      const pool = p.discard.filter((c) => this.def(c).type === "mat" && filter(c));
      if (!pool.length) return;
      const [m] = await this.askCards(pid, pool, { title: i ? `${title} (${i + 1}/${max})` : title, purpose: "recoverMat", optional: i > 0 });
      if (!m) return;
      if (p.mats.length >= 5) {
        const [out] = await this.askCards(pid, p.mats, { title: "Espaços cheios: descarte um material para abrir espaço (ou recuse)", purpose: "discardMatLow", optional: true });
        if (!out) return;
        this.discardMatInst(pid, out);
      }
      p.discard.splice(p.discard.indexOf(m), 1);
      p.mats.push(m);
      await this.fx({ type: "load", pid, uid: m.uid });
    }
  }
  async discardOppMats(pid, max, maxVr) {
    const o = this.opp(pid);
    const pool = this.P(o).mats.filter((m) => this.def(m).vr <= maxVr);
    const ms = await this.askCards(pid, pool, { title: maxVr < 99 ? `Descarte ${max > 1 ? `até ${max} materiais` : "um material"} adversário de até ${maxVr} VR` : `Descarte até ${max} materiais adversários`, purpose: "oppMat", max });
    for (const m of ms) this.discardMatInst(o, m);
    if (ms.length) await this.fx({ type: "matBurn", pid: o });
  }
  async matArrange(pid, n) {
    const p = this.P(pid);
    const top = p.matDeck.slice(0, n);
    if (top.length < 2) return;
    const ids = await this.ask(pid, { kind: "order", title: "Reorganize os materiais do topo (primeiro escolhido fica no topo)", purpose: "orderMats", options: top.map((c) => ({ id: "c" + c.uid, inst: c })) });
    const ordered = ids.map((id) => top.find((c) => "c" + c.uid === id));
    p.matDeck.splice(0, top.length, ...ordered);
  }
  async herbology(pid) {
    const p = this.P(pid);
    const top = p.matDeck.slice(0, 4);
    const vegs = top.filter((c) => (this.def(c).tags || []).includes("veg"));
    await this.showCards(pid, top, "Herbologia: quatro materiais do topo");
    const [v] = await this.askCards(pid, vegs, { title: "Coloque um Vegetal no campo", purpose: "recoverMat" });
    if (v && p.mats.length < 5) { p.matDeck.splice(p.matDeck.indexOf(v), 1); p.mats.push(v); }
    this.shuffle(p.matDeck);
  }

  // Observar o topo do baralho principal (próprio ou adversário).
  async topArrange(pid, ownerPid, n, mode) {
    const p = this.P(ownerPid);
    const top = p.deck.slice(0, n);
    if (!top.length) return;
    const opts = (cs) => cs.map((c) => ({ id: "c" + c.uid, inst: c }));
    const find = (id) => top.find((c) => "c" + c.uid === id);
    const own = ownerPid === pid;
    if (mode === "reorder") {
      const ids = await this.ask(pid, { kind: "order", title: own ? "Reorganize o topo do seu baralho (primeiro = topo)" : "Reorganize o topo do baralho adversário (primeiro = topo)", purpose: own ? "orderOwn" : "orderOpp", options: opts(top) });
      p.deck.splice(0, top.length, ...ids.map(find));
      return;
    }
    if (mode === "topOrBottom") {
      await this.showCards(pid, top, "Topo do seu baralho");
      const keep = await this.askYesNo(pid, `Manter ${this.def(top[0]).name} no topo? (Não = enviar ao fundo)`, "keepTop", { inst: top[0] });
      if (!keep) p.deck.push(p.deck.shift());
      return;
    }
    if (mode === "keepOneTop") {
      const [k] = await this.askCards(pid, top, { title: "Escolha a carta que fica no topo; as outras vão ao fundo", purpose: "bestToHand", min: 1 });
      p.deck.splice(0, top.length);
      p.deck.unshift(k);
      p.deck.push(...top.filter((c) => c !== k));
      return;
    }
    const take = mode === "twoToHandRestBottom" ? 2 : 1;
    const chosen = await this.askCards(pid, top, { title: take > 1 ? "Coloque até duas cartas na mão" : "Coloque uma carta na mão", purpose: "bestToHand", min: 1, max: take });
    p.deck.splice(0, top.length);
    p.hand.push(...chosen);
    let rest = top.filter((c) => !chosen.includes(c));
    if (mode === "oneToHandReorderRest" && rest.length > 1) {
      const ids = await this.ask(pid, { kind: "order", title: "Reorganize as demais no topo (primeiro = topo)", purpose: "orderOwn", options: opts(rest) });
      rest = ids.map(find);
      p.deck.unshift(...rest);
    } else if (mode === "oneToHandReorderRest") p.deck.unshift(...rest);
    else p.deck.push(...rest);
    await this.fx({ type: "draw", pid, n: chosen.length });
  }

  async revealTake(pid, n, filter, restMode, title) {
    const p = this.P(pid);
    const top = p.deck.slice(0, n);
    if (!top.length) return;
    await this.showCards(this.opp(pid), top, `${p.name} revela ${top.length} cartas`);
    const [c] = await this.askCards(pid, top.filter((x) => filter(this.def(x))), { title, purpose: "bestToHand" });
    p.deck.splice(0, top.length);
    if (c) p.hand.push(c);
    const rest = top.filter((x) => x !== c);
    p.deck.push(...rest);
    if (restMode === "shuffle") this.shuffle(p.deck);
    if (c) await this.fx({ type: "draw", pid, n: 1 });
  }

  async search(pid, filter, { title, from = ["deck"], max = 1 }) {
    const p = this.P(pid);
    for (let i = 0; i < max; i++) {
      const pool = [];
      for (const z of from) for (const c of p[z]) if (filter(this.def(c), c)) pool.push(c);
      const [c] = await this.askCards(pid, pool, { title: max > 1 ? `${title} (${i + 1}/${max})` : title, purpose: "bestToHand", optional: i > 0 });
      if (!c) break;
      this.removeInst(c);
      p.hand.push(c);
      this.log(`${p.name} busca ${this.def(c).name}.`, pid);
      await this.fx({ type: "search", pid, uid: c.uid });
    }
    if (from.includes("deck")) this.shuffle(p.deck);
  }
  async recoverToHand(pid, filter, { max = 1, title }) {
    const p = this.P(pid);
    const pool = p.discard.filter(filter);
    const cs = await this.askCards(pid, pool, { title, purpose: "bestToHand", max, min: 1 });
    for (const c of cs) { p.discard.splice(p.discard.indexOf(c), 1); p.hand.push(c); }
    if (cs.length) await this.fx({ type: "draw", pid, n: cs.length });
  }
  async returnFromDiscard(pid, filter, max, title) {
    const p = this.P(pid);
    const pool = p.discard.filter((c) => filter(this.def(c)));
    const cs = await this.askCards(pid, pool, { title, purpose: "returnDiscard", max, min: 1 });
    for (const c of cs) {
      p.discard.splice(p.discard.indexOf(c), 1);
      (this.def(c).type === "mat" ? p.matDeck : p.deck).push(c);
    }
    if (cs.some((c) => this.def(c).type === "mat")) this.shuffle(p.matDeck);
    if (cs.some((c) => this.def(c).type !== "mat")) this.shuffle(p.deck);
  }
  async shuffleHandDraw(pid, n) {
    const p = this.P(pid);
    p.deck.push(...p.hand);
    p.hand = [];
    this.shuffle(p.deck);
    await this.fx({ type: "shuffleHand", pid });
    await this.draw(pid, n);
  }
  async announce(pid) {
    for (const o of [pid, this.opp(pid)]) {
      const p = this.P(o);
      const top = p.deck.slice(0, 3);
      if (!top.length) continue;
      const [c] = await this.askCards(pid, top, { title: o === pid ? "Seu topo: escolha uma carta para o fundo" : "Topo adversário: escolha uma carta para o fundo", purpose: o === pid ? "worstOwn" : "bestOpp", min: 1 });
      if (c) { p.deck.splice(p.deck.indexOf(c), 1); p.deck.push(c); }
    }
  }

  // ------------------------------------------------------------ condutores
  async damage(e, n, src = {}) {
    if (!e || n <= 0 || !this.P(e.owner).field.includes(e)) return false;
    e.dmg += n;
    e.wasDamaged = true;
    if (src.pid != null && src.pid !== e.owner) this.P(src.pid).stats.damage += n;
    await this.fx({ type: "damage", key: e.key, n, wear: !!src.wear });
    if (e.dmg >= this.intOf(e)) {
      if (src.pid != null && src.pid !== e.owner) this.P(src.pid).stats.kills++;
      await this.defeat(e, src.wear ? "desgaste" : "dano");
      return true;
    }
    return false;
  }
  heal(e, n) {
    if (!e || !this.P(e.owner).field.includes(e)) return 0;
    const h = Math.min(n, e.dmg);
    e.dmg -= h;
    if (h > 0) {
      this.fx({ type: "heal", key: e.key, n: h });
      if (this.def(e.inst).id === "homem_mala" && e.wasDamaged && !e.malaUsed && !this.isSuppressed(e)) {
        e.malaUsed = true;
        this.pendingQ.push(() => this.search(e.owner, (d) => d.type === "ritual", { title: "O Homem da Mala: busque um ritual" }));
      }
    }
    return h;
  }
  async distributeHeal(pid, total) {
    let left = total;
    while (left > 0) {
      const [e] = await this.chooseEntries(pid, "ally", { title: `Distribua cura: restam ${left}`, purpose: "heal", amount: left, filter: (x) => x.dmg > 0, optional: left < total });
      if (!e) break;
      left -= this.heal(e, left) || left;
    }
    await this.flushPending();
  }
  async flushPending() {
    while (this.pendingQ.length) await this.pendingQ.shift()();
  }
  suppress(e) {
    if (!e) return;
    e.suppUntil = this.active === e.owner ? this.t + 2 : this.t + 1;
    this.fx({ type: "suppress", key: e.key });
  }
  unsuppress(e) { if (e) e.suppUntil = 0; }
  async reactivateAllies(pid, n) {
    const es = await this.chooseEntries(pid, "ally", { title: `Reative até ${n} Condutores`, purpose: "reactivate", max: n, filter: (e) => e.exhausted });
    for (const e of es) e.exhausted = false;
  }
  async beastBonus(pid, imp, int) {
    const [e] = await this.chooseEntries(pid, "ally", { title: `Aliado recebe +${imp} IMP${int ? ` e +${int} INT máxima` : ""}`, purpose: "buff" });
    if (!e) return;
    e.tbImp = Math.max(e.tbImp, imp);
    e.tbInt = Math.max(e.tbInt, int);
    await this.fx({ type: "buff", key: e.key });
  }
  // Transforma a versão em campo na versão nova (mão, baralho ou descarte).
  async tryTransform(pid, fromId, toId) {
    const p = this.P(pid);
    const e = p.field.find((x) => x.inst.id === fromId);
    if (!e) return null;
    const src = [...p.hand, ...p.deck, ...p.discard].find((c) => c.id === toId);
    if (!src) return null;
    if (this.removeInst(src) === "deck") this.shuffle(p.deck);
    e.under.push(e.inst);
    e.inst = src;
    const r = this.boundRitual(e);
    if (r && !this.compatible(e, this.def(r.inst))) r.bound = null;
    this.log(`${this.def(e.under[e.under.length - 1]).name} se transforma em ${this.def(src).name}${this.def(src).sub ? `, ${this.def(src).sub}` : ""}.`, pid);
    await this.fx({ type: "transform", key: e.key });
    return e;
  }
  async summonOwl(pid) {
    const p = this.P(pid);
    if (p.field.length >= 5) return;
    const pool = [...p.hand, ...p.deck, ...p.discard].filter((c) => (this.def(c).tags || []).includes("coruja"));
    const [c] = await this.askCards(pid, pool, { title: "Mobilize uma Coruja", purpose: "bestToHand" });
    if (!c) return;
    this.removeInst(c);
    this.shuffle(p.deck);
    const e = this.newEntry(c, this.t);
    p.field.push(e);
    await this.fx({ type: "mobilize", key: e.key });
  }
  async malaHide(e) {
    const p = this.P(e.owner);
    if (p.deck.length) e.malaCard = p.deck.shift();
  }

  async defeat(e, cause) {
    const p = this.P(e.owner);
    const i = p.field.indexOf(e);
    if (i < 0) return;
    const d = this.def(e.inst);
    const supp = this.isSuppressed(e);
    await this.fx({ type: "defeat", key: e.key, pid: e.owner });
    p.field.splice(i, 1);
    for (const r of p.rituals) if (r.bound === e.key) r.bound = null;
    this.leaveEquip(e);
    for (const u of e.under) this.toDiscard(u);
    this.toDiscard(e.inst);
    p.defeats++;
    this.totalDefeats++;
    this.tf.turnDefeats++;
    this.roundDefeats++;
    this.log(`${d.name} foi derrotado (${cause}).`, e.owner);
    if (d.uniq === "fernando") {
      const other = p.hand.find((c) => this.def(c).uniq === "fernando");
      if (other) this.discardFromHand(e.owner, other);
    }
    if (!supp) {
      if (d.id === "dilma") await this.search(e.owner, (x) => ["roberta", "astro", "yunu"].includes(x.id), { title: "Vínculos familiares: busque Roberta, Astro ou Yunu" });
      if (d.id === "passageiro") await this.recoverToHand(e.owner, (c) => this.def(c).type === "equip", { max: 1, title: "Os pertences dos mortos: recupere um equipamento" });
    }
    if (this.cenId() === "ilha_ducie" && this.tf.turnDefeats === 1) await this.draw(e.owner, 1);
    if (this.roundDefeats === 1) {
      for (const pid of [this.active, this.opp(this.active)]) {
        for (const a of this.P(pid).field.filter((x) => x.inst.id === "assassino" && !this.isSuppressed(x))) {
          const canAcc = this.P(pid).rituals.some((r) => r.pr > 0);
          const canRec = this.P(pid).discard.some((c) => this.def(c).type === "mat" && this.def(c).vr <= 2);
          const opts = [];
          if (canAcc) opts.push({ id: "acc", label: "Acelerar um ritual aliado" });
          if (canRec) opts.push({ id: "rec", label: "Recuperar um material de até 2 VR" });
          if (!opts.length) continue;
          const [o] = await this.askOptions(pid, opts, { title: `Assassino da Ilha: uma morte por dia`, purpose: "assassino" });
          if (o?.id === "acc") { const [r] = await this.chooseRits(pid, "ally", { title: "Acelere um ritual aliado", purpose: "accel", filter: (x) => x.pr > 0 }); if (r) this.accel(r, 1); }
          else if (o?.id === "rec") await this.recoverMat(pid, (c) => this.def(c).vr <= 2, { max: 1, title: "Recupere um material de até 2 VR" });
        }
      }
    }
  }

  // ------------------------------------------------------------ rituais
  accel(r, n) {
    if (!r) return;
    const before = r.pr;
    r.pr = Math.max(0, r.pr - n);
    if (before !== r.pr) this.fx({ type: "accel", rk: r.key, n: before - r.pr });
  }
  protect(r) { if (r) { r.prot = true; this.fx({ type: "protect", rk: r.key }); } }
  reverendGuard(owner) {
    const p = this.P(owner);
    const rev = p.field.find((e) => e.inst.id === "reverendo" && !this.isSuppressed(e));
    if (!rev) return false;
    return p.field.filter((e) => e !== rev && this.affOf(e).includes("D")).length >= 2;
  }
  async interfere(r, kind, srcPid) {
    const owner = r.owner;
    if (!this.P(owner).rituals.includes(r)) return false;
    if (kind === "delay" && r.delayed) return false;
    const name = this.def(r.inst).name;
    const blocked = async (why) => { this.log(`${this.verb(kind)}r ${name} foi anulado: ${why}.`, owner); await this.fx({ type: "interfere", rk: r.key, kind, ok: false }); return false; };
    if (kind === "delay" && srcPid !== owner && !this.tf.revNull[owner] && this.reverendGuard(owner)) { this.tf.revNull[owner] = true; return blocked("Pregação do Reverendo"); }
    if (r.prot) { r.prot = false; return blocked("Proteção consumida"); }
    if (this.cenId() === "igreja" && !this.cen.flags.ig[owner]) { this.cen.flags.ig[owner] = true; return blocked("Igreja da Vigília"); }
    if (kind === "delay") {
      r.pr++;
      r.delayed = true;
      this.log(`${name} foi Atrasado (+1 PR).`, owner);
      await this.fx({ type: "interfere", rk: r.key, kind, ok: true });
      if (this.cenId() === "floresta") await this.damage(this.entryByKey(r.bound), 1, { pid: srcPid });
    } else if (kind === "corrupt") { r.corrupt++; this.log(`${name} foi Corrompido (+1 VR).`, owner); await this.fx({ type: "interfere", rk: r.key, kind, ok: true }); }
    else if (kind === "contam") { r.contam++; this.log(`${name} foi Contaminado (+1 Desgaste).`, owner); await this.fx({ type: "interfere", rk: r.key, kind, ok: true }); }
    else if (kind === "undo") this.removeRitual(r, true);
    return true;
  }
  removeRitual(r, toDiscard) {
    const p = this.P(r.owner);
    const i = p.rituals.indexOf(r);
    if (i < 0) return;
    p.rituals.splice(i, 1);
    if (toDiscard) { if (r.fromRoteiro) p.roteiro.push(r.inst); else p.discard.push(r.inst); }
  }

  // ------------------------------------------------------------ turno
  async playTurn() {
    this.t++;
    const pid = (this.first + this.t - 1) % 2;
    this.active = pid;
    this.tf = this.freshTurnFlags();
    if (pid === this.first) { this.roundDefeats = 0; this.roundStartT = this.t; }
    const p = this.P(pid);
    this.phase = "renewal";
    await this.fx({ type: "turn", pid, t: this.t });
    for (const e of p.field) e.exhausted = false;
    for (const r of p.rituals) r.pr = Math.max(0, r.pr - 1);
    if (this.cenId() === "acampamento") for (const e of [...p.field]) this.heal(e, 1);
    await this.flushPending();
    this.phase = "draw";
    if (this.cenId() === "sao_romao" && p.deck.length) await this.topArrange(pid, pid, 1, "topOrBottom");
    const malaE = p.field.find((e) => e.equip && e.equip.id === "mala" && e.malaCard && !this.isSuppressed(e));
    if (malaE) {
      if (!p.deck.length) {
        p.hand.push(malaE.malaCard); malaE.malaCard = null;
      } else {
        await this.showCards(pid, [p.deck[0]], "A Mala: a carta do topo");
        const hidden = await this.askYesNo(pid, `A Mala: comprar a carta oculta (${this.def(malaE.malaCard).name}) e guardar o topo no lugar?`, "mala", { inst: malaE.malaCard });
        if (hidden) {
          const top = p.deck.shift();
          p.hand.push(malaE.malaCard);
          malaE.malaCard = top;
          p.stats.cards++;
          await this.fx({ type: "draw", pid, n: 1 });
        } else await this.draw(pid, 1);
      }
    } else await this.draw(pid, 1);
    if (this.over) return;
    this.phase = "load";
    await this.loadMat(pid, 1, true);
    this.phase = "action";
    this.ap = 3;
    this.changed();
    let guard = 0;
    while (!this.over && !this.tf.ended && guard++ < 200) {
      const a = await this.ctrl[pid].getAction(this, pid);
      this.decisions++;
      await this.perform(pid, a);
      this.changed();
    }
    if (this.over) return;
    this.phase = "end";
    const extra = p.hand.length - 7;
    if (extra > 0) {
      const cs = await this.askCards(pid, p.hand, { title: `Descarte ${extra} carta${extra > 1 ? "s" : ""} (limite de 7 na mão)`, purpose: "discardLow", min: extra, max: extra });
      for (const c of cs) this.discardFromHand(pid, c);
    }
    for (const e of p.field) if (e.inst.id === "alexandra" && !this.isSuppressed(e)) e.gest = Math.min(3, e.gest + 1);
    for (const q of this.players) for (const e of q.field) if (e.suppUntil && this.t >= e.suppUntil) e.suppUntil = 0;
    if (pid !== this.first && this.cenId() === "ilha_ducie" && this.cen.since < this.roundStartT && this.roundDefeats === 0) {
      for (const q of [this.first, pid]) {
        const [e] = await this.chooseEntries(q, "ally", { title: "Ilha Ducie: uma rodada sem mortes. Escolha um Condutor seu para sofrer 1 de dano", purpose: "selfDamage", min: 1 });
        if (e) await this.damage(e, 1, {});
      }
    }
    this.changed();
  }

  // ------------------------------------------------------------ ações legais
  legal(pid) {
    if (this.over || this.phase !== "action" || pid !== this.active) return [];
    const p = this.P(pid), o = this.P(this.opp(pid)), tf = this.tf, A = [];
    const ap = this.ap;
    const push = (a) => { if (a.cost <= ap) A.push(a); };
    const freshOk = (e) => !e.exhausted && e.enteredT !== this.t;

    // mobilizar
    if (!tf.mobilized && p.field.length < 5) {
      for (const c of p.hand) {
        const d = this.def(c);
        if (d.type !== "cond" || d.mob !== 1) continue;
        if (d.uniq && p.field.some((e) => this.def(e.inst).uniq === d.uniq)) continue;
        const cred = !tf.credUsed && this.isHuman(d) && p.field.some((e) => this.hasEquip(e, "credencial"));
        push({ t: "mobilize", uid: c.uid, cost: cred ? 0 : 1, cred });
      }
    }
    if (!tf.mobilized && o.hand.length) for (const c of p.hand) if (c.id === "coruja") push({ t: "owl", uid: c.uid, cost: 1 });

    // preparar
    if (p.rituals.length < 3) {
      const seen = new Set();
      for (const c of [...p.hand, ...p.roteiro]) {
        const d = this.def(c);
        if (d.type !== "ritual" || this.isConcluded(pid, d.name)) continue;
        const fromRot = p.roteiro.includes(c);
        const sk = d.id + fromRot;
        if (seen.has(sk)) continue;
        seen.add(sk);
        for (const e of p.field) if (this.canConduct(e) && this.compatible(e, d) && !this.isBound(e)) push({ t: "prepare", uid: c.uid, key: e.key, cost: 1, roteiro: fromRot });
      }
    }
    for (const r of p.rituals) if (!r.bound) for (const e of p.field) if (this.canConduct(e) && this.compatible(e, this.def(r.inst)) && !this.isBound(e)) push({ t: "rebind", rk: r.key, key: e.key, cost: 1 });

    // equipar e retirar
    for (const c of p.hand) if (this.def(c).type === "equip") for (const e of p.field) push({ t: "equip", uid: c.uid, key: e.key, cost: 1 });
    for (const e of p.field) push({ t: "retire", key: e.key, cost: 1 });

    // ofensivas
    if (this.t > 1 && tf.offensive < 2) {
      for (const e of p.field) {
        if (!freshOk(e)) continue;
        for (const x of o.field) push({ t: "attack", key: e.key, target: x.key, cost: tf.attacks === 0 ? 1 : 2 });
        if (tf.sabotages < 1) {
          const free = this.cenId() === "palacio" && !tf.palSab && this.affOf(e).includes("C");
          for (const r of o.rituals) if (!r.delayed) push({ t: "sabotage", key: e.key, rk: r.key, cost: free ? 0 : 1 });
        }
      }
    }

    // habilidades
    for (const e of p.field) {
      const d = this.def(e.inst);
      if (d.active && !e.exhausted && !this.isSuppressed(e) && (!d.active.can || d.active.can(this, e))) push({ t: "ability", key: e.key, cost: 1 });
      const eq = e.equip && this.def(e.equip);
      if (eq?.active && !this.isSuppressed(e) && !(eq.active.once && tf.used[e.equip.uid]) && !(eq.active.exhaust && e.exhausted) && (!eq.active.can || eq.active.can(this, e))) push({ t: "equipAbility", key: e.key, cost: eq.active.ap ?? 1 });
      if (d.uniq === "fernando" && !tf.alt && !e.exhausted && !this.isSuppressed(e) && p.hand.some((c) => this.def(c).uniq === "fernando")) push({ t: "alt", key: e.key, cost: 1 });
    }
    if (p.field.some((e) => e.inst.id === "roberta") && p.field.some((e) => e.dmg > 0)) for (const m of p.mats) if (m.id === "acerolas") push({ t: "acerola", uid: m.uid, cost: 1 });

    // materiais
    if (p.matDeck.length) {
      const free = this.cenId() === "instalacoes" && !tf.instReorg;
      for (const m of p.mats) push({ t: "reorg", uid: m.uid, cost: free ? 0 : 1 });
      if (!tf.loaded && p.mats.length < 5) push({ t: "load", cost: 1 });
    }
    if (!tf.produced && p.field.some((e) => this.hasEquip(e, "ferramentas"))) {
      const seen = new Set();
      for (const m of p.discard) {
        const d = this.def(m);
        if (d.type !== "mat" || !(d.tags || []).includes("prep") || seen.has(d.id) || p.mats.length >= 5) continue;
        seen.add(d.id);
        if (new Set(p.mats.map((x) => this.def(x).name)).size >= 2 && this.maxPay(pid) >= d.vr) push({ t: "produce", uid: m.uid, cost: 1 });
      }
    }

    // cenário e intervenções
    if (this.t > 2 && !tf.cenPlaced) {
      const theirs = this.cen && this.cen.owner !== pid;
      for (const c of p.hand) if (this.def(c).type === "cen" && (!theirs || p.hand.length - 1 >= 2)) push({ t: "scenario", uid: c.uid, cost: 1 });
    }
    for (const c of p.hand) {
      const d = this.def(c);
      if (d.type === "interv" && (!d.can || d.can(this, pid, c))) push({ t: "interv", uid: c.uid, cost: d.ap });
    }
    const cid = this.cenId();
    if (cid === "palacio" && !tf.palSwap && p.hand.length) push({ t: "palswap", cost: 0 });
    if (cid === "sao_romao" && !tf.srProt && p.rituals.some((r) => !r.prot) && p.field.filter((e) => !e.exhausted && !this.isSuppressed(e) && this.affOf(e).includes("D")).length >= 2) push({ t: "srprot", cost: 0 });
    if (cid === "igreja" && !tf.igUsed && p.field.filter((e) => !e.exhausted).length >= 3) push({ t: "igreja", cost: 0 });

    // execução
    if (!tf.executed) {
      for (const r of p.rituals) {
        if (r.pr > 0) continue;
        const e = this.entryByKey(r.bound);
        if (!e || !this.canConduct(e) || !this.compatible(e, this.def(r.inst))) continue;
        for (let lvl = 0; lvl < 3; lvl++) if (this.canAfford(pid, r, lvl)) push({ t: "execute", rk: r.key, lvl, cost: 0 });
      }
      if (this.grandReady(pid)) push({ t: "grand", cost: 0 });
    }
    A.push({ t: "pass", cost: 0 });
    return A;
  }

  sameAction(a, b) {
    return a.t === b.t && a.uid === b.uid && a.key === b.key && a.target === b.target && a.rk === b.rk && a.lvl === b.lvl;
  }

  async perform(pid, a) {
    if (!a) a = { t: "pass" };
    if (a.t === "concede") return this.concede(pid);
    if (a.t === "timeout") { this.log(`O tempo de ${this.P(pid).name} acabou.`, pid); this.tf.ended = true; return; }
    const legal = this.legal(pid).find((x) => this.sameAction(x, a));
    if (!legal) { this.log(`Ação inválida ignorada (${a.t}).`, pid); return; }
    this.ap -= legal.cost;
    const p = this.P(pid);
    const inst = a.uid != null ? [...p.hand, ...p.roteiro, ...p.mats, ...p.discard].find((c) => c.uid === a.uid) : null;
    const e = a.key ? this.entryByKey(a.key) : null;
    const name = inst ? this.def(inst).name : e ? this.def(e.inst).name : "";
    switch (a.t) {
      case "pass": this.tf.ended = true; break;
      case "mobilize": {
        p.hand.splice(p.hand.indexOf(inst), 1);
        const ne = this.newEntry(inst, this.t);
        p.field.push(ne);
        this.tf.mobilized = true;
        if (legal.cred) this.tf.credUsed = true;
        this.log(`${p.name} mobiliza ${name}.`, pid);
        await this.fx({ type: "mobilize", key: ne.key });
        if (this.def(inst).onMobilize) await this.def(inst).onMobilize(this, ne);
        break;
      }
      case "owl": {
        this.discardFromHand(pid, inst);
        this.tf.mobilized = true;
        await this.showCards(pid, this.P(this.opp(pid)).hand, "Olhos em toda parte: mão adversária");
        break;
      }
      case "prepare": {
        const d = this.def(inst);
        const fromRot = p.roteiro.includes(inst);
        this.removeInst(inst);
        let pr = d.pr;
        if (this.cenId() === "floresta" && !this.tf.firstPrep) { pr--; this.tf.firstPrep = true; }
        if (d.aff.includes("D") && this.hasEquip(e, "biblia") && !this.tf.used.biblia) { pr--; this.tf.used.biblia = true; }
        const r = { key: "r" + inst.uid, inst, owner: pid, pr: Math.max(0, pr), bound: e.key, delayed: false, prot: false, corrupt: 0, contam: 0, fromRoteiro: fromRot, thorns: false };
        p.rituals.push(r);
        this.log(`${p.name} prepara ${d.name} (PR ${r.pr}) com ${this.def(e.inst).name}.`, pid);
        await this.fx({ type: "prepare", rk: r.key });
        break;
      }
      case "rebind": {
        const r = this.ritByKey(a.rk);
        r.bound = e.key;
        r.pr++;
        this.log(`${p.name} revincula ${this.def(r.inst).name} (+1 PR).`, pid);
        break;
      }
      case "equip": {
        p.hand.splice(p.hand.indexOf(inst), 1);
        if (e.equip) this.leaveEquip(e);
        e.equip = inst;
        this.log(`${p.name} equipa ${name} em ${this.def(e.inst).name}.`, pid);
        await this.fx({ type: "equip", key: e.key });
        if (this.def(inst).onEquip) await this.def(inst).onEquip(this, e);
        break;
      }
      case "retire": {
        p.field.splice(p.field.indexOf(e), 1);
        for (const r of p.rituals) if (r.bound === e.key) r.bound = null;
        this.leaveEquip(e);
        for (const u of e.under) this.toDiscard(u);
        this.toDiscard(e.inst);
        this.log(`${p.name} retira ${name} do campo.`, pid);
        break;
      }
      case "attack": {
        e.exhausted = true;
        this.tf.attacks++;
        this.tf.offensive++;
        let target = this.entryByKey(a.target);
        const op = this.opp(pid);
        const rub = this.P(op).field.find((x) => x.inst.id === "rubens" && x !== target && !this.isSuppressed(x) && x.rubensRound !== this.round);
        if (rub) {
          const yes = await this.askYesNo(op, `Delegado Rubens pode receber o ataque destinado a ${this.def(target.inst).name}. Interceptar?`, "intercept", { attacker: e.key, target: target.key, rubens: rub.key });
          if (yes) { rub.rubensRound = this.round; target = rub; this.log(`Delegado Rubens intercepta o ataque.`, op); }
        }
        const wasBound = this.isBound(target);
        let n = this.impOf(e, target);
        if (this.hasEquip(target, "colete") && n > 0) n = Math.max(1, n - 1);
        if (this.cenId() === "sao_romao" && !this.tf.firstAttack) n = Math.max(0, n - 1);
        this.tf.firstAttack = true;
        this.log(`${this.def(e.inst).name} ataca ${this.def(target.inst).name}: ${n} de dano.`, pid);
        await this.fx({ type: "attack", from: e.key, to: target.key, n });
        const killed = await this.damage(target, n, { pid, attack: true });
        if (killed && e.inst.id === "jc_besta" && !this.isSuppressed(e)) this.heal(e, 2);
        if (!killed && wasBound && this.cenId() === "intervencao" && !this.cen.flags.iv[pid]) { this.cen.flags.iv[pid] = true; this.suppress(target); }
        if (e.inst.id === "jc_bestial" && !this.isSuppressed(e)) await this.damage(e, 1, {});
        await this.flushPending();
        break;
      }
      case "sabotage": {
        const r = this.ritByKey(a.rk);
        if (legal.cost === 0 && this.cenId() === "palacio") this.tf.palSab = true;
        e.exhausted = true;
        this.tf.offensive++;
        this.tf.sabotages++;
        this.log(`${this.def(e.inst).name} sabota ${this.def(r.inst).name}.`, pid);
        await this.fx({ type: "sabotage", from: e.key, rk: r.key });
        if (r.thorns) { r.thorns = false; await this.damage(e, 2, { pid: r.owner }); }
        await this.interfere(r, "delay", pid);
        break;
      }
      case "ability": {
        e.exhausted = true;
        this.log(`${this.def(e.inst).name} usa a habilidade.`, pid);
        await this.fx({ type: "ability", key: e.key });
        await this.def(e.inst).active.run(this, e);
        await this.flushPending();
        break;
      }
      case "equipAbility": {
        const eq = e.equip, ed = this.def(eq);
        this.tf.used[eq.uid] = true;
        if (ed.active.exhaust) e.exhausted = true;
        this.log(`${p.name} usa ${ed.name}.`, pid);
        await this.fx({ type: "ability", key: e.key });
        if (ed.active.discard) this.leaveEquip(e);
        await ed.active.run(this, e);
        await this.flushPending();
        break;
      }
      case "alt": {
        this.tf.alt = true;
        const other = p.hand.find((c) => this.def(c).uniq === "fernando");
        p.hand.splice(p.hand.indexOf(other), 1);
        p.hand.push(e.inst);
        e.inst = other;
        const r = this.boundRitual(e);
        if (r && !this.compatible(e, this.def(r.inst))) r.bound = null;
        this.log(`Alternância de Consciência: agora ${this.def(other).name}.`, pid);
        await this.fx({ type: "transform", key: e.key });
        await this.damage(e, 1, {});
        break;
      }
      case "acerola": {
        this.discardMatInst(pid, inst);
        const [x] = await this.chooseEntries(pid, "ally", { title: "Acerolas: cure 1 de um aliado", purpose: "heal", amount: 1, filter: (y) => y.dmg > 0 });
        this.heal(x, 1);
        await this.flushPending();
        break;
      }
      case "reorg": {
        if (legal.cost === 0) this.tf.instReorg = true;
        this.discardMatInst(pid, inst);
        this.log(`${p.name} reorganiza: descarta ${name}.`, pid);
        await this.loadMat(pid, 1);
        break;
      }
      case "load": this.tf.loaded = true; await this.loadMat(pid, 1); break;
      case "produce": {
        this.tf.produced = true;
        const need = this.def(inst).vr;
        const paid = await this.askPay(pid, need, `Produção: pague ${need} VR com dois ou mais materiais distintos`, 2);
        for (const m of paid) this.discardMatInst(pid, m);
        p.discard.splice(p.discard.indexOf(inst), 1);
        p.mats.push(inst);
        this.log(`${p.name} produz ${name}.`, pid);
        break;
      }
      case "scenario": {
        if (this.cen && this.cen.owner !== pid) {
          const cs = await this.askCards(pid, p.hand.filter((c) => c !== inst), { title: "O cenário atual é do adversário: descarte duas outras cartas", purpose: "discardLow", min: 2, max: 2 });
          for (const c of cs) this.discardFromHand(pid, c);
        }
        if (this.cen) this.toDiscard(this.cen.inst);
        p.hand.splice(p.hand.indexOf(inst), 1);
        this.cen = { inst, owner: pid, since: this.t, flags: { iv: [false, false], ig: [false, false] } };
        this.tf.cenPlaced = true;
        this.log(`${p.name} muda o cenário para ${name}.`, pid);
        await this.fx({ type: "scenario", pid });
        break;
      }
      case "interv": {
        p.hand.splice(p.hand.indexOf(inst), 1);
        this.limbo = inst; // em resolução: fora da mão e ainda fora do descarte
        this.log(`${p.name} usa ${name}.`, pid);
        await this.fx({ type: "interv", pid, uid: inst.uid });
        await this.def(inst).run(this, pid, inst);
        await this.flushPending();
        this.limbo = null;
        p.discard.push(inst);
        break;
      }
      case "palswap": {
        this.tf.palSwap = true;
        const [c] = await this.askCards(pid, p.hand, { title: "Palácio do Planalto: descarte uma carta para comprar outra", purpose: "discardLow", min: 1 });
        if (c) { this.discardFromHand(pid, c); await this.draw(pid, 1); }
        break;
      }
      case "srprot": {
        this.tf.srProt = true;
        const [x] = await this.chooseEntries(pid, "ally", { title: "São Romão: exaura um Condutor de Devoção", purpose: "exhaustLeast", filter: (y) => !y.exhausted && !this.isSuppressed(y) && this.affOf(y).includes("D") });
        if (x) x.exhausted = true;
        const [r] = await this.chooseRits(pid, "ally", { title: "Proteja um ritual aliado", purpose: "protect", filter: (y) => !y.prot });
        this.protect(r);
        break;
      }
      case "igreja": {
        this.tf.igUsed = true;
        const [x] = await this.chooseEntries(pid, "ally", { title: "Igreja da Vigília: exaura um Condutor", purpose: "exhaustLeast", filter: (y) => !y.exhausted });
        if (x) x.exhausted = true;
        this.tf.igReduce = true;
        break;
      }
      case "execute": await this.execute(pid, this.ritByKey(a.rk), a.lvl); break;
      case "grand": {
        this.tf.executed = true;
        const g = this.def(p.grand);
        this.log(`${p.name} executa o Grande Ritual: ${g.name}.`, pid);
        await this.fx({ type: "grand", pid });
        this.over = true;
        this.winner = pid;
        this.reason = `${p.name} completou ${g.name}.`;
        this.tf.ended = true;
        break;
      }
    }
  }

  async askPay(pid, cost, title, minCards = 1) {
    const p = this.P(pid);
    const options = p.mats.map((m) => ({ id: "c" + m.uid, inst: m }));
    const ok = (ids) => {
      const ms = ids.map((id) => p.mats.find((m) => "c" + m.uid === id)).filter(Boolean);
      const names = new Set(ms.map((m) => this.def(m).name));
      return names.size === ms.length && ms.length >= minCards && ms.reduce((s, m) => s + this.def(m).vr, 0) >= cost;
    };
    const auto = bestPayment(this, pid, cost, minCards);
    let ids = await this.ask(pid, { kind: "pay", title, purpose: "pay", options, cost, minCards, min: 1, max: options.length, suggestion: auto.map((m) => "c" + m.uid) });
    if (!ok(ids)) ids = auto.map((m) => "c" + m.uid);
    return ids.map((id) => p.mats.find((m) => "c" + m.uid === id));
  }

  async execute(pid, r, lvl) {
    const p = this.P(pid);
    const d = this.def(r.inst);
    const e = this.entryByKey(r.bound);
    this.tf.executed = true;
    let cost = this.execCost(pid, r, lvl);
    if (this.tf.igReduce) this.tf.igReduce = false;
    const max = this.maxPay(pid);
    if (this.cenId() === "lago" && this.hpOf(e) > 2 && Math.max(1, cost) > 1) {
      const need = cost > max;
      if (need || (await this.askYesNo(pid, `Lago Central: ${this.def(e.inst).name} sofre 2 de dano para reduzir o custo em 1 VR?`, "lago"))) { await this.damage(e, 2, { wear: true }); cost--; }
    }
    if (this.def(e.inst).id === "lorde" && !this.isSuppressed(e) && p.hand.length && Math.max(1, cost) > 1) {
      const need = cost > max;
      const [c] = await this.askCards(pid, p.hand, { title: "Domínio do oculto: descarte uma carta para reduzir o custo em 1 VR", purpose: "discardLow", optional: !need, min: need ? 1 : 0 });
      if (c) { this.discardFromHand(pid, c); cost--; }
    }
    cost = Math.max(1, cost);
    const paid = await this.askPay(pid, cost, `${d.name} ${ROMAN[lvl]}: pague ${cost} VR com materiais de nomes distintos`);
    for (const m of paid) this.discardMatInst(pid, m);
    if (this.cenId() === "instalacoes" && p.mats.length && this.P(this.opp(pid)).rituals.some((x) => !x.delayed)) {
      const names = new Set(paid.map((m) => this.def(m).name));
      const [m] = await this.askCards(pid, p.mats.filter((x) => !names.has(this.def(x).name)), { title: "Instalações: consuma um material extra para Atrasar um ritual adversário?", purpose: "extraMat", optional: true });
      if (m) { this.discardMatInst(pid, m); await this.interfereOppPick(pid); }
    }
    this.log(`${p.name} executa ${d.name} ${ROMAN[lvl]}.`, pid);
    await this.fx({ type: "execute", pid, rk: r.key, lvl, id: d.id });
    const ctx = { pid, ritual: r, executor: e, def: d, lvl, paid };
    await d.fx[lvl](this, ctx);
    await this.flushPending();
    for (const m of paid) if (this.def(m).inRitual) await this.def(m).inRitual(this, ctx);
    await this.flushPending();
    let wear = WEAR[lvl] - (e ? this.rrOf(e) : 0) + r.contam;
    for (const m of paid) if (this.def(m).wear) wear += this.def(m).wear(ctx);
    wear = Math.max(1, wear);
    if (e && p.field.includes(e)) await this.damage(e, wear, { wear: true });
    this.removeRitual(r, false);
    p.concluded.push(r.inst);
    for (const x of [...p.rituals]) if (x.inst.id === r.inst.id) this.removeRitual(x, true);
    p.stats.rituals++;
    if (lvl === 2) p.stats.iii++;
    await this.fx({ type: "conclude", pid, id: d.id, lvl, count: p.concluded.length });
    if (lvl === 2 && this.cenId() === "palacio") for (const q of this.players) for (const x of [...q.field]) if (this.isBound(x)) await this.damage(x, 1, { pid });
    const jack = p.field.find((x) => x.inst.id === "jackson" && !this.isSuppressed(x));
    if (jack && this.P(this.opp(pid)).rituals.length) {
      const rs = await this.chooseRits(pid, "opp", { title: "O poder da palavra: Corrompa um ritual adversário?", purpose: "corrupt", optional: true });
      for (const x of rs) await this.interfere(x, "corrupt", pid);
    }
    const op = this.opp(pid), oP = this.P(op);
    const rod = oP.field.find((x) => x.inst.id === "rodrigo" && !this.isSuppressed(x));
    if (rod) await this.topArrange(op, op, this.hasEquip(rod, "camera") ? 5 : 3, "keepOneTop");
    else if (oP.field.some((x) => this.hasEquip(x, "camera"))) await this.topArrange(op, op, 1, "topOrBottom");
    await this.draw(pid, 1);
    this.tf.ended = true;
  }
  async interfereOppPick(pid) {
    const [r] = await this.chooseRits(pid, "opp", { title: "Atrase um ritual adversário", purpose: "delay", filter: (x) => !x.delayed });
    if (r) await this.interfere(r, "delay", pid);
  }

  // valores usados pela IA nas intervenções
  aiDelayValue(pid) {
    const rs = this.P(this.opp(pid)).rituals.filter((r) => !r.delayed && !r.prot);
    return rs.some((r) => r.pr <= 1) ? 16 : rs.length ? 6 : 0;
  }
  aiRitualNeed(pid) {
    const p = this.P(pid);
    const have = p.hand.filter((c) => this.def(c).type === "ritual" && !this.isConcluded(pid, this.def(c).name)).length;
    return have <= 1 ? 13 : 4;
  }
}

// Pagamento com menor desperdício (nomes distintos, soma >= custo).
export function bestPayment(g, pid, cost, minCards = 1) {
  const ms = g.P(pid).mats;
  let best = null, bestScore = Infinity;
  const n = ms.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    const pick = ms.filter((_, i) => mask & (1 << i));
    if (pick.length < minCards) continue;
    const names = new Set(pick.map((m) => g.def(m).name));
    if (names.size !== pick.length) continue;
    const sum = pick.reduce((s, m) => s + g.def(m).vr, 0);
    if (sum < cost) continue;
    const score = (sum - cost) * 10 + pick.length;
    if (score < bestScore) { bestScore = score; best = pick; }
  }
  return best || [];
}
