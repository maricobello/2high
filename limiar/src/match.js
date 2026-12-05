// Tela da partida: tabuleiro, inspeção de cartas, alvos, escolhas e animações.
import { DEFS, AFF_NAME } from "./cards.js";
import { ROMAN } from "./engine.js";
import { aiChoose } from "./ai.js";
import { cardHTML, cardBack, sigil, monogram, esc, ruleText, rupturaSVG, affClass } from "./art.js";
import * as F from "./fx.js";
import { sfx, buzz, isMuted, setMuted, unlockAudio } from "./audio.js";

const AFF_COLOR = { C: "#a98be6", K: "#e0525f", D: "#e2b04e", N: "#8d97a8" };
const KIND_TXT = { delay: "ATRASO +1 PR", corrupt: "CORROMPIDO +1 VR", contam: "CONTAMINADO +1", undo: "DESFEITO" };

export class MatchUI {
  constructor(root, { me, timer = 0, onExit, labels = {} }) {
    this.root = root;
    this.me = me;
    this.timerSecs = timer;
    this.onExit = onExit;
    this.labels = labels;
    this.sel = null;
    this.targeting = null;
    this.pendingAction = null;
    this.promptState = null;
    this.raf = 0;
    this.deadline = 0;
    this.deadlineTurn = -1;
    this.status = "";
    this.fast = false;
  }

  attach(g) {
    this.g = g;
    g.onChange = () => this.schedule();
    g.fxHook = (ev) => this.onFx(ev);
    this.root.innerHTML = `<div class="match" id="match"></div><div class="inspector" id="insp" hidden></div><div class="prompt" id="prompt" hidden></div><div class="showcase" id="showcase" hidden></div>`;
    this.el = this.root.querySelector("#match");
    this.insp = this.root.querySelector("#insp");
    this.pr = this.root.querySelector("#prompt");
    this.sc = this.root.querySelector("#showcase");
    this.root.addEventListener("click", (e) => this.onClick(e));
    this.tick = setInterval(() => this.updateTimer(), 250);
    this.renderNow(false);
  }
  destroy() { clearInterval(this.tick); cancelAnimationFrame(this.raf); this.closeModal(); }
  catchUp() { if (this.fast) { this.fast = false; F.setSpeed(1); this.renderNow(false); } }
  setStatus(s) { this.status = s; this.schedule(); }

  // ------------------------------------------------------------ controlador humano
  controller() {
    return {
      kind: "human",
      getAction: () => this.awaitAction(),
      choose: (g, pid, spec) => this.prompt(spec),
    };
  }
  awaitAction() {
    return new Promise((res) => {
      this.pendingAction = res;
      if (this.timerSecs && this.deadlineTurn !== this.g.t) { this.deadline = Date.now() + this.timerSecs * 1000; this.deadlineTurn = this.g.t; }
      this.renderNow(false);
    });
  }
  act(a) {
    const res = this.pendingAction;
    if (!res) return;
    this.pendingAction = null;
    this.closeInspector();
    this.targeting = null;
    sfx.tap();
    res(a);
  }

  // ------------------------------------------------------------ desenho
  schedule() {
    if (this.raf || this.fast) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.renderNow(true); });
  }
  locate(uid) {
    for (const p of this.g.players) {
      for (const z of ["hand", "deck", "discard", "matDeck", "mats", "roteiro", "concluded"]) if (p[z].some((c) => c.uid === uid)) return { pid: p.id, z };
    }
    return null;
  }
  pile(pid, z) { return this.el.querySelector(`[data-pile="${z}${pid}"]`)?.getBoundingClientRect(); }

  renderNow(animate = true) {
    if (!this.g) return;
    const before = animate && !this.fast ? F.snapshot(this.el) : null;
    this.el.innerHTML = this.boardHTML();
    this.drawLinks();
    if (this.sel) this.el.querySelector(`[data-sel="${this.sel}"]`)?.classList.add("selected");
    if (before) {
      F.flip(this.el, before, {
        origin: (k) => {
          const loc = this.locate(+k.slice(1));
          if (!loc) return null;
          if (loc.z === "hand") return this.pile(loc.pid, "deck");
          if (loc.z === "mats") return this.pile(loc.pid, "mat");
          return this.pile(loc.pid, "deck");
        },
        exitTo: (k) => {
          if (!k.startsWith("c")) return null;
          const loc = this.locate(+k.slice(1));
          if (!loc) return null;
          if (loc.z === "concluded") return this.el.querySelector(`[data-k="rp${loc.pid}"]`)?.getBoundingClientRect();
          if (loc.z === "discard") return { ...this.pile(loc.pid, "disc"), spin: 12 };
          if (loc.z === "deck" || loc.z === "matDeck") return this.pile(loc.pid, loc.z === "deck" ? "deck" : "mat");
          return null;
        },
      });
    }
    this.updateTimer();
  }

  side(pid) { return pid === this.me ? "me" : "op"; }

  boardHTML() {
    const g = this.g, me = this.me, op = g.opp(me);
    const legal = this.pendingAction ? g.legal(me) : [];
    this.legal = legal;
    const playable = new Set();
    for (const a of legal) {
      if (a.uid != null) playable.add(a.uid);
      if (a.key) playable.add(a.key);
      if (a.rk) playable.add(a.rk);
    }
    const tg = this.targeting;
    const tgt = new Set(tg ? tg.options.map((o) => o.id) : []);
    const myTurn = g.active === me && g.phase === "action";
    return `
      ${this.headerHTML(op)}
      <section class="row hand-op">${g.P(op).hand.map((c) => cardBack("c" + c.uid, "sz-xs")).join("")}</section>
      <section class="row rits op">${this.ritsHTML(op, playable, tgt)}</section>
      <section class="row field op">${this.fieldHTML(op, playable, tgt)}</section>
      ${this.midHTML(myTurn)}
      <section class="row field me">${this.fieldHTML(me, playable, tgt)}</section>
      <section class="row rits me">${this.ritsHTML(me, playable, tgt)}</section>
      <section class="row mats me">${this.matsHTML(me, playable)}</section>
      <section class="row hand me ${myTurn ? "live" : ""}">${g.P(me).hand.map((c) => {
        const k = "c" + c.uid;
        return `<div class="hc ${playable.has(c.uid) ? "playable" : ""}" data-sel="${k}" data-kind="hand" data-uid="${c.uid}">${cardHTML(c.id, { size: "s", key: k })}</div>`;
      }).join("")}</section>
      ${this.footerHTML(myTurn, legal)}
      <svg class="links" id="links"></svg>`;
  }

  headerHTML(pid) {
    const g = this.g, p = g.P(pid);
    const gd = DEFS[p.grand.id];
    const isActive = g.active === pid;
    return `<header class="pbar ${this.side(pid)} ${isActive ? "active" : ""} ${affClass(gd)}">
      <button class="pb-id" data-sel="grand${pid}" data-kind="grand" data-pid="${pid}">
        <span class="pb-sig">${sigil(gd.id)}</span>
        <span class="pb-name">${esc(p.name)}</span>
      </button>
      <span class="pb-rup" data-k="rp${pid}" title="Ruptura">${rupturaSVG(p.concluded.length, g.goal)}<b>${p.concluded.length}/${g.goal}</b></span>
      <span class="pb-stat" title="Cartas na mão">✋${p.hand.length}</span>
      <span class="pb-stat pile" data-pile="deck${pid}" title="Baralho principal">▤${p.deck.length}</span>
      <span class="pb-stat pile mats-op" data-pile="mat${pid}" title="Materiais disponíveis / baralho de materiais">◆${pid === this.me ? p.matDeck.length : p.mats.map((m) => DEFS[m.id].vr).join("·") || "0"}</span>
      <button class="pb-stat pile" data-pile="disc${pid}" data-kind="discard" data-pid="${pid}" title="Descarte">⌫${p.discard.length}</button>
      <span class="pb-stat" title="Derrotas registradas">☠${p.defeats}</span>
    </header>`;
  }

  fieldHTML(pid, playable, tgt) {
    const g = this.g, p = g.P(pid);
    const slots = [];
    for (let i = 0; i < 5; i++) {
      const e = p.field[i];
      if (!e) { slots.push(`<div class="slot empty"></div>`); continue; }
      const d = DEFS[e.inst.id];
      const hp = g.hpOf(e), max = g.intOf(e);
      const cls = [
        "unit", affClass(d), e.exhausted ? "exh" : "", g.isSuppressed(e) ? "supp" : "",
        playable.has(e.key) ? "playable" : "", tgt.has(e.key) ? "tgt" : "", g.isBound(e) ? "bound" : "",
        hp <= 2 ? "low" : "", e.enteredT === g.t && g.active === pid ? "fresh" : "",
      ].join(" ");
      const imp = g.impOf(e);
      slots.push(`<div class="${cls}" data-k="c${e.inst.uid}" data-e="${e.key}" data-sel="${e.key}" data-kind="entry">
        <div class="u-art">${sigil(d.id)}<span class="u-mono">${esc(monogram(d))}</span></div>
        <div class="u-name">${esc(d.name.split(" ")[0])}${d.sub ? `<small>${esc(d.sub.split(" ").slice(-1)[0])}</small>` : ""}</div>
        <div class="u-stats"><span class="st-imp ${imp > d.imp ? "up" : ""}">${imp}</span><span class="st-int ${e.dmg ? "hurt" : ""}">${hp}<small>/${max}</small></span></div>
        ${e.equip ? `<span class="u-eq" title="${esc(DEFS[e.equip.id].name)}">${sigil(e.equip.id)}</span>` : ""}
        ${e.gest ? `<span class="u-gest">${"●".repeat(e.gest)}</span>` : ""}
        ${g.isSuppressed(e) ? `<span class="u-supp">SUPRIMIDO</span>` : ""}
        <i class="u-aff">${d.aff.join("")}</i>
      </div>`);
    }
    return slots.join("");
  }

  ritsHTML(pid, playable, tgt) {
    const g = this.g, p = g.P(pid);
    const out = [];
    for (let i = 0; i < 3; i++) {
      const r = p.rituals[i];
      if (!r) { out.push(`<div class="slot rslot empty"></div>`); continue; }
      const d = DEFS[r.inst.id];
      const e = g.entryByKey(r.bound);
      const ready = r.pr === 0 && e && g.canConduct(e);
      const pips = Array.from({ length: Math.max(r.pr, d.pr, 1) }, (_, j) => `<i class="${j < r.pr ? "on" : ""}"></i>`).join("");
      out.push(`<div class="rit ${affClass(d)} ${ready ? "ready" : ""} ${playable.has(r.key) ? "playable" : ""} ${tgt.has(r.key) ? "tgt" : ""}" data-k="c${r.inst.uid}" data-r="${r.key}" data-sel="${r.key}" data-kind="rit">
        <span class="r-sig">${sigil(d.id)}</span>
        <span class="r-name">${esc(d.name)}</span>
        <span class="r-pr">${r.pr === 0 ? "PRONTO" : `PR ${pips}`}</span>
        <span class="r-flags">${r.prot ? `<i class="fl-prot" title="Protegido">⛨</i>` : ""}${r.corrupt ? `<i class="fl-cor" title="Corrompido">+${r.corrupt}VR</i>` : ""}${r.contam ? `<i class="fl-con" title="Contaminado">+${r.contam}D</i>` : ""}${r.delayed ? `<i class="fl-del" title="Já sofreu Atraso">⧗</i>` : ""}${r.thorns ? `<i class="fl-tho" title="Espinhos">✶</i>` : ""}</span>
        <span class="r-by">${e ? "↳ " + esc(DEFS[e.inst.id].name.split(" ")[0]) : "sem Condutor"}</span>
      </div>`);
    }
    return out.join("");
  }

  matsHTML(pid, playable) {
    const g = this.g, p = g.P(pid);
    const toks = [];
    for (let i = 0; i < 5; i++) {
      const m = p.mats[i];
      if (!m) { toks.push(`<div class="mat empty"></div>`); continue; }
      const d = DEFS[m.id];
      toks.push(`<div class="mat ${playable.has(m.uid) ? "playable" : ""}" data-k="c${m.uid}" data-sel="m${m.uid}" data-kind="mat" data-uid="${m.uid}" title="${esc(d.name)}">
        <b>${d.vr}</b><span>${esc(d.name.split(" ")[0])}</span>${(d.tags || []).includes("prep") ? "<i>P</i>" : ""}</div>`);
    }
    const canLoad = this.legal.some((a) => a.t === "load" || a.t === "produce");
    return `<div class="mats-l">${toks.join("")}</div>
      <button class="matdeck ${canLoad ? "playable" : ""}" data-pile="mat${pid}" data-sel="matdeck" data-kind="matdeck">◆<b>${p.matDeck.length}</b></button>
      <button class="roteiro" data-sel="grand${pid}" data-kind="grand" data-pid="${pid}">Roteiro <b>${p.roteiro.length}</b></button>`;
  }

  midHTML(myTurn) {
    const g = this.g;
    const c = g.cen ? DEFS[g.cen.inst.id] : null;
    const cenAct = this.legal.some((a) => ["palswap", "srprot", "igreja"].includes(a.t));
    const turnTxt = g.over ? "Fim de partida" : myTurn ? "Seu turno" : g.active === this.me ? "Resolvendo…" : `Vez de ${esc(g.P(g.active).name)}`;
    const ap = g.active === this.me && g.phase === "action" ? `<span class="ap">${[0, 1, 2].map((i) => `<i class="${i < g.ap ? "on" : ""}"></i>`).join("")}<small>AP</small></span>` : "";
    const last = g.logs.slice(-2).map((l) => `<div class="lg ${l.pid === this.me ? "mine" : l.pid == null ? "" : "theirs"}">${esc(l.text)}</div>`).join("");
    return `<section class="mid">
      <button class="cen ${c ? affClass(c) : ""} ${cenAct ? "playable" : ""}" data-sel="cen" data-kind="cen">${c ? `${sigil(c.id)}<span>${esc(c.name)}</span>` : "<span>Sem cenário</span>"}</button>
      <div class="turninfo"><b>${turnTxt}</b><span class="rd">Turno ${g.t}</span></div>
      <div class="timer" id="timer"></div>
      ${ap}
      <div class="ticker" data-kind="log">${last}</div>
    </section>`;
  }

  footerHTML(myTurn, legal) {
    const grand = legal.some((a) => a.t === "grand");
    const exec = legal.some((a) => a.t === "execute");
    const tg = this.targeting;
    if (tg) return `<footer class="actbar targeting"><span class="tg-txt">${esc(tg.title)}</span><button class="btn ghost" data-act="cancel-target">Cancelar</button></footer>`;
    return `<footer class="actbar">
      <button class="btn ghost sm" data-act="menu" aria-label="Menu">☰</button>
      <button class="btn ghost sm" data-act="log">Registro</button>
      <span class="status">${esc(this.status)}</span>
      ${grand ? `<button class="btn grand" data-act="grand">Executar o Grande Ritual</button>` : ""}
      <button class="btn ${myTurn ? (exec ? "ghost" : "primary") : "ghost"}" data-act="pass" ${myTurn ? "" : "disabled"}>${exec ? "Encerrar sem executar" : "Encerrar turno"}</button>
    </footer>`;
  }

  drawLinks() {
    const svg = this.el.querySelector("#links");
    if (!svg) return;
    const box = this.el.getBoundingClientRect();
    const lines = [];
    for (const p of this.g.players) {
      for (const r of p.rituals) {
        if (!r.bound) continue;
        const a = this.el.querySelector(`[data-r="${r.key}"]`), b = this.el.querySelector(`[data-e="${r.bound}"]`);
        if (!a || !b) continue;
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        const x1 = ra.left + ra.width / 2 - box.left, y1 = (p.id === this.me ? ra.top : ra.bottom) - box.top;
        const x2 = rb.left + rb.width / 2 - box.left, y2 = (p.id === this.me ? rb.bottom : rb.top) - box.top;
        const d = DEFS[r.inst.id];
        lines.push(`<path d="M${x1} ${y1} C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}" stroke="${AFF_COLOR[d.aff[0]]}" class="${r.pr === 0 ? "hot" : ""}"/>`);
      }
    }
    svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
    svg.innerHTML = lines.join("");
  }

  updateTimer() {
    const el = this.el?.querySelector("#timer");
    if (!el) return;
    if (!this.timerSecs || !this.pendingAction && !this.promptState) { el.innerHTML = ""; return; }
    if (this.g.active !== this.me) { el.innerHTML = ""; return; }
    const left = Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000));
    const frac = left / this.timerSecs;
    el.innerHTML = `<svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" class="tm-bg"/><circle cx="18" cy="18" r="15" class="tm-fg ${left <= 10 ? "warn" : ""}" stroke-dasharray="${(frac * 94.2).toFixed(1)} 94.2"/></svg><b>${left}</b>`;
    if (left <= 10 && left > 0 && left !== this.lastTick) { this.lastTick = left; sfx.tick(); }
    if (left === 0 && this.deadlineTurn === this.g.t) {
      this.deadlineTurn = -2;
      if (this.promptState) this.resolvePrompt(this.autoAnswer(this.promptState.spec), true);
      setTimeout(() => this.act({ t: "timeout" }), 50);
    }
  }

  // ------------------------------------------------------------ cliques
  onClick(ev) {
    const t = ev.target.closest("[data-act],[data-sel],[data-opt],[data-kind]");
    if (!t) return;
    if (t.closest("#prompt")) return this.onPromptClick(ev);
    const act = t.dataset.act;
    if (act) return this.onActButton(act, t);
    if (this.targeting) {
      const id = t.dataset.e || t.dataset.r;
      const o = id && this.targeting.options.find((x) => x.id === id);
      if (o) { this.targeting.pick(o); return; }
      if (t.closest(".match")) { this.targeting = null; this.renderNow(false); }
      return;
    }
    if (t.closest("#insp")) return;
    const kind = t.dataset.kind;
    if (kind === "log") return this.showLog();
    if (kind === "discard") return this.showDiscard(+t.dataset.pid);
    const sel = t.dataset.sel;
    if (sel) { sfx.tap(); this.select(sel, kind, t); }
  }

  onActButton(act, t) {
    switch (act) {
      case "pass": return this.act({ t: "pass" });
      case "grand": return this.act({ t: "grand" });
      case "cancel-target": this.targeting = null; return this.renderNow(false);
      case "close-insp": return this.closeInspector();
      case "log": return this.showLog();
      case "menu": return this.showMenu();
      case "do": {
        const a = this.inspActs[+t.dataset.i];
        if (!a) return;
        if (a.targets) return this.startTargeting(a);
        return this.act(a.action);
      }
      case "concede": this.closeModal(); return this.onExit?.("concede");
      case "close-modal": return this.closeModal();
      case "sound": setMuted(!isMuted()); unlockAudio(); if (!isMuted()) sfx.turn(); t.textContent = isMuted() ? "Ligar o som" : "Desligar o som"; return;
    }
  }

  select(sel, kind, el) {
    this.sel = sel;
    this.el.querySelectorAll(".selected").forEach((x) => x.classList.remove("selected"));
    el.classList?.add("selected");
    this.openInspector(sel, kind, el);
  }

  closeInspector() {
    this.sel = null;
    this.insp.hidden = true;
    this.el?.querySelectorAll(".selected").forEach((x) => x.classList.remove("selected"));
  }

  // agrupa as ações legais do objeto selecionado
  actionsFor(sel, kind, el) {
    const L = this.legal || [];
    const g = this.g;
    const acts = [];
    const group = (filter, label, targetOf, title, cls = "") => {
      const list = L.filter(filter);
      if (!list.length) return;
      if (!targetOf) return acts.push({ label: label(list[0]), action: list[0], cls });
      const targets = list.map((a) => ({ id: targetOf(a), action: a }));
      if (targets.length === 1) return acts.push({ label: label(list[0]), action: list[0], cls });
      acts.push({ label: label(list[0]), targets, title, cls });
    };
    if (kind === "hand" || kind === "grand-card") {
      const uid = +el.dataset.uid;
      group((a) => a.t === "mobilize" && a.uid === uid, (a) => (a.cost ? "Mobilizar · 1 AP" : "Mobilizar grátis (Credencial)"), null, "", "primary");
      group((a) => a.t === "owl" && a.uid === uid, () => "Olhos em toda parte · 1 AP");
      group((a) => a.t === "prepare" && a.uid === uid, () => "Preparar ritual · 1 AP", (a) => a.key, "Escolha o Condutor que vai conduzir", "primary");
      group((a) => a.t === "equip" && a.uid === uid, () => "Equipar · 1 AP", (a) => a.key, "Escolha quem recebe o equipamento", "primary");
      group((a) => a.t === "scenario" && a.uid === uid, () => (g.cen && g.cen.owner !== this.me ? "Colocar cenário · 1 AP + descartar 2" : "Colocar cenário · 1 AP"), null, "", "primary");
      group((a) => a.t === "interv" && a.uid === uid, (a) => `Usar · ${a.cost} AP`, null, "", "primary");
    } else if (kind === "entry") {
      group((a) => a.t === "attack" && a.key === sel, (a) => `Atacar · ${a.cost} AP`, (a) => a.target, "Escolha o alvo do ataque", "danger");
      group((a) => a.t === "sabotage" && a.key === sel, (a) => `Sabotar (Atrasar) · ${a.cost} AP`, (a) => a.rk, "Escolha o ritual adversário");
      group((a) => a.t === "ability" && a.key === sel, () => "Usar habilidade · 1 AP, exaure", null, "", "primary");
      group((a) => a.t === "equipAbility" && a.key === sel, (a) => `Usar ${DEFS[g.entryByKey(sel).equip.id].name} · ${a.cost} AP`);
      group((a) => a.t === "alt" && a.key === sel, () => "Alternância · 1 AP, 1 de dano");
      group((a) => a.t === "retire" && a.key === sel, () => "Retirar do campo · 1 AP", null, "", "quiet");
    } else if (kind === "rit") {
      for (const a of L.filter((x) => x.t === "execute" && x.rk === sel)) {
        const r = g.ritByKey(sel);
        acts.push({ label: `Executar ${ROMAN[a.lvl]} · ${Math.max(1, g.execCost(this.me, r, a.lvl))} VR · Desgaste ${g.wearPreview(r, a.lvl)}`, action: a, cls: "exec lv" + a.lvl });
      }
      group((a) => a.t === "rebind" && a.rk === sel, () => "Revincular · 1 AP, +1 PR", (a) => a.key, "Escolha o novo Condutor");
    } else if (kind === "mat") {
      const uid = +el.dataset.uid;
      group((a) => a.t === "reorg" && a.uid === uid, (a) => (a.cost ? "Reorganizar (trocar pelo próximo) · 1 AP" : "Reorganizar grátis"));
      group((a) => a.t === "acerola" && a.uid === uid, () => "Consumir: curar 1 · 1 AP");
    } else if (kind === "matdeck") {
      group((a) => a.t === "load", () => "Carregar material extra · 1 AP", null, "", "primary");
      for (const a of L.filter((x) => x.t === "produce")) acts.push({ label: `Produzir ${DEFS[g.P(this.me).discard.find((c) => c.uid === a.uid).id].name} · 1 AP`, action: a });
    } else if (kind === "cen") {
      group((a) => a.t === "palswap", () => "Descartar 1 e comprar 1");
      group((a) => a.t === "srprot", () => "Exaurir um fiel e Proteger um ritual");
      group((a) => a.t === "igreja", () => "Exaurir um Condutor: próximo ritual −1 VR");
    } else if (kind === "grand") {
      group((a) => a.t === "grand", () => "Executar o Grande Ritual", null, "", "grand");
    }
    return acts;
  }

  openInspector(sel, kind, el) {
    const g = this.g;
    let card = "", info = "";
    if (kind === "hand") {
      const c = g.P(this.me).hand.find((x) => x.uid === +el.dataset.uid);
      if (!c) return;
      card = cardHTML(c.id, { size: "l" });
    } else if (kind === "entry") {
      const e = g.entryByKey(sel);
      if (!e) return;
      const d = DEFS[e.inst.id];
      card = cardHTML(d.id, { size: "l" });
      const st = [];
      st.push(`Integridade ${g.hpOf(e)}/${g.intOf(e)} · Impacto ${g.impOf(e)} · RR ${d.rr}`);
      if (e.exhausted) st.push("Exausto: não ataca, não sabota, não conduz até a Renovação.");
      if (g.isSuppressed(e)) st.push("Suprimido: não conduz nem usa habilidades.");
      if (e.enteredT === g.t && g.active === e.owner) st.push("Entrou neste turno: não ataca nem sabota.");
      const r = g.boundRitual(e);
      if (r) st.push(`Conduz ${DEFS[r.inst.id].name}.`);
      if (e.equip) st.push(`<b>${esc(DEFS[e.equip.id].name)}:</b> ${ruleText(DEFS[e.equip.id].text)}`);
      if (e.tbImp || e.tbInt) st.push(`Bônus bestial: +${e.tbImp} IMP${e.tbInt ? `, +${e.tbInt} INT` : ""}.`);
      if (e.gest) st.push(`Gestação: ${e.gest}/3.`);
      info = st.map((s) => `<p>${s}</p>`).join("");
    } else if (kind === "rit") {
      const r = g.ritByKey(sel);
      if (!r) return;
      card = cardHTML(r.inst.id, { size: "l" });
      const e = g.entryByKey(r.bound);
      const st = [`PR ${r.pr}${r.pr === 0 ? " · pronto para executar" : ""}`, e ? `Conduzido por ${esc(DEFS[e.inst.id].name)}` : "Sem Condutor: revincule para executar"];
      if (r.prot) st.push("Protegido: anula a próxima interferência.");
      if (r.corrupt) st.push(`Corrompido: +${r.corrupt} VR na execução.`);
      if (r.contam) st.push(`Contaminado: +${r.contam} de Desgaste.`);
      if (r.delayed) st.push("Já sofreu um Atraso nesta preparação.");
      if (r.owner === this.me && r.pr === 0 && e && !g.canConduct(e)) st.push("O Condutor precisa estar ativo e sem Supressão para executar.");
      info = st.map((s) => `<p>${s}</p>`).join("");
    } else if (kind === "mat") {
      const m = g.P(this.me).mats.find((x) => x.uid === +el.dataset.uid);
      if (!m) return;
      card = cardHTML(m.id, { size: "l" });
      info = `<p>Pague rituais com materiais de <b>nomes diferentes</b>. Você tem ${g.maxPay(this.me)} VR utilizáveis.</p>`;
    } else if (kind === "matdeck") {
      info = `<p>Baralho de materiais: ${g.P(this.me).matDeck.length} cartas. Um material entra sozinho em cada turno; o extra custa 1 AP (uma vez por turno, com espaço livre).</p>`;
    } else if (kind === "cen") {
      if (!g.cen) { info = "<p>Nenhum cenário em jogo. A partir do 3º turno, coloque um da mão por 1 AP.</p>"; }
      else { card = cardHTML(g.cen.inst.id, { size: "l" }); info = `<p>Em jogo por ${esc(g.P(g.cen.owner).name)}. Vale para os dois jogadores.</p>`; }
    } else if (kind === "grand") {
      const pid = +el.dataset.pid;
      const p = g.P(pid);
      const gd = DEFS[p.grand.id];
      card = cardHTML(gd.id, { size: "l" });
      const done = new Set(p.concluded.map((c) => c.id));
      info = `<p class="goal">Concluídos ${done.size}/${g.goal} (nomes distintos), incluindo os três obrigatórios:</p>
        <ul class="checks">${gd.mandatory.map((m) => `<li class="${done.has(m) ? "ok" : ""}">${esc(DEFS[m].name)}</li>`).join("")}<li class="${gd.check(g, pid) ? "ok" : ""}">${esc(gd.text)}</li></ul>
        ${p.concluded.length ? `<p class="concl">${p.concluded.map((c) => esc(DEFS[c.id].name)).join(" · ")}</p>` : ""}
        ${pid === this.me && p.roteiro.length ? `<p>Roteiro (prepare direto daqui):</p><div class="rot-list">${p.roteiro.map((c) => `<div class="hc" data-kind="grand-card" data-uid="${c.uid}" data-sel="o${c.uid}">${cardHTML(c.id, { size: "s" })}</div>`).join("")}</div>` : ""}`;
    }
    const acts = this.pendingAction ? this.actionsFor(sel, kind, el) : [];
    this.inspActs = acts;
    const mine = !this.pendingAction ? `<p class="wait">${this.g.active === this.me ? "Aguarde a resolução." : "Aguarde o seu turno para agir."}</p>` : "";
    this.insp.innerHTML = `<div class="insp-in">
      <button class="x" data-act="close-insp" aria-label="Fechar">✕</button>
      <div class="insp-card">${card}</div>
      <div class="insp-info">${info}${mine}
        <div class="insp-acts">${acts.map((a, i) => `<button class="btn ${a.cls || ""}" data-act="do" data-i="${i}">${esc(a.label)}</button>`).join("")}</div>
      </div></div>`;
    this.insp.hidden = false;
    this.insp.querySelectorAll('[data-kind="grand-card"]').forEach((x) => x.addEventListener("click", (e) => {
      e.stopPropagation();
      const uid = +x.dataset.uid;
      const list = this.actionsFor("o" + uid, "grand-card", x);
      if (list.length) { this.inspActs = list; this.insp.querySelector(".insp-acts").innerHTML = list.map((a, i) => `<button class="btn ${a.cls || ""}" data-act="do" data-i="${i}">${esc(a.label)}</button>`).join(""); }
    }));
  }

  startTargeting(a) {
    this.closeInspector();
    this.targeting = {
      title: a.title,
      options: a.targets,
      pick: (o) => { this.targeting = null; this.act(o.action); },
    };
    this.renderNow(false);
  }

  // ------------------------------------------------------------ escolhas dos efeitos
  prompt(spec) {
    return new Promise((res) => {
      this.closeInspector();
      this.promptState = { spec, res, picked: spec.kind === "pay" ? [...(spec.suggestion || [])] : [] };
      this.renderPrompt();
    });
  }
  autoAnswer(spec) { return aiChoose(this.g, this.me, spec); }
  resolvePrompt(ans) {
    const st = this.promptState;
    if (!st) return;
    this.promptState = null;
    this.pr.hidden = true;
    this.pr.innerHTML = "";
    st.res(ans);
  }
  optHTML(o, spec) {
    const g = this.g;
    if (o.entry) {
      const e = o.entry, d = DEFS[e.inst.id];
      const extra = spec.amount && spec.purpose === "damage" ? (spec.amount >= g.hpOf(e) ? `<em class="kill">derrota</em>` : `<em>${g.hpOf(e)} → ${g.hpOf(e) - spec.amount}</em>`) : "";
      return `${cardHTML(d.id, { size: "s" })}<div class="po-meta">${e.owner === this.me ? "seu" : "adversário"} · ${g.hpOf(e)}/${g.intOf(e)} ${extra}</div>`;
    }
    if (o.rit) {
      const r = o.rit;
      return `${cardHTML(r.inst.id, { size: "s" })}<div class="po-meta">${r.owner === this.me ? "seu" : "adversário"} · PR ${r.pr}${r.prot ? " · ⛨" : ""}</div>`;
    }
    if (o.inst) return cardHTML(o.inst.id, { size: "s" });
    return `<span class="po-label">${esc(o.label)}</span>`;
  }
  renderPrompt() {
    const st = this.promptState;
    if (!st) return;
    const { spec, picked } = st;
    const g = this.g;
    let body = "", foot = "";
    if (spec.kind === "yesno") {
      body = spec.inst ? `<div class="po-grid one">${cardHTML(spec.inst.id, { size: "m" })}</div>` : "";
      foot = `<button class="btn" data-opt="no">Não</button><button class="btn primary" data-opt="yes">Sim</button>`;
    } else if (spec.kind === "option") {
      body = `<div class="po-list">${spec.options.map((o) => `<button class="btn big" data-opt="${o.id}">${esc(o.label)}</button>`).join("")}</div>`;
    } else if (spec.kind === "view") {
      body = spec.options.length ? `<div class="po-grid">${spec.options.map((o) => `<div class="po">${this.optHTML(o, spec)}</div>`).join("")}</div>` : `<p class="empty">Nenhuma carta.</p>`;
      foot = `<button class="btn primary" data-opt="ok">Entendi</button>`;
    } else {
      const sum = spec.kind === "pay" ? picked.reduce((s, id) => s + DEFS[spec.options.find((o) => o.id === id).inst.id].vr, 0) : 0;
      const names = spec.kind === "pay" ? picked.map((id) => DEFS[spec.options.find((o) => o.id === id).inst.id].name) : [];
      const dup = new Set(names).size !== names.length;
      const okCount = spec.kind === "order" ? picked.length === spec.options.length : picked.length >= spec.min && picked.length <= spec.max;
      const ok = spec.kind === "pay" ? !dup && sum >= spec.cost && picked.length >= (spec.minCards || 1) : okCount;
      body = `<div class="po-grid">${spec.options.map((o) => {
        const i = picked.indexOf(o.id);
        return `<button class="po ${i >= 0 ? "on" : ""}" data-opt="${o.id}">${this.optHTML(o, spec)}${spec.kind === "order" && i >= 0 ? `<span class="po-n">${i + 1}</span>` : ""}</button>`;
      }).join("")}</div>`;
      const meter = spec.kind === "pay" ? `<span class="po-sum ${sum >= spec.cost && !dup ? "ok" : ""}">${sum} / ${spec.cost} VR${dup ? " · nomes repetidos" : ""}</span>` : spec.kind === "order" ? `<span class="po-sum">Toque na ordem: o primeiro fica no topo</span>` : spec.max > 1 ? `<span class="po-sum">${picked.length} de até ${spec.max}</span>` : "";
      const skip = spec.min === 0 && spec.kind === "pick" ? `<button class="btn ghost" data-opt="__skip">Pular</button>` : "";
      foot = `${meter}${skip}<button class="btn primary" data-opt="__ok" ${ok ? "" : "disabled"}>Confirmar</button>`;
    }
    const auto = spec.kind === "pick" && spec.max === 1 && spec.min === 1;
    this.pr.innerHTML = `<div class="pr-in ${spec.kind}"><div class="pr-t">${esc(spec.title || "Escolha")}</div>${body}<div class="pr-f">${foot}</div>${auto ? "" : ""}</div>`;
    this.pr.hidden = false;
    this.pr.dataset.auto = auto ? "1" : "";
  }
  onPromptClick(ev) {
    const b = ev.target.closest("[data-opt]");
    const st = this.promptState;
    if (!b || !st) return;
    const id = b.dataset.opt, spec = st.spec;
    sfx.tap();
    if (spec.kind === "yesno") return this.resolvePrompt(id === "yes");
    if (spec.kind === "option") return this.resolvePrompt([id]);
    if (spec.kind === "view") return this.resolvePrompt([]);
    if (id === "__skip") return this.resolvePrompt([]);
    if (id === "__ok") return this.resolvePrompt([...st.picked]);
    const i = st.picked.indexOf(id);
    if (i >= 0) st.picked.splice(i, 1);
    else {
      if (spec.kind !== "order" && spec.kind !== "pay" && st.picked.length >= spec.max) st.picked.shift();
      st.picked.push(id);
    }
    if (spec.kind === "pick" && spec.max === 1 && spec.min === 1) return this.resolvePrompt([...st.picked]);
    this.renderPrompt();
  }

  // ------------------------------------------------------------ modais
  modal(html) {
    this.closeModal();
    const m = document.createElement("div");
    m.className = "modal";
    m.id = "mmodal";
    m.innerHTML = `<div class="mo-in">${html}<button class="x" data-act="close-modal">✕</button></div>`;
    m.addEventListener("click", (e) => {
      const a = e.target.closest("[data-act]");
      if (a) { e.stopPropagation(); this.onActButton(a.dataset.act, a); }
      else if (e.target === m) this.closeModal();
    });
    document.body.appendChild(m);
  }
  closeModal() { document.getElementById("mmodal")?.remove(); }
  showLog() {
    this.modal(`<h3>Registro</h3><div class="log-list">${this.g.logs.slice().reverse().map((l) => `<p class="${l.pid === this.me ? "mine" : l.pid == null ? "" : "theirs"}"><small>T${l.t}</small> ${esc(l.text)}</p>`).join("")}</div>`);
  }
  showDiscard(pid) {
    const p = this.g.P(pid);
    this.modal(`<h3>Descarte de ${esc(p.name)}</h3><div class="po-grid">${p.discard.slice().reverse().map((c) => cardHTML(c.id, { size: "s" })).join("") || "<p class='empty'>Vazio.</p>"}</div>`);
  }
  showMenu() {
    this.modal(`<h3>Partida</h3><p>${this.labels.menu || ""}</p><div class="po-list"><button class="btn big" data-act="close-modal">Voltar ao jogo</button><button class="btn big" data-act="sound">${isMuted() ? "Ligar o som" : "Desligar o som"}</button><button class="btn big danger" data-act="concede">Conceder a partida</button></div>`);
  }

  // ------------------------------------------------------------ animações por evento
  find(sel) { return this.el.querySelector(sel); }
  entryEl(key) { return this.el.querySelector(`[data-e="${key}"]`); }
  ritEl(key) { return this.el.querySelector(`[data-r="${key}"]`); }

  async showcase(id, sub, pid) {
    if (this.fast) return;
    this.sc.innerHTML = `<div class="sc-in ${pid === this.me ? "mine" : "theirs"}">${cardHTML(id, { size: "l" })}${sub ? `<div class="sc-sub">${sub}</div>` : ""}</div>`;
    this.sc.hidden = false;
    const card = this.sc.firstElementChild;
    await card.animate([{ opacity: 0, transform: "scale(.6) translateY(30px)" }, { opacity: 1, transform: "none", offset: 0.25 }, { opacity: 1, transform: "none", offset: 0.8 }, { opacity: 0, transform: "scale(1.05)" }], { duration: F.ms(1300) || 1, easing: "ease-out" }).finished.catch(() => {});
    this.sc.hidden = true;
  }

  async onFx(ev) {
    if (this.fast) return;
    this.renderNow(true);
    const g = this.g;
    switch (ev.type) {
      case "turn":
        this.closeInspector();
        sfx.turn();
        if (ev.pid === this.me) buzz(20);
        await F.banner(ev.pid === this.me ? "Seu turno" : `Turno de ${esc(g.P(ev.pid).name)}`, `Turno ${ev.t}`, ev.pid === this.me ? "mine" : "theirs");
        break;
      case "draw": sfx.card(); await F.wait(F.ms(140)); break;
      case "load": sfx.card(); await F.wait(F.ms(120)); break;
      case "mobilize": {
        sfx.place();
        const el = this.entryEl(ev.key);
        if (el) { const c = F.center(el); F.ring(c.x, c.y, "#ebe5d8", 160); }
        await F.wait(F.ms(260));
        break;
      }
      case "prepare": sfx.place(); await F.wait(F.ms(220)); break;
      case "equip": case "transform": {
        sfx.protect();
        const el = this.entryEl(ev.key);
        F.pulse(el, "glow", 700);
        if (ev.type === "transform" && el) { const c = F.center(el); F.burst(c.x, c.y, { color: "#e0525f", n: 26 }); F.ring(c.x, c.y, "#e0525f", 220); }
        await F.wait(F.ms(400));
        break;
      }
      case "attack": {
        const a = this.entryEl(ev.from), b = this.entryEl(ev.to);
        await F.lunge(a, b);
        break;
      }
      case "sabotage": {
        await F.beam(this.entryEl(ev.from), this.ritEl(ev.rk), "#ff7b54");
        break;
      }
      case "damage": {
        const el = this.entryEl(ev.key);
        sfx.hit(ev.n);
        if (ev.n >= 3) buzz(30);
        F.shake(el, 4 + Math.min(ev.n, 6));
        F.pulse(el, "hit", 450);
        F.floatText(el, `−${ev.n}`, ev.wear ? "wear" : "dmg");
        if (el) { const c = F.center(el); F.burst(c.x, c.y, { color: ev.wear ? "#a98be6" : "#ff5a4f", n: 8 + ev.n * 2, spread: 50 + ev.n * 8, size: 5 }); }
        await F.wait(F.ms(380));
        break;
      }
      case "heal": {
        sfx.heal();
        F.floatText(this.entryEl(ev.key), `+${ev.n}`, "heal");
        break;
      }
      case "buff": F.floatText(this.entryEl(ev.key), "+IMP", "buff"); sfx.protect(); break;
      case "defeat": {
        const el = this.entryEl(ev.key);
        sfx.defeat();
        buzz(40);
        if (el) {
          const c = F.center(el);
          F.burst(c.x, c.y, { color: "#ebe5d8", n: 30, spread: 110, size: 4, life: 900 });
          F.ring(c.x, c.y, "#ff5a4f", 200);
          await el.animate([{ filter: "none", opacity: 1, transform: "none" }, { filter: "brightness(3) blur(2px)", opacity: 0.8, transform: "scale(1.1)", offset: 0.3 }, { filter: "blur(6px)", opacity: 0, transform: "scale(.5) rotate(-8deg)" }], { duration: F.ms(520) || 1 }).finished.catch(() => {});
        }
        break;
      }
      case "suppress": sfx.suppress(); F.pulse(this.entryEl(ev.key), "chain", 800); F.floatText(this.entryEl(ev.key), "SUPRIMIDO", "supp"); break;
      case "interfere": {
        const el = this.ritEl(ev.rk);
        if (ev.ok) { sfx.delay(); F.shake(el, 5); F.floatText(el, KIND_TXT[ev.kind], "supp"); }
        else { sfx.protect(); F.pulse(el, "shield", 800); F.floatText(el, "ANULADO", "heal"); }
        await F.wait(F.ms(300));
        break;
      }
      case "accel": F.floatText(this.ritEl(ev.rk), `−${ev.n} PR`, "heal"); F.pulse(this.ritEl(ev.rk), "glow", 600); sfx.protect(); break;
      case "protect": F.pulse(this.ritEl(ev.rk), "shield", 800); sfx.protect(); break;
      case "interv": {
        sfx.card();
        const inst = g.limbo;
        if (inst) await this.showcase(inst.id, `${esc(g.P(ev.pid).name)} usa`, ev.pid);
        break;
      }
      case "scenario": {
        sfx.place();
        const el = this.find(".cen");
        if (el) { const c = F.center(el); F.ring(c.x, c.y, "#ebe5d8", 300); }
        await this.showcase(g.cen.inst.id, "Novo cenário", ev.pid);
        break;
      }
      case "execute": {
        const el = this.ritEl(ev.rk);
        const d = DEFS[ev.id];
        sfx.ritual(ev.lvl);
        buzz(ev.lvl === 2 ? 60 : 25);
        F.pulse(el, "casting", 1200);
        if (el) { const c = F.center(el); F.ring(c.x, c.y, AFF_COLOR[d.aff[0]], 260 + ev.lvl * 120); F.burst(c.x, c.y, { color: AFF_COLOR[d.aff[0]], n: 16 + ev.lvl * 14, spread: 100 + ev.lvl * 50 }); }
        F.flash(AFF_COLOR[d.aff[0]], 0.12 + ev.lvl * 0.1);
        if (ev.lvl === 2) F.shake(document.body, 10);
        await this.showcase(d.id, `${ev.pid === this.me ? "Você executa" : esc(g.P(ev.pid).name) + " executa"} · Intensidade ${ROMAN[ev.lvl]}`, ev.pid);
        break;
      }
      case "conclude": {
        await F.wait(F.ms(250));
        sfx.crack();
        const rp = this.find(`[data-k="rp${ev.pid}"]`);
        if (rp) { const c = F.center(rp); F.burst(c.x, c.y, { color: "#ebe5d8", n: 22, spread: 70, size: 3 }); F.pulse(rp, "cracked", 900); }
        await F.wait(F.ms(450));
        break;
      }
      case "grand": {
        const p = g.P(ev.pid);
        const d = DEFS[p.grand.id];
        sfx.ritual(2);
        F.flash(AFF_COLOR[d.aff[0]], 0.6);
        F.shake(document.body, 14);
        const c = { x: innerWidth / 2, y: innerHeight / 2 };
        F.ring(c.x, c.y, AFF_COLOR[d.aff[0]], Math.max(innerWidth, innerHeight) * 1.2);
        F.burst(c.x, c.y, { color: AFF_COLOR[d.aff[0]], n: 70, spread: 340, size: 7, life: 1400 });
        await this.showcase(d.id, "O Limiar se rompe", ev.pid);
        break;
      }
      case "shuffleHand": sfx.card(); await F.wait(F.ms(250)); break;
      case "matBurn": sfx.hit(1); break;
      case "search": sfx.card(); await F.wait(F.ms(200)); break;
      case "ability": F.pulse(this.entryEl(ev.key), "glow", 600); sfx.protect(); await F.wait(F.ms(200)); break;
    }
  }
}
