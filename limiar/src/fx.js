// Animações: movimento das cartas entre zonas (FLIP), números flutuantes,
// partículas, tremor e faixas de anúncio. Tudo respeita "reduzir movimento".

export const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let speed = 1;
export const setSpeed = (s) => { speed = s; };
export const ms = (n) => (speed === 0 ? 0 : n / speed);

// Guarda a posição de cada elemento com data-k antes de redesenhar.
export function snapshot(root) {
  const m = new Map();
  for (const el of root.querySelectorAll("[data-k]")) {
    const r = el.getBoundingClientRect();
    if (r.width) m.set(el.dataset.k, { r, html: el.outerHTML });
  }
  return m;
}

// Depois do redesenho: anima de onde cada elemento estava até onde está agora.
// Elementos novos entram a partir de `origin(key)` quando informado.
export function flip(root, before, { origin, exitTo } = {}) {
  if (reduced() || speed === 0) return;
  const seen = new Set();
  for (const el of root.querySelectorAll("[data-k]")) {
    const k = el.dataset.k;
    seen.add(k);
    const now = el.getBoundingClientRect();
    if (!now.width) continue;
    const old = before.get(k)?.r || origin?.(k);
    if (!old) {
      el.animate([{ opacity: 0, transform: "scale(.7)" }, { opacity: 1, transform: "none" }], { duration: ms(260), easing: "cubic-bezier(.2,.9,.3,1.2)" });
      continue;
    }
    const dx = old.left - now.left, dy = old.top - now.top;
    const sx = old.width / now.width, sy = old.height / now.height;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.02) continue;
    const dist = Math.hypot(dx, dy);
    el.animate(
      [{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transform: "none" }],
      { duration: ms(Math.min(520, 220 + dist * 0.35)), easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  }
  // quem saiu voa até o destino (descarte, baralho) e some
  for (const [k, { r, html }] of before) {
    if (seen.has(k)) continue;
    const dest = exitTo?.(k);
    const ghost = document.createElement("div");
    ghost.innerHTML = html;
    const g = ghost.firstElementChild;
    if (!g) continue;
    Object.assign(g.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", margin: 0, zIndex: 60, pointerEvents: "none" });
    document.body.appendChild(g);
    const to = dest ? `translate(${dest.left + dest.width / 2 - r.left - r.width / 2}px, ${dest.top + dest.height / 2 - r.top - r.height / 2}px) scale(.4) rotate(${dest.spin || 0}deg)` : "scale(.6)";
    const a = g.animate([{ transform: "none", opacity: 1 }, { transform: to, opacity: 0 }], { duration: ms(dest ? 480 : 300), easing: "cubic-bezier(.5,0,.6,1)" });
    a.onfinish = () => g.remove();
  }
}

export function floatText(el, text, cls = "") {
  if (!el) return;
  const r = el.getBoundingClientRect();
  const f = document.createElement("div");
  f.className = "floater " + cls;
  f.textContent = text;
  f.style.left = r.left + r.width / 2 + "px";
  f.style.top = r.top + r.height * 0.35 + "px";
  document.body.appendChild(f);
  const a = f.animate([{ transform: "translate(-50%, 0) scale(.6)", opacity: 0 }, { transform: "translate(-50%, -18px) scale(1.25)", opacity: 1, offset: 0.25 }, { transform: "translate(-50%, -54px) scale(1)", opacity: 0 }], { duration: ms(1000) || 1, easing: "cubic-bezier(.2,.8,.2,1)" });
  a.onfinish = () => f.remove();
}

export function pulse(el, cls, dur = 600) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), dur);
}

export function shake(el, power = 6) {
  if (!el || reduced()) return;
  el.animate(
    [0, 1, 2, 3, 4, 5].map((i) => ({ transform: i === 5 ? "none" : `translate(${(i % 2 ? -1 : 1) * power * (1 - i / 5)}px, ${(i % 3 - 1) * power * 0.4}px)` })),
    { duration: ms(320) },
  );
}

export function burst(x, y, { color = "#fff", n = 18, spread = 90, size = 6, life = 700 } = {}) {
  if (reduced()) return;
  for (let i = 0; i < n; i++) {
    const p = document.createElement("i");
    p.className = "spark";
    p.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px;background:${color}`;
    document.body.appendChild(p);
    const a = Math.random() * Math.PI * 2, d = spread * (0.4 + Math.random() * 0.8);
    const an = p.animate([{ transform: "translate(-50%,-50%) scale(1)", opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d}px)) scale(0)`, opacity: 0 }], { duration: ms(life * (0.6 + Math.random() * 0.6)) || 1, easing: "cubic-bezier(.1,.8,.3,1)" });
    an.onfinish = () => p.remove();
  }
}

export function ring(x, y, color = "#fff", size = 240) {
  if (reduced()) return;
  const r = document.createElement("i");
  r.className = "ring";
  r.style.cssText = `left:${x}px;top:${y}px;border-color:${color}`;
  document.body.appendChild(r);
  const a = r.animate([{ width: "10px", height: "10px", opacity: 0.9 }, { width: size + "px", height: size + "px", opacity: 0 }], { duration: ms(650) || 1, easing: "cubic-bezier(.1,.7,.3,1)" });
  a.onfinish = () => r.remove();
}

export function flash(color, opacity = 0.35) {
  if (reduced()) return;
  const f = document.createElement("div");
  f.className = "flash";
  f.style.background = color;
  document.body.appendChild(f);
  const a = f.animate([{ opacity }, { opacity: 0 }], { duration: ms(500) || 1 });
  a.onfinish = () => f.remove();
}

export async function banner(text, sub = "", cls = "") {
  const b = document.createElement("div");
  b.className = "banner " + cls;
  b.innerHTML = `<div class="bn-t">${text}</div>${sub ? `<div class="bn-s">${sub}</div>` : ""}`;
  document.body.appendChild(b);
  const d = ms(1100);
  if (d) {
    const a = b.animate([{ opacity: 0, transform: "translateY(-50%) scaleY(.2)" }, { opacity: 1, transform: "translateY(-50%) scaleY(1)", offset: 0.15 }, { opacity: 1, transform: "translateY(-50%) scaleY(1)", offset: 0.75 }, { opacity: 0, transform: "translateY(-50%) scaleY(.6)" }], { duration: d, easing: "ease-out" });
    await a.finished.catch(() => {});
  }
  b.remove();
}

export function center(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

// Linha de energia entre dois elementos (ataques, sabotagens).
export async function beam(a, b, color = "#fff") {
  if (!a || !b || reduced()) return;
  const p = center(a), q = center(b);
  const len = Math.hypot(q.x - p.x, q.y - p.y);
  const ang = Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI;
  const l = document.createElement("i");
  l.className = "beam";
  l.style.cssText = `left:${p.x}px;top:${p.y}px;width:${len}px;transform:rotate(${ang}deg);background:linear-gradient(90deg,transparent,${color})`;
  document.body.appendChild(l);
  const an = l.animate([{ clipPath: "inset(0 100% 0 0)", opacity: 1 }, { clipPath: "inset(0 0 0 0)", opacity: 1, offset: 0.5 }, { clipPath: "inset(0 0 0 100%)", opacity: 0 }], { duration: ms(380) || 1, easing: "ease-in" });
  await an.finished.catch(() => {});
  l.remove();
}

// Investida do atacante até o alvo.
export async function lunge(a, b) {
  if (!a || !b || reduced() || !speed) return;
  const p = center(a), q = center(b);
  const dx = (q.x - p.x) * 0.55, dy = (q.y - p.y) * 0.55;
  a.style.zIndex = 20;
  await a.animate([{ transform: "none" }, { transform: `translate(${dx * -0.08}px, ${dy * -0.08}px) scale(1.06)`, offset: 0.25 }, { transform: `translate(${dx}px, ${dy}px) scale(1.12)`, offset: 0.55 }, { transform: "none" }], { duration: ms(430), easing: "cubic-bezier(.5,0,.3,1)" }).finished.catch(() => {});
  a.style.zIndex = "";
}
