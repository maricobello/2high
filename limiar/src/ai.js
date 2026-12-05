// Máquina dos Três Altares: testa combinações de cartas e altares numa cópia da partida
// e escolhe a que deixa o tabuleiro melhor. Usa sorteio próprio (nunca o da partida).
import { DEFS } from "./cards.js";
import { TURNS } from "./engine.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function evaluate(g, pid) {
  const o = 1 - pid;
  const last = g.t >= TURNS;
  let v = 0;
  for (let i = 0; i < 3; i++) {
    const m = g.total(i, pid) - g.total(i, o);
    v += last ? Math.sign(m) * 20 + m * 0.05 : Math.tanh(m / 3) * 10 + m * 0.35;
    if (!last && g.capacity(i) - g.altars[i].sides[pid].length <= 0) v -= 1;
  }
  if (!last) v += g.P(pid).hand.length * 0.6 + g.P(pid).nextBonus * 1.8;
  return v;
}

function subsets(hand, energy) {
  const out = [];
  const n = hand.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    let cost = 0;
    const pick = [];
    for (let k = 0; k < n; k++) if (mask & (1 << k)) { cost += DEFS[hand[k].id].cost; pick.push(hand[k]); }
    if (cost <= energy) out.push({ pick, cost });
  }
  // gastar mais energia costuma ser melhor: testa primeiro
  return out.sort((a, b) => b.cost - a.cost);
}

function simulate(g, pid, plan, oppPlan) {
  const c = g.clone();
  const plans = [];
  plans[pid] = plan;
  plans[1 - pid] = oppPlan || [];
  c.resolve(plans);
  return evaluate(c, pid);
}

function assignments(g, pid, pick, oppPlan) {
  const k = pick.length;
  let best = null, bestV = -Infinity;
  if (k <= 4) {
    const total = 3 ** k;
    for (let code = 0; code < total; code++) {
      let x = code;
      const plan = pick.map((c) => { const a = x % 3; x = Math.floor(x / 3); return { uid: c.uid, a }; });
      const v = simulate(g, pid, plan, oppPlan);
      if (v > bestV) { bestV = v; best = plan; }
    }
    return { plan: best, v: bestV };
  }
  // muitas cartas: coloca uma por vez no melhor altar (mais caras primeiro)
  const plan = [];
  for (const c of [...pick].sort((a, b) => DEFS[b.id].cost - DEFS[a.id].cost)) {
    let ba = 0, bv = -Infinity;
    for (let a = 0; a < 3; a++) {
      const v = simulate(g, pid, [...plan, { uid: c.uid, a }], oppPlan);
      if (v > bv) { bv = v; ba = a; }
    }
    plan.push({ uid: c.uid, a: ba });
  }
  return { plan, v: simulate(g, pid, plan, oppPlan) };
}

export function bestPlan(g, pid, { noise = 0, rand = Math.random, budget = 2500 } = {}) {
  const hand = g.P(pid).hand;
  const subs = subsets(hand, g.energy(pid));
  let best = [], bestV = simulate(g, pid, [], null) + (rand() - 0.5) * noise;
  let spent = 0;
  for (const s of subs) {
    if (spent > budget) break;
    spent += s.pick.length <= 4 ? 3 ** s.pick.length : s.pick.length * 3;
    const r = assignments(g, pid, s.pick, null);
    const v = r.v + (rand() - 0.5) * noise;
    if (v > bestV) { bestV = v; best = r.plan; }
  }
  return best;
}

const LEVELS = { facil: { noise: 9, budget: 300 }, normal: { noise: 2.5, budget: 1500 }, dificil: { noise: 0, budget: 4000 } };

export function aiController({ level = "normal", delay = 0, rand = Math.random } = {}) {
  const cfg = LEVELS[level] || LEVELS.normal;
  return {
    async plan(g, pid) {
      const t0 = Date.now();
      const plan = bestPlan(g, pid, { ...cfg, rand });
      const wait = delay - (Date.now() - t0);
      if (wait > 0) await sleep(wait);
      return plan;
    },
  };
}
