// Arte das cartas: selos geométricos gerados a partir do nome de cada carta.
import { DEFS, AFF_NAME, TYPE_NAME, RARITY_NAME } from "./cards.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}
function prng(seed) {
  let a = seed;
  return () => ((a = Math.imul(a ^ (a >>> 15), a | 1) + 0x9e3779b9) >>> 0) / 4294967296;
}

const cache = new Map();
export function sigil(id) {
  if (cache.has(id)) return cache.get(id);
  const d = DEFS[id];
  const r = prng(hash(id));
  const c = 50, P = [];
  const poly = (n, rad, rot) => Array.from({ length: n }, (_, i) => {
    const a = rot + (i / n) * Math.PI * 2;
    return [c + Math.cos(a) * rad, c + Math.sin(a) * rad];
  });
  const path = (pts, close = true) => "M" + pts.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join("L") + (close ? "Z" : "");
  const type = d?.type || "cond";
  // moldura por tipo
  if (type === "ritual" || type === "grand") {
    P.push(`<path d="${path(poly(3, 46, -Math.PI / 2))}" class="s-frame"/>`);
    if (type === "grand") P.push(`<path d="${path(poly(3, 46, Math.PI / 2))}" class="s-frame"/>`);
  } else if (type === "equip") P.push(`<path d="${path(poly(4, 44, Math.PI / 4))}" class="s-frame"/>`);
  else if (type === "interv") P.push(`<path d="${path(poly(4, 46, 0))}" class="s-frame"/>`);
  else if (type === "mat") P.push(`<path d="${path(poly(6, 45, Math.PI / 6))}" class="s-frame"/>`);
  else if (type === "cen") P.push(`<circle cx="50" cy="50" r="46" class="s-frame"/><circle cx="50" cy="50" r="38" class="s-thin"/>`);
  else P.push(`<circle cx="50" cy="50" r="45" class="s-frame"/>`);
  // estrela interna
  const n = 3 + Math.floor(r() * 5);
  const step = n % 2 ? 2 : 1;
  const rot = r() * Math.PI;
  const pts = poly(n, 22 + r() * 14, rot);
  const star = [];
  for (let i = 0; i < n; i++) star.push(pts[(i * step) % n]);
  P.push(`<path d="${path(star)}" class="s-main"/>`);
  // raios
  const rays = 2 + Math.floor(r() * 4);
  for (let i = 0; i < rays; i++) {
    const a = r() * Math.PI * 2;
    const r1 = 8 + r() * 10, r2 = 30 + r() * 14;
    P.push(`<line x1="${(c + Math.cos(a) * r1).toFixed(1)}" y1="${(c + Math.sin(a) * r1).toFixed(1)}" x2="${(c + Math.cos(a) * r2).toFixed(1)}" y2="${(c + Math.sin(a) * r2).toFixed(1)}" class="s-thin"/>`);
  }
  // arco e pontos
  const a0 = r() * Math.PI * 2, a1 = a0 + 1 + r() * 2.5, ar = 14 + r() * 8;
  P.push(`<path d="M${(c + Math.cos(a0) * ar).toFixed(1)} ${(c + Math.sin(a0) * ar).toFixed(1)} A${ar.toFixed(1)} ${ar.toFixed(1)} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${(c + Math.cos(a1) * ar).toFixed(1)} ${(c + Math.sin(a1) * ar).toFixed(1)}" class="s-thin"/>`);
  for (const p of pts) if (r() < 0.6) P.push(`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${(1.5 + r() * 2).toFixed(1)}" class="s-dot"/>`);
  P.push(`<circle cx="50" cy="50" r="${(2 + r() * 4).toFixed(1)}" class="s-dot"/>`);
  const svg = `<svg viewBox="0 0 100 100" class="sigil" aria-hidden="true">${P.join("")}</svg>`;
  cache.set(id, svg);
  return svg;
}

export function monogram(d) {
  const skip = new Set(["da", "de", "do", "das", "dos", "o", "a", "e"]);
  const w = d.name.split(/\s+/).filter((x) => !skip.has(x.toLowerCase()));
  return (w[0]?.[0] || "") + (w.length > 1 ? w[w.length - 1][0] : w[0]?.[1] || "");
}

export const affClass = (d) => "a-" + (d.aff ? (d.aff.find((a) => a !== "N") || "N") : d.type === "mat" ? "M" : "X");
const affLabel = (d) => (d.aff || []).map((a) => `<i class="aff aff-${a}" title="${AFF_NAME[a]}">${a === "K" ? "K" : a}</i>`).join("");

// Texto de regras com termos-chave destacados.
const KEYS = ["Suprima", "Suprime", "Supressão", "Atrase", "Atrasar", "Corrompa", "Contamine", "Proteja", "Acelere", "Desfaça", "Busque", "busque", "Recupere", "recupere", "Mob", "Manifestação", "Alternância"];
const keyRe = new RegExp(`\\b(${KEYS.join("|")})\\b`, "g");
export const ruleText = (t) => esc(t).replace(keyRe, "<b>$1</b>");

// Carta completa (mão, inspeção, coleção, pacotes).
export function cardHTML(id, { size = "m", key, extra = "", rarity = true, foil = false, count, owned, attrs = "" } = {}) {
  const d = DEFS[id];
  if (!d) return "";
  const cls = ["card", `t-${d.type}`, affClass(d), `sz-${size}`, rarity && d.rarity ? `r-${d.rarity}` : "", foil ? "foil" : "", extra].join(" ");
  const top =
    d.type === "cond" ? `<span class="cf-cost" title="Mobilização">${d.mob === "esp" ? "✦" : d.mob}</span>`
    : d.type === "ritual" ? `<span class="cf-cost" title="Preparação">PR ${d.pr}</span>`
    : d.type === "interv" ? `<span class="cf-cost" title="Custo em AP">${d.ap} AP</span>`
    : d.type === "mat" ? `<span class="cf-cost cf-vr" title="Valor Ritualístico">${d.vr}</span>`
    : "";
  const stats = d.type === "cond"
    ? `<div class="cf-stats"><span class="st-imp" title="Impacto">${d.imp}</span><span class="st-int" title="Integridade">${d.int}</span>${d.rr ? `<span class="st-rr" title="Resistência Ritualística">${d.rr}</span>` : ""}</div>`
    : "";
  let body = "";
  if (size === "l") {
    if (d.type === "ritual") {
      body = `<div class="cf-levels">${d.texts.map((t, i) => `<div class="lv"><span class="lv-n">${["I", "II", "III"][i]}</span><span class="lv-c">${d.costs[i]} VR</span><span class="lv-t">${ruleText(t)}</span></div>`).join("")}</div>`;
    } else if (d.type === "grand") {
      body = `<div class="cf-text">${d.mandatory.map((m) => esc(DEFS[m].name)).join(", ")} concluídos. ${ruleText(d.text)} Executor de ${AFF_NAME[d.aff[0]]}.</div>`;
    } else if (d.text) body = `<div class="cf-text">${ruleText(d.text)}</div>`;
  }
  const meta = size === "l" ? `<div class="cf-meta">${TYPE_NAME[d.type]}${d.rarity ? ` · <span class="rar rar-${d.rarity}">${RARITY_NAME[d.rarity]}</span>` : ""}</div>` : "";
  const cnt = count != null ? `<span class="cf-count${owned === 0 ? " zero" : ""}">${count}</span>` : "";
  return `<div class="${cls}" ${key ? `data-k="${key}"` : ""} ${attrs}>
    <div class="cf-top">${top}<span class="cf-affs">${affLabel(d)}</span></div>
    <div class="cf-art">${sigil(id)}${d.type === "cond" ? `<span class="cf-mono">${esc(monogram(d))}</span>` : d.type === "mat" ? `<span class="cf-mono cf-big">${d.vr}</span>` : ""}</div>
    <div class="cf-name">${esc(d.name)}</div>${d.sub ? `<div class="cf-sub">${esc(d.sub)}</div>` : ""}
    ${body}${stats}${meta}${cnt}
  </div>`;
}

export function cardBack(key, extra = "") {
  return `<div class="card back ${extra}" ${key ? `data-k="${key}"` : ""}><svg viewBox="0 0 100 100" class="back-tri"><path d="M50 12 L88 80 L12 80 Z"/><path d="M50 12 L54 66 L12 80"/></svg></div>`;
}

export const LOGO = `<svg viewBox="0 0 100 100" class="logo-tri" aria-hidden="true"><path class="lt-a" d="M50 8 L92 86 L8 86 Z"/><path class="lt-b" d="M50 8 L55 66 L8 86"/></svg>`;

// Triângulo de Ruptura: cada ritual concluído abre uma fissura.
const CRACKS = [
  "M50 14 L47 30 L52 40",
  "M30 60 L40 56 L44 64",
  "M70 60 L62 54 L64 46",
  "M50 80 L52 70 L46 62",
  "M38 42 L46 48 L44 54",
  "M62 72 L56 66 L58 58",
  "M24 76 L34 70 L32 64",
];
export function rupturaSVG(n, goal, cls = "") {
  const cracks = CRACKS.slice(0, goal).map((d, i) => `<path d="${d}" class="crack ${i < n ? "on" : ""}" pathLength="1"/>`).join("");
  return `<svg viewBox="0 0 100 100" class="ruptura ${cls}" aria-hidden="true"><path d="M50 8 L92 86 L8 86 Z" class="rp-tri"/>${cracks}</svg>`;
}
