// Adversário controlado pela máquina: heurística gulosa com três níveis.
import { DEFS } from "./cards.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function cardValue(g, pid, inst) {
  const d = g.def(inst);
  const p = g.P(pid);
  switch (d.type) {
    case "cond":
      if (d.mob !== 1) return p.field.some((e) => g.def(e.inst).uniq === d.uniq) ? 12 : 3;
      return d.imp * 2 + d.int + (p.field.length < 3 ? 8 : 0);
    case "ritual": {
      if (g.isConcluded(pid, d.name)) return 0;
      const mand = g.def(p.grand).mandatory.includes(d.id);
      if (p.rituals.some((r) => r.inst.id === d.id)) return 5;
      return mand ? 30 : 14;
    }
    case "mat":
      return d.vr * 3 + (p.mats.some((m) => g.def(m).name === d.name) ? 0 : 4);
    case "equip": return 7;
    case "interv": return 6;
    case "cen": return 5;
    default: return 1;
  }
}

function threat(g, e) {
  const r = g.boundRitual(e);
  let v = g.impOf(e) * 2 + 2;
  if (r) v += 10 + (r.pr === 0 ? 15 : 0);
  return v;
}

function ritPriority(g, pid, r) {
  const mand = g.def(g.P(r.owner).grand).mandatory.includes(r.inst.id);
  return (mand ? 20 : 0) + (3 - Math.min(3, r.pr)) * 6;
}

function readyToExecute(g, e) {
  const r = g.boundRitual(e);
  return r && r.pr === 0;
}

function scoreAction(g, pid, a, level) {
  const p = g.P(pid), o = g.P(g.opp(pid));
  const grand = g.def(p.grand);
  const e = a.key ? g.entryByKey(a.key) : null;
  const inst = a.uid != null ? [...p.hand, ...p.roteiro, ...p.mats, ...p.discard].find((c) => c.uid === a.uid) : null;
  const d = inst ? g.def(inst) : null;
  const busy = e && readyToExecute(g, e) ? -60 : 0;
  switch (a.t) {
    case "mobilize": {
      let s = 18 + d.imp * 2 + d.int * 0.6;
      if (p.field.length <= 1) s += 20;
      if (grand.id === "grande_vigilia" && p.field.length < 4) s += 14;
      if (grand.id === "colapso_limiar" && d.aff.includes("C")) s += 8;
      if (d.aff.includes("N")) s -= 3;
      if (a.cost === 0) s += 3;
      return s;
    }
    case "owl": return 3;
    case "prepare": {
      if (p.rituals.some((r) => r.inst.id === d.id)) return -100;
      let s = 30 - d.pr * 4;
      if (grand.mandatory.includes(d.id)) s += 25;
      if (!a.roteiro) s += 2;
      s += g.hpOf(e) * 0.5;
      if (g.wearPreview({ bound: e.key, contam: 0 }, 1) >= g.hpOf(e)) s -= 6;
      return s;
    }
    case "rebind": return 22;
    case "equip": {
      let s = 9;
      if (d.imp) s += 5 + g.impOf(e);
      if (e.equip) s -= 10;
      if (d.onEquip) s += 4;
      if (d.id === "colete" && g.isBound(e)) s += 4;
      if (d.id === "credencial" && p.hand.some((c) => g.def(c).type === "cond" && g.def(c).mob === 1)) s += 3;
      return s;
    }
    case "retire": return -50;
    case "attack": {
      const t = g.entryByKey(a.target);
      let n = g.impOf(e, t);
      if (g.hasEquip(t, "colete") && n > 0) n = Math.max(1, n - 1);
      if (g.cenId() === "sao_romao" && !g.tf.firstAttack) n = Math.max(0, n - 1);
      if (n <= 0) return -100;
      const kill = n >= g.hpOf(t);
      let s = kill ? 40 + threat(g, t) : n * 5 + (g.isBound(t) ? 6 : 0);
      if (grand.id === "sete_mortes" && kill) s += 10;
      if (a.cost === 2) s -= 8;
      if (e.inst.id === "jc_bestial" && g.hpOf(e) <= 1) s -= 50;
      return s + busy;
    }
    case "sabotage": {
      const r = g.ritByKey(a.rk);
      let s = 14 + (r.pr <= 1 ? 12 : 0) + (g.def(o.grand).mandatory.includes(r.inst.id) ? 6 : 0);
      if (r.prot) s = 4;
      return s + busy - a.cost * 2;
    }
    case "ability": {
      const id = e.inst.id;
      const v = { cesar: o.hand.length > 2 ? 12 : 2, karina: 5, roberta: 14, reik_olhos: 6, fernando: 16, reverendo: g.hpOf(e) > 2 ? 12 : -10, douglas: 11 }[id] ?? 6;
      return v + busy;
    }
    case "equipAbility": {
      const id = e.equip.id;
      const v = { caderno: g.aiRitualNeed(pid), radio: p.field.length < 3 ? 9 : 3, kit: p.field.some((x) => x.dmg >= 3) ? 12 : 1, sino: 16, docs_jorn: g.aiRitualNeed(pid) - 2 }[id] ?? 4;
      return v + (g.def(e.equip).active.exhaust ? busy : 0);
    }
    case "alt": return 3;
    case "acerola": return p.field.some((x) => x.dmg >= 2) ? 6 : 1;
    case "reorg": {
      const name = d.name;
      const dup = p.mats.filter((m) => g.def(m).name === name).length > 1;
      return dup ? 9 - d.vr + (a.cost === 0 ? 4 : 0) : -5;
    }
    case "load": {
      const ready = p.rituals.filter((r) => r.pr <= 1);
      const short = ready.some((r) => g.maxPay(pid) < g.def(r.inst).costs[1]);
      return short ? 15 : 7;
    }
    case "produce": return 7;
    case "scenario": {
      if (!g.cen) return 15;
      if (g.cen.owner === pid) return -20;
      return 7;
    }
    case "interv": return d.ai ? d.ai(g, pid) : 6;
    case "palswap": return p.hand.some((c) => cardValue(g, pid, c) <= 1) ? 9 : -1;
    case "srprot": return p.rituals.some((r) => !r.prot && grand.mandatory.includes(r.inst.id)) ? 10 : 2;
    case "igreja": return p.rituals.some((r) => r.pr === 0) ? 6 : -5;
    default: return 0;
  }
}

function scoreExecute(g, pid, a) {
  const p = g.P(pid);
  const r = g.ritByKey(a.rk);
  const d = g.def(r.inst);
  const e = g.entryByKey(r.bound);
  let s = 50 + a.lvl * 14;
  if (g.def(p.grand).mandatory.includes(d.id)) s += 40;
  const wear = g.wearPreview(r, a.lvl);
  if (wear >= g.hpOf(e)) s -= g.def(p.grand).id === "sete_mortes" ? 0 : 25;
  return s;
}

export function aiController({ level = 1, delay = 0, rand = null } = {}) {
  const noise = [14, 4, 0][level];
  const R = (g) => (rand ? rand() : g.rand());
  return {
    kind: "ai",
    async getAction(g, pid) {
      if (delay) await sleep(delay);
      const acts = g.legal(pid);
      const grand = acts.find((a) => a.t === "grand");
      if (grand) return grand;
      let best = null, bs = level === 0 ? 4 : 0;
      for (const a of acts) {
        if (a.t === "pass" || a.t === "execute") continue;
        const s = scoreAction(g, pid, a, level) + (noise ? (R(g) - 0.5) * noise : 0) - a.cost * (g.ap <= 1 ? 0 : 1);
        if (s > bs) { bs = s; best = a; }
      }
      if (best && !(level === 0 && R(g) < 0.15)) return best;
      let ex = null, es = -Infinity;
      for (const a of acts) if (a.t === "execute") { const s = scoreExecute(g, pid, a); if (s > es) { es = s; ex = a; } }
      return ex || { t: "pass" };
    },
    async choose(g, pid, spec) {
      if (delay && spec.kind !== "view") await sleep(Math.min(delay, 350));
      return aiChoose(g, pid, spec);
    },
  };
}

export function aiChoose(g, pid, spec) {
  const { kind, purpose } = spec;
  if (kind === "view") return [];
  if (kind === "pay") return spec.suggestion;
  if (kind === "yesno") {
    switch (purpose) {
      case "intercept": { const r = g.entryByKey(spec.rubens), t = g.entryByKey(spec.target); return g.hpOf(r) > 3 && threat(g, t) > 8; }
      case "lago": return true;
      case "keepTop": return cardValue(g, pid, spec.inst) >= 6;
      case "mala": return cardValue(g, pid, spec.inst) >= 10;
      default: return true;
    }
  }
  if (kind === "option") {
    const ids = spec.options.map((o) => o.id);
    const pref = { firstPlayer: "first", carisma: "lorde", assassino: "acc" }[purpose];
    return [ids.includes(pref) ? pref : ids[0]];
  }
  const val = (o) => optionValue(g, pid, spec, o);
  const sorted = [...spec.options].sort((a, b) => val(b) - val(a));
  if (kind === "order") return sorted.map((o) => o.id);
  let n = spec.min;
  for (const o of sorted.slice(spec.min, spec.max)) if (val(o) > 0) n++;
  n = Math.max(spec.min, Math.min(spec.max, n));
  return sorted.slice(0, n).map((o) => o.id);
}

function optionValue(g, pid, spec, o) {
  const { purpose, amount } = spec;
  if (o.entry) {
    const e = o.entry;
    const mine = e.owner === pid;
    switch (purpose) {
      case "damage": return mine ? -50 : (amount >= g.hpOf(e) ? 40 + threat(g, e) : threat(g, e) + amount);
      case "suppress": return mine ? -50 : threat(g, e) + (g.isSuppressed(e) ? -20 : 0);
      case "heal": return mine ? Math.min(e.dmg, amount || 9) * 3 + (g.isBound(e) ? 2 : 0) : -50;
      case "buff": return g.impOf(e) + g.hpOf(e) * 0.3;
      case "sacrifice": return 30 - (g.def(e.inst).imp * 2 + g.hpOf(e)) - (g.isBound(e) ? 15 : 0);
      case "unsuppress": return g.isBound(e) ? 10 : 5;
      case "reactivate": return g.isBound(e) ? 10 : 4;
      case "exhaustLeast": return g.isBound(e) ? -10 : 10 - g.impOf(e);
      case "selfDamage": return g.hpOf(e);
      default: return 1;
    }
  }
  if (o.rit) {
    const r = o.rit;
    const mine = r.owner === pid;
    switch (purpose) {
      case "accel": return mine ? ritPriority(g, pid, r) + (r.pr === 1 ? 10 : 0) : -50;
      case "protect": return mine ? ritPriority(g, pid, r) + (r.prot ? -30 : 0) : -50;
      case "delay": case "corrupt": case "contam": case "undo": return mine ? -50 : ritPriority(g, pid, r) + (r.prot ? -15 : 0);
      default: return 1;
    }
  }
  if (o.inst) {
    const v = cardValue(g, pid, o.inst);
    const d = g.def(o.inst);
    switch (purpose) {
      case "discardLow": case "worstOwn": case "returnDiscard": return -v;
      case "discardMatLow": {
        const dup = g.P(pid).mats.filter((m) => g.def(m).name === d.name).length > 1;
        return -d.vr - (dup ? 0 : 5);
      }
      case "discardMatHigh": return g.P(pid).mats.filter((m) => g.def(m).name === d.name).length > 1 ? 10 - d.vr : -d.vr;
      case "oppMat": return d.vr;
      case "oppHandBest": case "bestOpp": return cardValue(g, g.opp(pid), o.inst);
      case "extraMat": return g.P(g.opp(pid)).rituals.some((r) => r.pr <= 1) ? 5 - d.vr : -1;
      case "recoverMat": return d.vr + 1;
      default: return v + 1;
    }
  }
  return 1;
}

export { DEFS };
