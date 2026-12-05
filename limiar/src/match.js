// Tela da partida dos Três Altares: mão, três altares, energia e a revelação animada.
import { DEFS, ALTAR, SEITAS } from "./cards.js";
import { TURNS } from "./engine.js";
import { cardHTML, portrait, altarArt, esc, affClass } from "./art.js";
import * as F from "./fx.js";
import { sfx, buzz, isMuted, setMuted, isMusicOn, setMusicOn, music, unlockAudio } from "./audio.js";

const TUT_KEY = "limiar.tut3";

export class MatchUI {
  constructor(root, { me = 0, timer = 0, onExit, labels = {}, tutorial = true }) {
    this.root = root;
    this.me = me;
    this.timerSecs = timer;
    this.onExit = onExit;
    this.labels = labels;
    this.tutorial = tutorial && !localStorage.getItem(TUT_KEY);
    this.pending = [];
    this.sel = null;
    this.info = null;
    this.planRes = null;
    this.view = null;
    this.oppStatus = "";
    this.fast = false;
    this.knownHand = new Set();
    this.deadline = 0;
    this.lastTick = -1;
  }

  attach(g) {
    this.g = g;
    g.onChange = () => { if (!this.view) this.render(); };
    g.fxHook = (ev) => this.onFx(ev);
    this.root.innerHTML = `<div class="mt" id="mt"></div><div class="sheet" id="sheet" hidden></div>`;
    music.mood = "battle";
    this.el = this.root.querySelector("#mt");
    this.sheet = this.root.querySelector("#sheet");
    this.root.addEventListener("click", (e) => this.onClick(e));
    this.tick = setInterval(() => this.updateTimer(), 250);
    this.render();
  }
  destroy() { clearInterval(this.tick); this.planRes = null; }
  catchUp() { if (this.fast) { this.fast = false; F.setSpeed(1); this.render(); } }
  setOppStatus(s) { this.oppStatus = s; this.renderTop(); }
  controller() { return { plan: (g, pid) => this.plan(g, pid) }; }

  // ------------------------------------------------------------ escolha do turno
  async plan(g, pid) {
    if (this.tutorial && g.t === 1) await this.coach();
    this.pending = [];
    this.sel = null;
    this.info = null;
    this.deadline = this.timerSecs ? Date.now() + this.timerSecs * 1000 : 0;
    return new Promise((res) => {
      this.planRes = res;
      this.render();
    });
  }
  submit() {
    if (!this.planRes) return;
    const res = this.planRes;
    this.planRes = null;
    this.deadline = 0;
    const plays = this.pending.map((p) => ({ uid: p.uid, a: p.a }));
    sfx.place();
    buzz(20);
    this.sel = null;
    this.render();
    res(plays);
  }
  energyLeft() {
    const g = this.g;
    return g.energy(this.me) - this.pending.reduce((s, p) => s + (DEFS[this.handCard(p.uid)?.id]?.cost || 0), 0);
  }
  handCard(uid) { return this.g.P(this.me).hand.find((c) => c.uid === uid); }
  pendingAt(a) { return this.pending.filter((p) => p.a === a).length; }
  canDrop(a) {
    if (!this.sel || !this.planRes) return false;
    return this.g.canPlace(a, this.me, this.pendingAt(a));
  }

  onClick(e) {
    unlockAudio();
    const t = e.target.closest("[data-hc],[data-alt],[data-pend],[data-u],[data-act]");
    if (!t) return;
    const g = this.g;
    if (t.dataset.act) return this.act(t.dataset.act, t);
    if (t.dataset.hc) {
      const uid = +t.dataset.hc;
      const c = this.handCard(uid);
      if (!c) return;
      this.info = { id: c.id };
      if (!this.planRes) { this.render(); return; }
      if (this.sel === uid) { this.sel = null; sfx.tap(); return this.render(); }
      if (DEFS[c.id].cost > this.energyLeft()) {
        this.sel = null;
        this.render();
        this.flashInfo(`Falta energia: ${DEFS[c.id].name} custa ${DEFS[c.id].cost} e você tem ${this.energyLeft()}.`);
        F.shake(t, 4);
        return;
      }
      this.sel = uid;
      sfx.card();
      return this.render();
    }
    if (t.dataset.pend) {
      const uid = +t.dataset.pend;
      this.pending = this.pending.filter((p) => p.uid !== uid);
      this.sel = null;
      sfx.tap();
      return this.render();
    }
    if (t.dataset.alt != null && this.sel) {
      const a = +t.dataset.alt;
      if (!this.canDrop(a)) {
        this.flashInfo(g.closed(a) ? "Este altar está fechado." : "Não cabe mais ninguém do seu lado neste altar.");
        return;
      }
      const from = this.el.querySelector(`[data-hc="${this.sel}"] .card`)?.getBoundingClientRect();
      this.pending.push({ uid: this.sel, a });
      this.sel = null;
      sfx.whoosh();
      setTimeout(() => sfx.place(), 160);
      buzz(10);
      this.render();
      const el = this.el.querySelector(`[data-pend="${this.pending[this.pending.length - 1].uid}"]`);
      if (el && !F.reduced()) {
        const to = el.getBoundingClientRect();
        const anim = from ? [{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}) rotate(-6deg)`, opacity: 1 }, { transform: "translate(0,-8px) scale(1.12)", offset: 0.75 }, { transform: "none" }] : [{ transform: "translateY(30px) scale(.7)", opacity: 0 }, { transform: "none", opacity: 1 }];
        el.style.zIndex = 5;
        el.animate(anim, { duration: 260, easing: "cubic-bezier(.3,.8,.3,1)" }).onfinish = () => { el.style.zIndex = ""; F.pulse(el.closest(".alt"), "drop", 400); };
      }
      return;
    }
    if (t.dataset.u) {
      const u = this.findUnit(+t.dataset.u);
      if (u) { this.info = { id: u.id, p: u.p, owner: u.owner }; sfx.tap(); this.renderInfo(); }
      return;
    }
    if (t.dataset.alt != null) {
      const a = +t.dataset.alt;
      this.info = { altar: g.altars[a].id };
      this.renderInfo();
    }
  }
  findUnit(uid) {
    const snap = this.view || this.g.snap();
    for (const sides of snap.alt) for (let pid = 0; pid < 2; pid++) { const u = sides[pid].find((x) => x.uid === uid); if (u) return { ...u, owner: pid }; }
    return null;
  }

  act(a) {
    if (a === "go") return this.submit();
    if (a === "menu") return this.openSheet();
    if (a === "close") { this.sheet.hidden = true; return; }
    if (a === "sound") { setMuted(!isMuted()); this.openSheet(); return; }
    if (a === "music") { setMusicOn(!isMusicOn()); this.openSheet(); return; }
    if (a === "concede") { this.sheet.hidden = true; this.onExit?.("concede"); return; }
    if (a === "help") { this.sheet.hidden = true; this.coach(true); return; }
    if (a === "clear") { this.pending = []; this.sel = null; sfx.tap(); this.render(); }
  }

  // ------------------------------------------------------------ desenho
  render() {
    if (!this.g) return;
    const g = this.g, me = this.me, op = 1 - me;
    if (!this.el.firstChild) {
      this.el.innerHTML = `<header class="mt-top" id="mtop"></header><section class="alts" id="alts"></section><div class="mt-info" id="minfo" aria-live="polite"></div><div class="mt-hand" id="mhand"></div><footer class="mt-bar" id="mbar"></footer>`;
    }
    this.renderTop();
    this.renderAltars(this.view || g.snap());
    this.renderInfo();
    this.renderHand();
    this.renderBar();
  }
  renderTop() {
    const g = this.g, op = 1 - this.me;
    const el = this.el.querySelector("#mtop");
    if (!el) return;
    const st = this.view ? "" : this.oppStatus === "ready" ? `<i class="ok">pronto</i>` : this.oppStatus === "thinking" ? `<i>escolhendo…</i>` : "";
    el.innerHTML = `<div class="mt-opp"><b>${esc(g.P(op).name)}</b><small>${g.P(op).hand.length} na mão ${st}</small></div>
      <div class="mt-turn"><small>Turno</small><b>${Math.max(1, g.t)}</b><small>de ${TURNS}</small></div>
      <button class="mt-menu" data-act="menu" aria-label="Menu"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>`;
  }
  renderAltars(snap) {
    const g = this.g, me = this.me, op = 1 - me;
    const box = this.el.querySelector("#alts");
    box.innerHTML = g.altars.map((A, i) => {
      const al = ALTAR[A.id];
      const [tm, to] = [snap.tot[i][me], snap.tot[i][op]];
      const lead = tm > to ? "win" : to > tm ? "lose" : "tie";
      const can = this.canDrop(i);
      const pend = this.pending.filter((p) => p.a === i);
      const closed = g.closed(i);
      const cap = g.capacity(i);
      const mineUnits = snap.alt[i][me].map((u) => this.unitHTML(u, me)).join("") + pend.map((p) => this.pendHTML(p)).join("");
      const slotsLeft = Math.max(0, cap - snap.alt[i][me].length - pend.length);
      const ghosts = can ? `<span class="slot-ghost">+</span>` : "";
      return `<div class="alt ${lead} ${can ? "can" : ""} ${this.sel && !can ? "no" : ""} ${closed ? "closed" : ""}" data-alt="${i}">
        <div class="side opp">${snap.alt[i][op].map((u) => this.unitHTML(u, op)).join("")}</div>
        <div class="plate" data-alt="${i}">
          ${altarArt(al)}
          <b class="sc sc-o">${to}</b>
          <span class="pl-t"><b>${esc(al.name)}</b><small>${esc(closed ? "Fechado" : al.text)}</small></span>
          <b class="sc sc-m">${tm}</b>
        </div>
        <div class="side me" data-alt="${i}">${mineUnits}${slotsLeft ? ghosts : ""}</div>
      </div>`;
    }).join("");
    this.shown = snap.tot.map((t) => t.slice());
  }
  unitHTML(u, owner) {
    const d = DEFS[u.id];
    const pc = u.p > d.pow ? "up" : u.p < d.pow ? "down" : "";
    return `<button class="unit ${affClass(d)} ${owner === this.me ? "mine" : "theirs"}" data-u="${u.uid}" aria-label="${esc(d.name)}, força ${u.p}">${portrait(d, false)}<b class="u-p ${pc}">${u.p}</b></button>`;
  }
  pendHTML(p) {
    const c = this.handCard(p.uid);
    if (!c) return "";
    const d = DEFS[c.id];
    return `<button class="unit pend ${affClass(d)}" data-pend="${p.uid}" aria-label="Tirar ${esc(d.name)}">${portrait(d, false)}<b class="u-p">${d.pow}</b><i class="u-x">✕</i></button>`;
  }
  renderHand() {
    const g = this.g;
    const el = this.el.querySelector("#mhand");
    const pendSet = new Set(this.pending.map((p) => p.uid));
    const left = this.energyLeft();
    const hand = g.P(this.me).hand.filter((c) => !pendSet.has(c.uid));
    el.style.setProperty("--n", Math.max(4, hand.length));
    el.innerHTML = hand.map((c) => {
      const d = DEFS[c.id];
      const fresh = !this.knownHand.has(c.uid);
      return `<button class="hc ${this.sel === c.uid ? "sel" : ""} ${this.planRes && d.cost > left ? "cant" : ""} ${fresh ? "fresh" : ""}" data-hc="${c.uid}">${cardHTML(c.id, { size: "s", lazy: false })}</button>`;
    }).join("") || `<p class="mt-empty">Mão vazia</p>`;
    if (!this.fast && !F.reduced()) el.querySelectorAll(".hc.fresh").forEach((b, i) => b.animate([{ transform: "translateY(60px) rotate(8deg)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 360, delay: i * 70, easing: "cubic-bezier(.2,.9,.3,1.15)", fill: "backwards" }));
    for (const c of g.P(this.me).hand) this.knownHand.add(c.uid);
  }
  renderBar() {
    const g = this.g;
    const el = this.el.querySelector("#mbar");
    const left = this.energyLeft(), tot = g.energy(this.me);
    const waiting = !this.planRes && !this.view && !g.over;
    const pips = Array.from({ length: Math.max(tot, 1) }, (_, i) => `<i class="${i < left ? "on" : ""}"></i>`).join("");
    el.innerHTML = `<div class="nrg" id="nrg"><b>${left}</b><span><small>energia</small><span class="pips">${pips}</span></span></div>
      ${this.pending.length && this.planRes ? `<button class="btn ghost sm" data-act="clear">Desfazer</button>` : ""}
      <button class="btn primary go ${this.planRes ? "" : "off"}" data-act="go" ${this.planRes ? "" : "disabled"}>${this.planRes ? `Revelar<span id="tmr"></span>` : this.view ? "Revelando…" : waiting ? "Esperando…" : "Revelar"}</button>`;
    this.updateTimer(true);
  }
  hint() {
    const g = this.g;
    if (this.view) return "";
    if (!this.planRes) return this.oppStatus === "thinking" ? `Jogadas enviadas. Esperando ${esc(g.P(1 - this.me).name)}.` : "";
    if (this.sel) return "Agora toque num altar para colocar a carta do seu lado.";
    const left = this.energyLeft();
    const hand = g.P(this.me).hand.filter((c) => !this.pending.some((p) => p.uid === c.uid));
    const any = hand.some((c) => DEFS[c.id].cost <= left);
    if (this.pending.length && !any) return "Pronto. Toque em Revelar: as cartas dos dois lados viram ao mesmo tempo.";
    if (g.t === TURNS) return "Último turno! No fim, quem tiver mais força em 2 dos 3 altares vence.";
    return this.pending.length ? "Coloque mais cartas ou toque em Revelar." : `Turno ${g.t}: você tem ${left} de energia. Toque numa carta da mão.`;
  }
  renderInfo(extra) {
    const el = this.el.querySelector("#minfo");
    if (!el) return;
    const i = this.info;
    if (extra) { el.innerHTML = `<p class="mi-flash">${extra}</p>`; return; }
    if (i?.id) {
      const d = DEFS[i.id];
      const pw = i.p != null && i.p !== d.pow ? ` <em class="${i.p > d.pow ? "up" : "down"}">agora ${i.p}</em>` : "";
      el.innerHTML = `<p class="mi-card ${affClass(d)}"><b>${esc(d.name)}</b><span class="mi-st">${d.token ? "" : `custo ${d.cost} · `}força ${d.pow}${pw}</span><span class="mi-tx">${esc(d.text || "Sem habilidade.")}</span></p>`;
      return;
    }
    if (i?.altar) {
      const a = ALTAR[i.altar];
      el.innerHTML = `<p class="mi-card"><b>${esc(a.name)}</b><span class="mi-tx">${esc(a.text)}</span></p>`;
      return;
    }
    el.innerHTML = `<p class="mi-hint">${this.hint()}</p>`;
  }
  flashInfo(txt) {
    this.renderInfo(esc(txt));
    clearTimeout(this.fi);
    this.fi = setTimeout(() => this.renderInfo(), 2200);
  }
  updateTimer(force) {
    if (!this.deadline || !this.planRes) return;
    const left = Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000));
    const el = this.el.querySelector("#tmr");
    if (el) el.textContent = left <= 20 ? ` · ${left}s` : "";
    this.el.querySelector(".btn.go")?.classList.toggle("hurry", left <= 10);
    if (left <= 5 && left !== this.lastTick && left > 0) { this.lastTick = left; sfx.tick(); }
    if (left <= 0) this.submit();
  }

  // ------------------------------------------------------------ menu e tutorial
  openSheet() {
    this.sheet.hidden = false;
    this.sheet.innerHTML = `<div class="sh-in">
      <h3>Partida</h3>
      <p class="sh-l">${esc(this.labels.menu || "")}</p>
      <div class="sh-acts">
        <button class="btn" data-act="help">Como jogar</button>
        <button class="btn" data-act="sound">${isMuted() ? "Ligar efeitos sonoros" : "Desligar efeitos sonoros"}</button>
        <button class="btn" data-act="music">${isMusicOn() ? "Desligar música" : "Ligar música"}</button>
        <button class="btn danger" data-act="concede">Conceder</button>
        <button class="btn primary" data-act="close">Voltar ao jogo</button>
      </div></div>`;
  }
  coach(force = false) {
    const steps = [
      ["Ganhe 2 de 3 altares", "A partida tem 6 turnos. No fim, quem tiver mais força em pelo menos 2 dos 3 altares vence.", "alts"],
      ["Escolha e coloque", "Toque numa carta da mão e depois num altar. O número no canto de cima é o custo; o de baixo é a força.", "mhand"],
      ["Energia cresce", "Turno 1 = 1 de energia, turno 2 = 2, e assim por diante. Guarde as cartas fortes para o fim.", "mbar"],
      ["Revelem juntos", "Toque em Revelar. Vocês dois escolhem em segredo e as cartas viram ao mesmo tempo. Algumas têm efeitos ao virar.", "mbar"],
    ];
    return new Promise((res) => {
      let i = 0;
      const ov = document.createElement("div");
      ov.className = "coach";
      this.root.appendChild(ov);
      const show = () => {
        const [t, x, target] = steps[i];
        this.el.querySelectorAll(".coach-on").forEach((e) => e.classList.remove("coach-on"));
        this.el.querySelector("#" + target)?.classList.add("coach-on");
        ov.classList.toggle("low", target === "alts");
        ov.innerHTML = `<div class="co-in"><span class="co-n">${i + 1}/${steps.length}</span><h3>${t}</h3><p>${x}</p>
          <div class="co-acts">${i ? `<button class="btn ghost sm" data-co="skip">Pular</button>` : ""}<button class="btn primary" data-co="next">${i === steps.length - 1 ? "Jogar" : "Próximo"}</button></div></div>`;
        if (!F.reduced()) ov.firstElementChild.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 200 });
      };
      ov.addEventListener("click", (e) => {
        const b = e.target.closest("[data-co]");
        if (!b) return;
        sfx.tap();
        if (b.dataset.co === "next" && ++i < steps.length) return show();
        ov.remove();
        this.el.querySelectorAll(".coach-on").forEach((e) => e.classList.remove("coach-on"));
        this.tutorial = false;
        localStorage.setItem(TUT_KEY, "1");
        res();
      });
      show();
    });
  }

  // ------------------------------------------------------------ animações
  unitEl(uid) { return this.el.querySelector(`[data-u="${uid}"]`); }
  altarEl(i) { return this.el.querySelector(`.alt[data-alt="${i}"]`); }
  // Redesenha os altares animando placares que mudaram e altares que trocaram de dono.
  paint(snap) {
    const me = this.me, op = 1 - me;
    const prev = this.shown || snap.tot;
    this.renderAltars(snap);
    snap.tot.forEach((t, i) => {
      const A = this.altarEl(i);
      if (!A) return;
      const [m, o] = [t[me], t[op]], [pm, po] = [prev[i][me], prev[i][op]];
      if (m !== pm) this.countUp(A.querySelector(".sc-m"), pm, m);
      if (o !== po) this.countUp(A.querySelector(".sc-o"), po, o);
      const lead = Math.sign(m - o), was = Math.sign(pm - po);
      if (lead === was) return;
      const plate = A.querySelector(".plate");
      if (lead > 0) {
        F.floatText(plate, was < 0 ? "VIRADA!" : "NA FRENTE", "lead");
        sfx.lead();
        buzz(25);
        F.pulse(A, "flipwin", 800);
        const c = F.center(plate);
        F.burst(c.x, c.y, { color: "#7fd39a", n: 22, spread: 90, size: 5 });
      } else if (lead < 0) {
        F.floatText(plate, was > 0 ? "PERDEU!" : "ATRÁS", "lost");
        sfx.lost();
        F.pulse(A, "fliplose", 800);
      }
    });
  }
  countUp(el, from, to) {
    if (!el) return;
    F.pulse(el, to > from ? "scup" : "scdown", 500);
    if (F.reduced() || this.fast) return;
    const t0 = performance.now(), d = F.ms(420) || 1;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / d);
      el.textContent = Math.round(from + (to - from) * k);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  async onFx(ev) {
    if (this.fast || !this.el) { if (ev.type !== "resolve") this.render(); return; }
    const g = this.g, me = this.me;
    if (ev.type === "turn") {
      this.oppStatus = "";
      this.render();
      F.pulse(this.el.querySelector(".mt-turn"), "bump", 500);
      F.pulse(this.el.querySelector("#nrg"), "bump", 500);
      if (g.t === TURNS) {
        music.mood = "final";
        this.el.classList.add("lastturn");
        sfx.turn();
        buzz(60);
        await F.banner("Último turno", "Tudo ou nada nos altares", "final");
      } else if (g.t === 1) await F.banner("Turno 1", "Ganhe 2 de 3 altares");
      else { sfx.turn(); await this.turnFlash(g.t); }
      return;
    }
    if (ev.type === "resolve") {
      this.planRes = null;
      for (const e of ev.events) await this.play(e);
      this.view = null;
      this.info = null;
      this.render();
      return F.wait(F.ms(250));
    }
    if (ev.type === "end") {
      this.view = null;
      this.render();
      await this.finale();
    }
  }
  async turnFlash(t) {
    const f = document.createElement("div");
    f.className = "turnflash";
    f.innerHTML = `<b>Turno ${t}</b><span>${this.g.energy(this.me)} de energia</span>`;
    document.body.appendChild(f);
    if (!F.reduced()) await f.animate([{ opacity: 0, transform: "translate(-50%,-50%) scale(1.6)" }, { opacity: 1, transform: "translate(-50%,-50%) scale(1)", offset: 0.25 }, { opacity: 1, offset: 0.7 }, { opacity: 0, transform: "translate(-50%,-50%) scale(.9)" }], { duration: F.ms(900) || 1, easing: "ease-out" }).finished.catch(() => {});
    f.remove();
  }
  async finale() {
    const g = this.g, me = this.me, snap = g.snap();
    this.el.classList.add("finale");
    for (let i = 0; i < 3; i++) {
      const A = this.altarEl(i);
      if (!A) continue;
      const [m, o] = [snap.tot[i][me], snap.tot[i][1 - me]];
      const res = m > o ? "win" : o > m ? "lose" : "tie";
      A.classList.add("spot");
      sfx.drum(i);
      buzz(30);
      await F.wait(F.ms(380));
      A.classList.add("res-" + res);
      const plate = A.querySelector(".plate");
      F.floatText(plate, res === "win" ? "SEU!" : res === "lose" ? "DELE" : "EMPATE", res === "win" ? "lead" : res === "lose" ? "lost" : "");
      if (res === "win") { const c = F.center(plate); F.burst(c.x, c.y, { color: "#7fd39a", n: 30, spread: 120, size: 6 }); F.ring(c.x, c.y, "#7fd39a", 260); sfx.lead(); }
      else if (res === "lose") sfx.lost();
      await F.wait(F.ms(520));
      A.classList.remove("spot");
    }
    const w = g.winner;
    if (w === me) { F.flash("#ffb547", 0.35); F.shake(document.body, 6); }
    await F.banner(w === me ? "Vitória" : w === -1 ? "Empate" : "Derrota", "", w === me ? "mine" : "theirs");
  }
  async play(e) {
    const g = this.g, me = this.me;
    const name = (pid) => (pid === me ? "Você" : esc(g.P(pid).name));
    switch (e.type) {
      case "order": {
        this.pending = [];
        this.view = e.snap;
        this.render();
        this.renderInfo(`${e.first === me ? "Você revela primeiro" : `${name(e.first)} revela primeiro`}<small>quem vence mais altares vira as cartas antes</small>`);
        await F.wait(F.ms(600));
        return;
      }
      case "reveal": {
        this.view = e.snap;
        this.paint(e.snap);
        const u = this.unitEl(e.uid);
        const info = this.findUnit(e.uid);
        const d = DEFS[info?.id];
        if (d) this.renderInfo(`<span class="mi-card ${affClass(d)}"><b>${esc(d.name)}</b><span class="mi-tx">${esc(d.text || "Sem habilidade.")}</span></span>`);
        const col = SEITAS[d?.s]?.color || "#ebe5d8";
        const p = info?.p ?? d?.pow ?? 1;
        if (u && !F.reduced()) {
          const dir = e.pid === me ? 1 : -1;
          sfx.whoosh();
          u.style.zIndex = 6;
          await u.animate([
            { transform: `translateY(${dir * 140}px) scale(1.9) rotate(${dir * -10}deg)`, opacity: 0, filter: "brightness(2.2)" },
            { transform: "translateY(0) scale(1.18)", opacity: 1, filter: "brightness(1.4)", offset: 0.72 },
            { transform: "none", filter: "none" },
          ], { duration: F.ms(400) || 1, easing: "cubic-bezier(.4,0,.2,1)" }).finished.catch(() => {});
          u.style.zIndex = "";
        }
        sfx.impact(p);
        buzz(p >= 7 ? 50 : 12);
        if (u) {
          const c = F.center(u);
          F.ring(c.x, c.y, col, 70 + p * 14);
          F.burst(c.x, c.y, { color: col, n: 6 + p * 2, spread: 40 + p * 8, size: 4 });
          F.shake(this.altarEl(e.a), 2 + p * 0.7);
        }
        if (p >= 7) { F.flash(col, 0.22); F.shake(this.el, 7); F.floatText(u, String(p), "big"); }
        if (d?.k && u) { u.classList.add("ability"); await F.wait(F.ms(280)); }
        await F.wait(F.ms(d?.k ? 300 : 240));
        return;
      }
      case "buff": {
        const before = this.unitEl(e.uid);
        const src = this.unitEl(e.src);
        if (src && before && src !== before) { F.pulse(src, "casting", 500); await F.beam(src, before, e.n > 0 ? "#7fd39a" : "#ff5a4f"); }
        this.view = e.snap;
        this.paint(e.snap);
        const u = this.unitEl(e.uid) || before;
        F.floatText(u, (e.n > 0 ? "+" : "") + e.n, e.n > 0 ? "heal" : "dmg");
        if (u) {
          F.pulse(u, e.n > 0 ? "glow" : "hit", 500);
          const c = F.center(u);
          F.burst(c.x, c.y, { color: e.n > 0 ? "#7fd39a" : "#ff5a4f", n: 10, spread: 50, size: 4 });
        }
        (e.n > 0 ? sfx.heal : sfx.hit)(Math.abs(e.n));
        await F.wait(F.ms(330));
        return;
      }
      case "destroy": {
        const u = this.unitEl(e.uid);
        if (u) {
          const src = this.unitEl(e.src);
          if (src && src !== u) { F.pulse(src, "casting", 500); await F.beam(src, u, "#ff5a4f"); }
          const c = F.center(u);
          F.floatText(u, "DESTRUÍDO", "dmg");
          F.burst(c.x, c.y, { color: "#ff5a4f", n: 26, spread: 90, size: 6 });
          F.flash("#ff2a2a", 0.15);
          F.shake(this.el, 6);
          sfx.defeat();
          buzz(40);
          if (!F.reduced()) await u.animate([{ transform: "none", opacity: 1, filter: "none" }, { transform: "scale(1.2) rotate(-8deg)", filter: "brightness(2.4) saturate(0)", offset: 0.3 }, { transform: "scale(.2) rotate(18deg) translateY(20px)", opacity: 0 }], { duration: F.ms(460), easing: "ease-in" }).finished.catch(() => {});
        }
        this.view = e.snap;
        this.paint(e.snap);
        return;
      }
      case "summon": case "move": {
        this.view = e.snap;
        this.paint(e.snap);
        const u = this.unitEl(e.uid);
        u?.classList.add("flipin");
        if (u) { const c = F.center(u); F.ring(c.x, c.y, "#ebe5d8", 140); F.burst(c.x, c.y, { color: "#ebe5d8", n: 12, spread: 60, size: 4 }); }
        sfx.delay();
        await F.wait(F.ms(420));
        return;
      }
      case "blocked": {
        const u = this.unitEl(e.uid);
        F.floatText(u, "PROTEGIDO", "supp");
        if (u) { F.pulse(u, "shield", 600); const c = F.center(u); F.ring(c.x, c.y, "#e2b04e", 160); }
        sfx.protect();
        await F.wait(F.ms(420));
        return;
      }
      case "energy": {
        const el = e.pid === me ? this.el.querySelector("#nrg") : this.el.querySelector(".mt-opp");
        F.floatText(el, `+${e.n} energia no próximo turno`, "buff");
        sfx.coin();
        await F.wait(F.ms(420));
        return;
      }
      case "draw": {
        if (e.pid === me) { this.renderHand(); sfx.card(); }
        await F.wait(F.ms(200));
        return;
      }
      case "done": {
        this.view = e.snap;
        this.paint(e.snap);
        await F.wait(F.ms(350));
      }
    }
  }
}
