// Telas do jogo: entrada, início, pacotes, coleção, baralhos, ranking e partidas.
import { DEFS, SEITAS, RARITY_NAME, POOL, STARTERS, DECK_SIZE, ALTARS, isStarter } from "./cards.js";
import { Game, validateDeck } from "./engine.js";
import { aiController } from "./ai.js";
import { MatchUI } from "./match.js";
import { cardHTML, cardBack, esc, LOGO, rupturaSVG, affClass, portrait } from "./art.js";
import * as F from "./fx.js";
import { sfx, isMuted, setMuted, isMusicOn, setMusicOn, music, unlockAudio, buzz } from "./audio.js";
import * as N from "./net.js";

const app = document.getElementById("app");
const S = {
  online: false, user: null, profile: null, coll: {}, decks: [], pack: null, packSkew: 0,
  openMatch: null, aiLevel: +(localStorage.getItem("limiar.ai") ?? 1), deckPick: localStorage.getItem("limiar.deck") || "starter:C",
};
const ALTAR_NAME = (id) => ALTARS.find((a) => a.id === id)?.name || id;
const RANKS = [[1500, "Guardião do Limiar"], [1350, "Arauto"], [1200, "Ocultista"], [1050, "Condutor"], [900, "Iniciado"], [0, "Curioso"]];
const rankOf = (elo) => RANKS.find(([m]) => elo >= m)[1];
const RAR_ORDER = { comum: 0, incomum: 1, rara: 2, lendaria: 3 };
const RAR_COLOR = { comum: "#b8b0c4", incomum: "#5fc8b4", rara: "#5b9bff", lendaria: "#ffb547" };
const AI_NAMES = ["Aprendiz", "Ocultista", "Arauto"];
const AI_LEVELS = ["facil", "normal", "dificil"];
let cleanup = [];
let pollPack = 0;

// ---------------------------------------------------------------- utilidades
function screen(cls, html) {
  cleanup.forEach((f) => { try { f(); } catch {} });
  cleanup = [];
  document.querySelectorAll(".modal").forEach((m) => m.remove());
  app.className = "";
  if (!cls.startsWith("match-scr")) music.mood = "menu";
  app.innerHTML = `<main class="scr ${cls}">${html}</main>`;
  window.scrollTo(0, 0);
  return app.firstElementChild;
}
function toast(msg, kind = "") {
  const t = document.createElement("div");
  t.className = "toast " + kind;
  t.textContent = msg;
  document.body.appendChild(t);
  t.animate([{ opacity: 0, transform: "translate(-50%, 12px)" }, { opacity: 1, transform: "translate(-50%, 0)" }], { duration: 200, easing: "ease-out" });
  setTimeout(() => { t.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250 }).onfinish = () => t.remove(); }, 3200);
}
function modal(html, { cls = "", onClick, closable = true } = {}) {
  const m = document.createElement("div");
  m.className = "modal " + cls;
  m.innerHTML = `<div class="mo-in">${html}${closable ? `<button class="x" data-close aria-label="Fechar">✕</button>` : ""}</div>`;
  document.body.appendChild(m);
  const close = () => m.remove();
  m.addEventListener("click", (e) => {
    if (closable && (e.target === m || e.target.closest("[data-close]"))) return close();
    onClick?.(e, close);
  });
  m.firstElementChild.animate([{ opacity: 0, transform: "translateY(14px) scale(.98)" }, { opacity: 1, transform: "none" }], { duration: F.ms(220), easing: "cubic-bezier(.2,.8,.2,1)" });
  return { el: m, close };
}
function confirmBox(title, text, ok = "Confirmar", danger = false) {
  return new Promise((res) => {
    const m = modal(`<h3>${esc(title)}</h3><p>${esc(text)}</p><div class="mo-acts"><button class="btn ghost" data-v="0">Voltar</button><button class="btn ${danger ? "danger" : "primary"}" data-v="1">${esc(ok)}</button></div>`, {
      onClick: (e, close) => { const b = e.target.closest("[data-v]"); if (b) { close(); res(b.dataset.v === "1"); } },
    });
    const obs = new MutationObserver(() => { if (!m.el.isConnected) { obs.disconnect(); res(false); } });
    obs.observe(document.body, { childList: true });
  });
}
const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
};
// seita que mais aparece no baralho
function deckSeita(data) {
  const n = { C: 0, K: 0, D: 0 };
  for (const id of data?.cards || []) if (DEFS[id]) n[DEFS[id].s]++;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0][0];
}
function owned(id) { return (isStarter(id) ? 1 : 0) + (S.coll[id]?.qty || 0); }
function deckErrors(data) {
  const errs = validateDeck(data);
  const miss = (data?.cards || []).filter((id) => DEFS[id] && !owned(id));
  if (miss.length) errs.push(`Você não tem: ${miss.map((id) => DEFS[id].name).join(", ")}`);
  return errs;
}
const deckFace = (data) => [...(data?.cards || [])].filter((id) => DEFS[id]).sort((a, b) => DEFS[b].cost - DEFS[a].cost || DEFS[b].pow - DEFS[a].pow).slice(0, 3).map((id) => `<span class="df ${affClass(DEFS[id])}">${portrait(DEFS[id])}</span>`).join("");
function localDecks() { try { return JSON.parse(localStorage.getItem("limiar.localDecks") || "[]"); } catch { return []; } }
function setLocalDecks(list) { localStorage.setItem("limiar.localDecks", JSON.stringify(list)); }
function allDecks() {
  const starters = Object.entries(STARTERS).map(([k, d]) => ({ id: "starter:" + k, name: d.name, data: { cards: [...d.cards] }, starter: true }));
  const mine = (S.online ? S.decks : localDecks()).map((d) => ({ id: d.id, name: d.name, data: d.data, starter: false }));
  return [...mine, ...starters];
}
const musicIcon = () => `<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>${isMusicOn() ? "" : `<path d="M3 3l18 18"/>`}</svg>`;
const muteIcon = () => (isMuted() ? `<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>` : `<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 8a5 5 0 0 1 0 8M19.5 5.5a9 9 0 0 1 0 13"/></svg>`);
function topbar(title, back = "home") {
  return `<header class="topbar"><button class="tb-back" data-go="${back}" aria-label="Voltar"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><h2>${esc(title)}</h2><button class="tb-mute" data-go="music" aria-label="Música">${musicIcon()}</button><button class="tb-mute" data-go="mute" aria-label="Som">${muteIcon()}</button></header>`;
}
function bindGo(root, extra = {}) {
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b || b.disabled) return;
    unlockAudio();
    sfx.tap();
    const go = b.dataset.go;
    if (extra[go]) return extra[go](b, e);
    if (go === "mute") { setMuted(!isMuted()); b.innerHTML = muteIcon(); return; }
    if (go === "music") { setMusicOn(!isMusicOn()); b.innerHTML = musicIcon(); return; }
    const R = { home, collection, decksScreen, ranking, rules, playAI, friend, ranked, casual, openPackFlow };
    R[go]?.();
  });
}

// ---------------------------------------------------------------- entrada
async function boot() {
  const params = new URLSearchParams(location.search);
  S.joinCode = (params.get("sala") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || null;
  if (S.joinCode) history.replaceState(null, "", location.pathname);
  screen("loading", `<div class="boot">${LOGO}</div>`);
  if (params.get("demo") === "pacote") {
    // vitrine da abertura de pacote, sem servidor (para testes e prints)
    const pick = (r) => { const l = POOL.filter((d) => d.rarity === r); return l[Math.floor(Math.random() * l.length)].id; };
    return openPackFlow([{ id: pick("comum"), rarity: "comum", foil: false, new: false }, { id: pick("rara"), rarity: "rara", foil: true, new: true }, { id: pick("lendaria"), rarity: "lendaria", foil: false, new: true }]);
  }
  try {
    const u = await N.currentUser();
    if (u) {
      S.user = u;
      S.profile = await N.getProfile();
    }
  } catch {}
  if (S.profile) {
    S.online = true;
    await loadAccount();
    if (S.openMatch) return startOnline(S.openMatch.id);
    if (S.joinCode) return friend(S.joinCode);
    return home();
  }
  nickScreen();
}

async function loadAccount() {
  const [coll, decks, pack] = await Promise.all([N.getCollection().catch(() => ({})), N.getDecks().catch(() => []), N.packStatus().catch(() => null)]);
  S.coll = coll;
  S.decks = decks;
  setPack(pack);
  S.openMatch = await N.myOpenMatch().catch(() => null);
}
function setPack(p) {
  S.pack = p;
  if (p?.now) S.packSkew = Date.now() - new Date(p.now).getTime();
}

const NICK_RE = /^[A-Za-z0-9_À-ÿ]{3,16}$/;
function nickScreen(err = "", mode = localStorage.getItem("limiar.lastNick") ? "login" : "signup", keep = {}) {
  const signup = mode === "signup";
  const root = screen("nick", `
    <div class="nk-art hh-fan">${["vigia", "mensageiro", "algoz"].map((id) => cardHTML(id, { size: "m", lazy: false })).join("")}</div>
    <div class="nk-box">
      <h1 class="wordmark">Limiar</h1>
      <p class="nk-lede">Duelo rápido de cartas: seis turnos, três altares. Tenha mais força em dois deles e vença.</p>
      <div class="seg nk-tabs" role="tablist"><button class="${signup ? "" : "on"}" data-mode="login" role="tab">Entrar</button><button class="${signup ? "on" : ""}" data-mode="signup" role="tab">Criar conta</button></div>
      <form id="nickf" autocomplete="on">
        <label for="nick">Usuário</label>
        <input id="nick" name="username" maxlength="16" placeholder="seu_usuario" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${esc(keep.nick ?? (signup ? "" : localStorage.getItem("limiar.lastNick") || ""))}">
        <label for="pass">Senha</label>
        <div class="pw"><input id="pass" name="password" type="password" minlength="6" maxlength="72" placeholder="${signup ? "pelo menos 6 caracteres" : "sua senha"}" autocomplete="${signup ? "new-password" : "current-password"}" required><button type="button" class="pw-eye" data-eye aria-label="Mostrar senha">ver</button></div>
        <button class="btn primary big" type="submit">${signup ? "Criar conta e jogar" : "Entrar"}</button>
        <p class="hint">${signup ? "Sem e-mail. O usuário aparece no ranking; com a senha você entra em qualquer aparelho." : "Entre com o usuário e a senha que você criou."}</p>
        <p class="err" role="alert">${esc(err)}</p>
      </form>
      <button class="btn ghost" data-go="offline">Treinar offline contra a máquina</button>
    </div>`);
  bindGo(root, { offline: () => { S.online = false; home(); } });
  const val = () => ({ nick: root.querySelector("#nick").value.trim(), pass: root.querySelector("#pass").value });
  root.querySelector(".nk-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-mode]");
    if (b && b.dataset.mode !== mode) { sfx.tap(); nickScreen("", b.dataset.mode, { nick: val().nick }); }
  });
  root.querySelector("[data-eye]").addEventListener("click", (e) => {
    const i = root.querySelector("#pass");
    i.type = i.type === "password" ? "text" : "password";
    e.target.textContent = i.type === "password" ? "ver" : "ocultar";
  });
  if (!F.reduced()) root.querySelectorAll(".nk-art .card").forEach((c, i) => c.animate([{ opacity: 0, transform: "translateY(40px) rotate(0)" }, { opacity: 1 }], { duration: 600, delay: i * 120, easing: "cubic-bezier(.2,.9,.3,1.15)", fill: "backwards", composite: "add" }));
  root.querySelector("#nickf").addEventListener("submit", async (e) => {
    e.preventDefault();
    unlockAudio();
    const { nick, pass } = val();
    const fail = (m) => nickScreen(m, mode, { nick });
    if (signup && !NICK_RE.test(nick)) return fail("Use de 3 a 16 letras, números ou _ no usuário.");
    if (pass.length < 6) return fail("A senha precisa ter pelo menos 6 caracteres.");
    const btn = root.querySelector("button[type=submit]");
    btn.disabled = true;
    btn.textContent = signup ? "Criando…" : "Entrando…";
    try {
      if (signup) {
        if (await N.nickTaken(nick)) return fail("Esse usuário já existe. Escolha outro ou toque em Entrar.");
        S.user = await N.signIn();
        S.profile = await N.createProfile(nick);
        S.user = await N.setPasswordAndLogin(S.profile.nick, pass);
      } else {
        S.user = await N.loginPassword(nick, pass);
        S.profile = await N.getProfile();
        if (!S.profile) throw new Error("Conta sem perfil. Crie uma conta nova.");
      }
      localStorage.setItem("limiar.lastNick", S.profile.nick);
      S.online = true;
      await loadAccount();
      sfx.win();
      if (S.openMatch) return startOnline(S.openMatch.id);
      if (S.joinCode) return friend(S.joinCode);
      home();
    } catch (er) { fail(N.niceError(er)); }
  });
  setTimeout(() => root.querySelector(signup || !root.querySelector("#nick").value ? "#nick" : "#pass")?.focus({ preventScroll: true }), 50);
}

// Conta anônima (criada antes das senhas) ou troca de senha.
function passwordModal() {
  const anon = !N.hasPassword(S.user);
  const m = modal(`<h3>${anon ? "Crie uma senha" : "Trocar senha"}</h3>
    <p>${anon ? `Sua conta <b>${esc(S.profile.nick)}</b> ainda não tem senha: se limpar o navegador ou trocar de aparelho, ela se perde. Com a senha, você entra em qualquer lugar com usuário e senha.` : `Nova senha para <b>${esc(S.profile.nick)}</b>.`}</p>
    <form id="pwf"><label for="npass">Senha</label><input id="npass" type="password" minlength="6" maxlength="72" autocomplete="new-password" placeholder="pelo menos 6 caracteres" required>
    <p class="err" role="alert"></p>
    <div class="mo-acts"><button type="button" class="btn ghost" data-close>Agora não</button><button class="btn primary" type="submit">Salvar senha</button></div></form>`);
  const f = m.el.querySelector("#pwf");
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pass = f.querySelector("#npass").value;
    const err = f.querySelector(".err");
    if (pass.length < 6) { err.textContent = "A senha precisa ter pelo menos 6 caracteres."; return; }
    const b = f.querySelector("button[type=submit]");
    b.disabled = true;
    try {
      S.user = await N.setPasswordAndLogin(S.profile.nick, pass);
      localStorage.setItem("limiar.lastNick", S.profile.nick);
      m.close();
      sfx.coin();
      toast("Senha salva. Entre com usuário e senha em qualquer aparelho.");
      if (document.querySelector(".home")) home();
    } catch (er) { err.textContent = N.niceError(er); b.disabled = false; }
  });
  setTimeout(() => f.querySelector("#npass").focus(), 50);
}
async function logout() {
  const anon = !N.hasPassword(S.user);
  if (!await confirmBox("Sair da conta?", anon ? "Sua conta ainda não tem senha: saindo agora, você não consegue entrar nela de novo. Crie uma senha antes." : "Para voltar, entre com usuário e senha.", "Sair", true)) return;
  await N.signOut();
  Object.assign(S, { online: false, user: null, profile: null, coll: {}, decks: [], pack: null, openMatch: null });
  nickScreen("", "login");
}

// ---------------------------------------------------------------- início
function packWidget() {
  if (!S.online) return `<div class="packw off"><div class="pk-mini">${LOGO}</div><div><b>Pacotes</b><p>Entre com um apelido para ganhar 3 cartas a cada 2 horas.</p></div></div>`;
  const p = S.pack || { tokens: 0, max: 3 };
  const pips = Array.from({ length: Math.max(p.max, p.tokens) }, (_, i) => `<i class="${i < p.tokens ? "on" : ""}"></i>`).join("");
  return `<button class="packw ${p.tokens ? "ready" : ""}" data-go="openPackFlow" ${p.tokens ? "" : "disabled"}>
    <div class="pk-mini">${LOGO}${p.tokens ? `<span class="pk-badge">${p.tokens}</span>` : ""}</div>
    <div class="pk-txt"><b>${p.tokens ? (p.tokens > 1 ? `${p.tokens} pacotes prontos` : "1 pacote pronto") : "Próximo pacote"}</b>
    <p class="pk-clock" id="pkclock">${p.tokens ? "Toque para abrir · 3 cartas" : ""}</p><span class="pk-pips">${pips}</span></div>
  </button>`;
}
function tickPack() {
  const el = document.getElementById("pkclock");
  const p = S.pack;
  if (!el || !p || !p.next_at) return;
  const left = (new Date(p.next_at).getTime() + S.packSkew - Date.now()) / 1000;
  if (left <= 0) {
    N.packStatus().then((np) => { setPack(np); const w = document.querySelector(".packw"); if (w) w.outerHTML = packWidget(); }).catch(() => {});
    S.pack = { ...p, next_at: null };
    return;
  }
  const txt = p.tokens ? `Toque para abrir · mais 1 em ${fmtTime(left)}` : `em ${fmtTime(left)}`;
  if (el.textContent !== txt) el.textContent = txt;
}

function home() {
  history.replaceState(null, "", location.pathname);
  const pr = S.profile;
  const me = S.online && pr
    ? `<button class="me-pill" data-go="ranking"><span class="mp-rk">${rupturaSVG(Math.min(5, Math.max(0, Math.floor((pr.elo - 850) / 150))), 5)}</span><span><b>${esc(pr.nick)}</b><small>${rankOf(pr.elo)} · ${pr.elo}</small></span></button>`
    : `<button class="me-pill off" data-go="login"><span><b>Offline</b><small>Entrar para jogar online</small></span></button>`;
  const secure = S.online && !N.hasPassword(S.user) ? `<button class="resume secure" data-go="password"><span class="dot"></span>Sua conta não tem senha. Crie uma para não perder seu progresso</button>` : "";
  const today = new Date().toISOString().slice(0, 10);
  const prog = S.online && pr && pr.level ? `<button class="prog" data-go="ranking">
      <span class="pg-lv"><small>Nível</small><b>${pr.level}</b></span>
      <span class="pg-main"><span class="pg-row"><b>${pr.xp} / ${needXp(pr.level)} XP</b><em>${pr.streak > 1 ? `${pr.streak} vitórias seguidas` : "Cada nível: +1 pacote"}</em></span>
        <span class="xpbar"><i style="width:${Math.min(100, (100 * pr.xp) / needXp(pr.level))}%"></i></span>
        <span class="pg-daily ${pr.daily_win_on === today ? "done" : ""}">${pr.daily_win_on === today ? "Vitória do dia conquistada. Volte amanhã por outro pacote." : "Primeira vitória do dia: +1 pacote"}</span></span>
    </button>` : "";
  const resume = S.openMatch ? `<button class="resume" data-go="resume"><span class="dot"></span>Você tem uma partida em andamento. Voltar a ela</button>` : "";
  const root = screen("home", `
    <header class="home-top">
      <div class="brand-s">${LOGO}<b>Limiar</b></div>
      <div class="ht-r">${me}<button class="tb-mute" data-go="music" aria-label="Música">${musicIcon()}</button><button class="tb-mute" data-go="mute" aria-label="Som">${muteIcon()}</button></div>
    </header>
    ${resume}${secure}
    <section class="home-hero">
      <div class="hh-tri hh-fan">${["vigia", "mensageiro", "algoz"].map((id) => cardHTML(id, { size: "s", lazy: false })).join("")}</div>
      <div class="hh-copy">
        <h1>Três altares.<br>Seis turnos.</h1>
        <p>Coloque personagens nos altares em segredo. Quem tiver mais força em 2 dos 3 vence.</p>
      </div>
    </section>
    <nav class="modes">
      <button class="mode m-rank" data-go="ranked" ${S.online ? "" : "disabled"}>
        <span class="md-ico a-C">${portrait(DEFS.mensageiro, false)}</span>
        <span class="md-t"><b>Ranqueada</b><small>${S.online ? "Adversário do seu nível. Vitória vale pontos e 1 pacote." : "Disponível ao entrar com apelido."}</small></span>
      </button>
      <button class="mode m-friend" data-go="friend" ${S.online ? "" : "disabled"}>
        <span class="md-ico a-D">${portrait(DEFS.padre, false)}</span>
        <span class="md-t"><b>Casual</b><small>Busca automática ou sala com amigo. Não vale pontos de ranking.</small></span>
      </button>
      <button class="mode m-ai" data-go="playAI">
        <span class="md-ico a-K">${portrait(DEFS.besta, false)}</span>
        <span class="md-t"><b>Treinar contra a máquina</b><small>Sem relógio. Bom para aprender. Três níveis.</small></span>
      </button>
    </nav>
    ${prog}
    ${packWidget()}
    <nav class="subnav">
      <button data-go="collection"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="7" height="10" rx="1.5"/><rect x="14" y="4" width="7" height="10" rx="1.5"/><path d="M3 19h18"/></svg>Coleção</button>
      <button data-go="decksScreen"><svg viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="16" rx="2"/><path d="M4 7v12a2 2 0 0 0 2 2h10"/></svg>Baralhos</button>
      <button data-go="ranking"><svg viewBox="0 0 24 24"><path d="M5 21V11M12 21V4M19 21v-7"/></svg>Ranking</button>
      <button data-go="rules"><svg viewBox="0 0 24 24"><path d="M5 4h10a4 4 0 0 1 4 4v12H9a4 4 0 0 1-4-4z"/><path d="M9 9h6M9 13h6"/></svg>Como jogar</button>
    </nav>
    ${S.online ? "" : `<p class="off-note">Modo offline: só partidas contra a máquina com os baralhos iniciais.</p>`}`);
  bindGo(root, {
    login: () => nickScreen(),
    resume: () => startOnline(S.openMatch.id),
    password: () => passwordModal(),
  });
  clearInterval(pollPack);
  pollPack = setInterval(tickPack, 1000);
  cleanup.push(() => clearInterval(pollPack));
  if (S.online) homeRematch(root);
  tickPack();
  if (S.online && !F.reduced()) root.querySelector(".hh-tri")?.animate([{ transform: "scale(.92) rotate(-4deg)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)" });
}

// ---------------------------------------------------------------- escolher baralho
function deckTile(d, on) {
  const errs = d.starter ? [] : deckErrors(d.data);
  const sk = deckSeita(d.data);
  return `<button class="dtile a-${sk} ${on ? "on" : ""}" data-deck="${esc(d.id)}" ${errs.length ? "disabled" : ""}>
    <span class="dt-face">${deckFace(d.data)}</span>
    <span class="dt-t"><b>${esc(d.name)}</b><small>${d.starter ? "Inicial" : "Seu baralho"} · ${esc(SEITAS[sk].name)}${errs.length ? ` · ${esc(errs[0])}` : ""}</small></span>
  </button>`;
}
function chooseDeck({ title, ai = false, go = "Jogar" }) {
  return new Promise((res) => {
    const list = allDecks();
    let pick = list.find((d) => d.id === S.deckPick) ? S.deckPick : list.find((d) => d.starter).id;
    let level = S.aiLevel;
    let opp = "random";
    const render = () => `<h3>${esc(title)}</h3>
      <p class="mo-sub">Seu baralho</p>
      <div class="dtiles">${list.map((d) => deckTile(d, d.id === pick)).join("")}</div>
      ${ai ? `<p class="mo-sub">Dificuldade</p><div class="seg">${AI_NAMES.map((n, i) => `<button class="${i === level ? "on" : ""}" data-lv="${i}">${n}</button>`).join("")}</div>
      <p class="mo-sub">Baralho da máquina</p><div class="seg">${[["random", "Sorteado"], ...Object.entries(STARTERS).map(([k, d]) => [k, d.name])].map(([id, n]) => `<button class="${id === opp ? "on" : ""}" data-op="${id}">${esc(n)}</button>`).join("")}</div>` : ""}
      <div class="mo-acts"><button class="btn ghost" data-close>Voltar</button><button class="btn primary" data-ok>${esc(go)}</button></div>`;
    let done = false;
    const m = modal(render(), {
      cls: "deckpick",
      onClick: (e, close) => {
        const t = e.target.closest("[data-deck],[data-lv],[data-op],[data-ok]");
        if (!t) return;
        sfx.tap();
        if (t.dataset.deck) pick = t.dataset.deck;
        if (t.dataset.lv) level = +t.dataset.lv;
        if (t.dataset.op) opp = t.dataset.op;
        if (t.hasAttribute("data-ok")) {
          done = true;
          S.deckPick = pick;
          localStorage.setItem("limiar.deck", pick);
          if (ai) { S.aiLevel = level; localStorage.setItem("limiar.ai", level); }
          close();
          return res({ deck: list.find((d) => d.id === pick), level, opp });
        }
        m.el.querySelector(".mo-in").innerHTML = render() + `<button class="x" data-close aria-label="Fechar">✕</button>`;
      },
    });
    const obs = new MutationObserver(() => { if (!m.el.isConnected) { obs.disconnect(); if (!done) res(null); } });
    obs.observe(document.body, { childList: true });
  });
}

// ---------------------------------------------------------------- partidas
function matchShell() {
  const root = screen("match-scr", `<div id="mroot"></div><div class="netbar" id="netbar" hidden></div>`);
  app.className = "in-match";
  return root;
}

async function playAI() {
  const r = await chooseDeck({ title: "Treinar contra a máquina", ai: true });
  if (!r) return;
  const ids = Object.keys(STARTERS);
  const oppId = r.opp === "random" ? ids[Math.floor(Math.random() * ids.length)] : r.opp;
  const name = S.profile?.nick || "Você";
  const root = matchShell();
  const exit = {};
  const exitP = new Promise((res) => (exit.res = res));
  const ui = new MatchUI(root.querySelector("#mroot"), {
    me: 0, timer: 0,
    labels: { menu: `Treino contra a máquina (${AI_NAMES[r.level]}). Conceder encerra sem afetar o ranking.` },
    onExit: async (why) => { if (why === "concede" && await confirmBox("Conceder a partida?", "O treino termina como derrota.", "Conceder", true)) exit.res({ winner: 1, conceded: true }); },
  });
  F.setSpeed(1);
  const brain = aiController({ level: AI_LEVELS[r.level], delay: 700, rand: Math.random });
  const ai = { plan: async (g, pid) => { ui.setOppStatus("thinking"); const p = await brain.plan(g, pid); ui.setOppStatus("ready"); return p; } };
  const g = new Game({
    decks: [r.deck.data, { cards: [...STARTERS[oppId].cards] }],
    seed: (Math.random() * 2 ** 31) >>> 0,
    names: [name, `Máquina · ${STARTERS[oppId].name}`],
    controllers: [ui.controller(), ai],
  });
  ui.attach(g);
  const res = await Promise.race([g.run().then((w) => ({ winner: w })), exitP]);
  g.over = true;
  ui.destroy();
  showResult({
    winner: res.winner, g, me: 0,
    reason: res.conceded ? "Você concedeu a partida." : g.reason,
    sub: `Treino · ${AI_NAMES[r.level]}`,
    xp: S.online ? N.grantXp("ai", res.winner === 0 ? 1 : res.winner === -1 ? 0 : -1) : null,
    again: () => playAI(),
  });
}

async function startOnline(id) {
  let m;
  try { m = await N.getMatch(id); } catch (e) { toast(N.niceError(e), "bad"); return home(); }
  if (m.status !== "playing") { S.openMatch = null; toast("Essa partida já terminou."); return home(); }
  const me = m.p0 === S.user.id ? 0 : 1;
  const link = new N.Link(id, me);
  try { await link.start(); } catch (e) { toast(N.niceError(e), "bad"); return home(); }
  const root = matchShell();
  const net = root.querySelector("#netbar");
  const ext = {};
  const extP = new Promise((res) => (ext.res = res));
  const ui = new MatchUI(root.querySelector("#mroot"), {
    me, timer: 60,
    labels: { menu: m.kind === "ranked" ? "Partida ranqueada. Conceder conta como derrota no ranking." : m.kind === "casual" ? "Partida casual. Conceder conta como derrota, sem mexer no ranking." : "Partida entre amigos. Conceder conta como derrota." },
    onExit: async (why) => {
      if (why !== "concede") return;
      if (!await confirmBox("Conceder a partida?", "Seu adversário vence agora.", "Conceder", true)) return;
      try { const r = await N.reportResult(id, 1 - me); ext.res({ winner: 1 - me, delta: r.elo_delta, conceded: true }); }
      catch (e) { toast(N.niceError(e), "bad"); }
    },
  });
  const ctrls = [];
  ctrls[me] = N.onlineLocal(ui, link);
  ctrls[1 - me] = N.onlineRemote(ui, link);
  const g = new Game({ decks: [m.deck0, m.deck1], seed: Number(m.seed), names: [m.nick0, m.nick1], controllers: ctrls });
  if (link.initial > 0) { ui.fast = true; F.setSpeed(0); } else F.setSpeed(1);
  ui.attach(g);
  link.onStatus = (row) => { if (row.status === "done" || row.status === "disputed") ext.res({ winner: row.winner, delta: row.elo_delta, row }); };
  link.onBeat = (s) => {
    if (!s) return;
    if (s.status === "done" || s.status === "disputed") return ext.res({ winner: s.winner, row: s });
    const other = new Date(me === 0 ? s.seen1 : s.seen0).getTime();
    const gap = (new Date(s.now).getTime() - other) / 1000;
    if (gap > 95 && !g.over) {
      net.hidden = false;
      net.innerHTML = `<span>${esc(g.P(1 - me).name)} está sem conexão há ${fmtTime(gap)}.</span><button class="btn sm primary" data-claim>Reivindicar vitória</button>`;
    } else if (gap > 30 && !g.over) {
      net.hidden = false;
      net.innerHTML = `<span>Aguardando ${esc(g.P(1 - me).name)} reconectar…</span>`;
    } else net.hidden = true;
  };
  net.addEventListener("click", async (e) => {
    if (!e.target.closest("[data-claim]")) return;
    try { await N.claimAbandon(id); ext.res({ winner: me, abandon: true }); }
    catch (er) { toast(N.niceError(er)); }
  });
  const res = await Promise.race([g.run().then((w) => ({ winner: w, engine: true })), extP]);
  g.over = true;
  link.stop();
  ui.destroy();
  F.setSpeed(1);
  let delta = res.delta ?? null;
  if (res.engine) {
    try {
      let r = await N.reportResult(id, res.winner);
      for (let i = 0; i < 6 && r.status === "playing"; i++) {
        await F.wait(1500);
        const mm = await N.getMatch(id);
        r = { status: mm.status, winner: mm.winner, elo_delta: mm.elo_delta };
      }
      delta = r.elo_delta;
    } catch {}
  }
  S.openMatch = null;
  loadAccount().then(() => { const p = document.querySelector(".res-acc"); if (p && S.profile) p.textContent = `${rankOf(S.profile.elo)} · ${S.profile.elo}`; }).catch(() => {});
  N.getProfile().then((p) => { if (p) S.profile = p; }).catch(() => {});
  const win = res.winner === me;
  showResult({
    winner: res.winner, g, me,
    reason: res.abandon ? `${g.P(1 - me).name} abandonou a partida.` : res.conceded ? (win ? `${g.P(1 - me).name} concedeu a partida.` : "Você concedeu a partida.") : res.row && !res.engine ? (win ? `${g.P(1 - me).name} concedeu a partida.` : "A partida foi encerrada.") : g.reason,
    sub: m.kind === "ranked" ? "Ranqueada" : m.kind === "casual" ? "Casual" : "Entre amigos",
    delta: m.kind === "ranked" ? delta : null,
    pack: m.kind === "ranked" && win,
    xp: N.grantXp("online", null, id),
    again: m.kind === "ranked" ? () => ranked() : m.kind === "casual" ? () => casual() : () => rematchFlow(id, g.P(1 - me).name),
    rematchOf: m.kind === "friend" ? { id, opp: g.P(1 - me).name } : null,
  });
}

const needXp = (lv) => 100 + 20 * (lv - 1);

// XP no fim da partida: barra enche com "tique", sobe de nível com festa e mostra os bônus.
async function revealXp(root, xpP) {
  const box = root.querySelector(".res-xp");
  let r;
  try { r = await xpP; } catch { return; }
  if (!r || !box || !box.isConnected) return;
  const p = S.profile;
  if (p) Object.assign(p, { xp: r.xp, level: r.level, streak: r.streak });
  N.packStatus().then(setPack).catch(() => {});
  N.getProfile().then((np) => { if (np) S.profile = np; }).catch(() => {});
  let lv = r.level, xp = r.xp - r.gain;
  while (xp < 0 && lv > 1) { lv--; xp += needXp(lv); }
  xp = Math.max(0, xp);
  const tags = [];
  if (r.streak > 1 && r.result === 1) tags.push(`<span class="xt hot">${r.streak} vitórias seguidas</span>`);
  if (r.daily) tags.push(`<span class="xt gold">Primeira vitória do dia · +1 pacote</span>`);
  box.innerHTML = `<div class="rx-top"><span class="rx-lv">Nível <b>${lv}</b></span><span class="rx-gain">+<b>0</b> XP</span></div>
    <span class="xpbar big"><i></i></span><div class="rx-tags">${tags.join("")}</div>`;
  box.hidden = false;
  const bar = box.querySelector(".xpbar i"), lvEl = box.querySelector(".rx-lv b"), gEl = box.querySelector(".rx-gain b");
  const set = () => { bar.style.width = `${Math.min(100, (100 * xp) / needXp(lv))}%`; };
  set();
  if (F.reduced()) { xp = r.xp; lv = r.level; gEl.textContent = r.gain; lvEl.textContent = lv; set(); return; }
  await F.wait(500);
  const step = Math.max(1, Math.round(r.gain / 24));
  for (let got = 0, i = 0; got < r.gain && box.isConnected; i++) {
    const d = Math.min(step, r.gain - got);
    got += d; xp += d;
    if (xp >= needXp(lv)) {
      xp -= needXp(lv); lv++;
      lvEl.textContent = lv;
      sfx.levelUp();
      box.classList.add("lvup");
      const c = F.center(box);
      F.ring(c.x, c.y, "#ffb547", 420);
      F.burst(c.x, c.y, { color: "#ffb547", n: 40, spread: 220, size: 6, life: 1200 });
      F.floatText(lvEl, "NÍVEL " + lv + " · +1 PACOTE", "lead");
      set();
      await F.wait(900);
    }
    gEl.textContent = got;
    set();
    sfx.xp(i % 12);
    await F.wait(45);
  }
  box.querySelectorAll(".xt").forEach((t, i) => t.animate([{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "none" }], { duration: 320, delay: i * 160, fill: "backwards", easing: "cubic-bezier(.2,.9,.3,1.4)" }));
  if (r.daily) setTimeout(() => sfx.coin(), 200);
}

function showResult({ winner, g, me, reason, sub, delta, pack, again, xp, rematchOf }) {
  const win = winner === me, draw = winner === -1;
  const snap = g.snap();
  const rows = g.altars.map((A, i) => {
    const a = snap.tot[i][me], b = snap.tot[i][1 - me];
    return `<li class="${a > b ? "w" : b > a ? "l" : "t"}"><b>${esc(ALTAR_NAME(A.id))}</b><span>${a}<i>×</i>${b}</span></li>`;
  }).join("");
  const root = screen("result " + (win ? "won" : draw ? "draw" : "lost"), `
    <p class="res-sub">${esc(sub)}</p>
    <h1 class="res-t">${win ? "Vitória" : draw ? "Empate" : "Derrota"}</h1>
    <p class="res-why">${esc(reason || "")}</p>
    ${delta != null && !draw ? `<div class="res-elo ${win ? "up" : "down"}"><b>${win ? "+" : "−"}${Math.abs(delta)}</b><span>pontos de ranking</span></div>` : ""}
    ${S.online && S.profile && delta != null ? `<p class="res-acc">${rankOf(S.profile.elo)} · ${S.profile.elo}</p>` : ""}
    ${pack ? `<p class="res-pack">${LOGO}<span>+1 pacote pela vitória</span></p>` : ""}
    ${xp ? `<div class="res-xp" hidden></div>` : ""}
    <ul class="res-alts"><li class="hd"><b>Altar</b><span>Você × ${esc(g.P(1 - me).name)}</span></li>${rows}</ul>
    ${rematchOf ? `<p class="res-rm" hidden></p>` : ""}
    <div class="res-acts"><button class="btn ghost big" data-go="home">Início</button><button class="btn primary big" data-go="again">${rematchOf ? `Revanche contra ${esc(rematchOf.opp)}` : "Jogar de novo"}</button></div>`);
  bindGo(root, { again });
  if (rematchOf) watchRematch(root, rematchOf);
  (win ? sfx.win : sfx.lose)();
  if (xp) revealXp(root, xp);
  if (F.reduced()) return;
  const t = root.querySelector(".res-t");
  t.animate([{ letterSpacing: "0.4em", opacity: 0, filter: "blur(8px)" }, { letterSpacing: "0", opacity: 1, filter: "none" }], { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)" });
  root.querySelectorAll(".res-alts li:not(.hd)").forEach((li, i) => li.animate([{ opacity: 0, transform: "translateX(-16px)" }, { opacity: 1, transform: "none" }], { duration: 320, delay: 300 + i * 120, fill: "backwards" }));
  if (win) {
    const c = F.center(t);
    setTimeout(() => { F.ring(c.x, c.y, "#ffb547", 520); F.burst(c.x, c.y, { color: "#ffb547", n: 46, spread: 260, size: 6, life: 1300 }); }, 250);
  }
}

// ---------------------------------------------------------------- com um amigo
async function friend(code = null) {
  if (!S.online) return toast("Entre com um apelido para jogar online.");
  const root = screen("friend", `${topbar("Casual")}
    <section class="fr-grid three">
      <div class="fr-card fr-auto">
        <h3>Busca automática</h3>
        <p>Achamos um adversário para você, como na ranqueada, mas a partida não vale pontos de ranking.</p>
        <button class="btn primary big" data-go="casual">Procurar adversário</button>
      </div>
      <div class="fr-card">
        <h3>Criar sala</h3>
        <p>Você recebe um código de 5 letras. Mande para seu amigo ou compartilhe o link. Depois, a revanche é direto, sem código.</p>
        <button class="btn primary big" data-go="create">Criar sala</button>
      </div>
      <form class="fr-card" id="joinf">
        <h3>Entrar numa sala</h3>
        <label for="code">Código da sala</label>
        <input id="code" maxlength="6" placeholder="ABCDE" value="${esc(code || "")}" autocomplete="off" autocapitalize="characters" required>
        <button class="btn primary big" type="submit">Entrar</button>
      </form>
    </section>`);
  bindGo(root, { create: () => createRoomFlow(), casual: () => casual() });
  root.querySelector("#joinf").addEventListener("submit", async (e) => {
    e.preventDefault();
    const c = root.querySelector("#code").value.trim().toUpperCase();
    const r = await chooseDeck({ title: `Sala ${c}`, go: "Entrar na sala" });
    if (!r) return;
    try { const id = await N.joinRoom(c, r.deck.data); S.joinCode = null; startOnline(id); }
    catch (er) { toast(N.niceError(er), "bad"); }
  });
  if (code) setTimeout(() => root.querySelector("#joinf button")?.click(), 50);
}

async function createRoomFlow() {
  const r = await chooseDeck({ title: "Criar sala", go: "Criar sala" });
  if (!r) return;
  let room;
  try { room = await N.createRoom(r.deck.data, 5); } catch (e) { return toast(N.niceError(e), "bad"); }
  const url = `${location.origin}${location.pathname}?sala=${room.code}`;
  const root = screen("waiting", `${topbar("Sala criada", "friend")}
    <div class="wait-box">
      <p>Mande este código para seu amigo</p>
      <div class="room-code">${room.code.split("").map((c) => `<span>${c}</span>`).join("")}</div>
      <div class="wait-acts">
        <button class="btn primary" data-go="share">${navigator.share ? "Compartilhar link" : "Copiar link"}</button>
        <button class="btn ghost" data-go="copy">Copiar código</button>
      </div>
      <div class="pulse-tri">${LOGO}</div>
      <p class="wait-t">Esperando o adversário entrar…</p>
    </div>`);
  bindGo(root, {
    share: async () => {
      if (navigator.share) { try { await navigator.share({ title: "Limiar", text: `Vamos jogar Limiar? Sala ${room.code}`, url }); } catch {} }
      else { await navigator.clipboard?.writeText(url).catch(() => {}); toast("Link copiado."); }
    },
    copy: async () => { await navigator.clipboard?.writeText(room.code).catch(() => {}); toast("Código copiado."); },
  });
  const stop = N.watchRoom(room.id, () => { stop(); sfx.turn(); startOnline(room.id); });
  cleanup.push(stop);
}

// ---------------------------------------------------------------- ranqueada
function ranked() { return queueFlow("ranked"); }
function casual() { return queueFlow("casual"); }

// Busca automática de adversário. Ranqueada junta por Elo e vale pontos; casual junta quem chegar primeiro.
async function queueFlow(kind) {
  if (!S.online) return toast("Entre com um apelido para jogar online.");
  const rk = kind === "ranked";
  const r = await chooseDeck({ title: rk ? "Partida ranqueada" : "Partida casual", go: "Procurar adversário" });
  if (!r) return;
  const enqueue = () => (rk ? N.queueRanked(r.deck.data) : N.queueMatch(r.deck.data, "casual"));
  let mid;
  try { mid = await enqueue(); } catch (e) { return toast(N.niceError(e), "bad"); }
  if (mid) return startOnline(mid);
  const t0 = Date.now();
  const root = screen("queue", `${topbar(rk ? "Ranqueada" : "Casual", rk ? "home" : "friend")}
    <div class="wait-box">
      <div class="scan">${rupturaSVG(0, 5, "big")}<i></i></div>
      <p class="wait-t">${rk ? `Procurando adversário perto de ${S.profile.elo} pontos` : "Procurando adversário. Esta partida não vale pontos de ranking."}</p>
      <p class="q-time" id="qtime">0:00</p>
      <p class="hint">Pode levar um tempo quando há pouca gente online. Chame um amigo para a fila.</p>
      <button class="btn ghost" data-go="cancel">Cancelar</button>
    </div>`);
  let alive = true, busy = false, n = 0;
  const iv = setInterval(async () => {
    const el = root.querySelector("#qtime");
    if (el) el.textContent = fmtTime((Date.now() - t0) / 1000);
    if (busy || !alive) return;
    busy = true;
    try {
      n++;
      const id = n % 10 === 0 ? await enqueue() : await N.pollQueue();
      if (id && alive) { alive = false; clearInterval(iv); sfx.turn(); buzz(40); return startOnline(id); }
    } catch {}
    busy = false;
  }, 2000);
  cleanup.push(() => { alive = false; clearInterval(iv); });
  bindGo(root, {
    cancel: async () => {
      alive = false;
      clearInterval(iv);
      const id = await N.pollQueue().catch(() => null);
      if (id) return startOnline(id);
      await N.leaveQueue();
      home();
    },
    home: async () => { alive = false; clearInterval(iv); const id = await N.pollQueue().catch(() => null); if (id) return startOnline(id); await N.leaveQueue(); home(); },
    friend: async () => { alive = false; clearInterval(iv); const id = await N.pollQueue().catch(() => null); if (id) return startOnline(id); await N.leaveQueue(); friend(); },
  });
}

// ---------------------------------------------------------------- revanche
// No início: convite de revanche de um amigo que ainda está esperando.
function homeRematch(root) {
  let alive = true;
  const check = async () => {
    if (!alive || !root.isConnected) return;
    const p = await N.pendingRematch();
    if (!alive || !root.isConnected || !p || root.querySelector(".resume.rm")) return;
    const b = document.createElement("button");
    b.className = "resume rm";
    b.innerHTML = `<span class="dot"></span>${esc(p.nick)} quer revanche. Toque para jogar`;
    b.addEventListener("click", async () => {
      unlockAudio();
      b.disabled = true;
      try { const r = await N.rematch(p.of); if (r.status === "playing") { sfx.turn(); return startOnline(r.id); } }
      catch (e) { toast(N.niceError(e), "bad"); }
      b.remove();
    });
    root.querySelector(".home-top").after(b);
    sfx.coin();
  };
  const iv = setInterval(check, 4000);
  check();
  cleanup.push(() => { alive = false; clearInterval(iv); });
}

// Na tela de resultado: avisa quando o amigo já pediu revanche (aí o botão entra direto).
function watchRematch(root, { id, opp }) {
  const note = root.querySelector(".res-rm"), btn = root.querySelector('[data-go="again"]');
  let alive = true;
  const check = async () => {
    if (!alive || !root.isConnected) return;
    const p = await N.pendingRematch(id);
    if (!alive || !root.isConnected || !p) return;
    alive = false;
    note.hidden = false;
    note.textContent = `${opp} quer jogar de novo.`;
    btn.textContent = "Aceitar revanche";
    btn.classList.add("rm-ready");
    sfx.coin();
    buzz(30);
  };
  const iv = setInterval(check, 2500);
  check();
  cleanup.push(() => { alive = false; clearInterval(iv); });
}

// Revanche contra o mesmo amigo, com o mesmo baralho e sem código.
async function rematchFlow(prevId, opp) {
  let r;
  try { r = await N.rematch(prevId); } catch (e) { toast(N.niceError(e), "bad"); return friend(); }
  if (r.status === "playing") { sfx.turn(); return startOnline(r.id); }
  const root = screen("waiting", `${topbar("Revanche", "home")}
    <div class="wait-box">
      <div class="pulse-tri">${LOGO}</div>
      <p class="wait-t">Esperando ${esc(opp)} aceitar a revanche…</p>
      <p class="hint">${esc(opp)} recebe o convite na tela de resultado ou no início. Se precisar, o código da sala é <b>${esc(r.code)}</b>.</p>
      <button class="btn ghost" data-go="cancel">Cancelar</button>
    </div>`);
  const stop = N.watchRoom(r.id, () => { stop(); sfx.turn(); buzz(40); startOnline(r.id); });
  cleanup.push(stop);
  const leave = async (to) => { stop(); await N.cancelRoom(r.id); to(); };
  bindGo(root, { cancel: () => leave(home), home: () => leave(home) });
}

// ---------------------------------------------------------------- pacotes
async function openPackFlow(demo) {
  let cards = Array.isArray(demo) ? demo : null;
  if (!cards) {
    if (!S.online) return;
    try { cards = await N.openPack(); } catch (e) { toast(N.niceError(e), "bad"); return; }
    N.packStatus().then(setPack).catch(() => {});
  }
  for (const c of cards) {
    const cur = S.coll[c.id] || { qty: 0, foil: 0 };
    S.coll[c.id] = { qty: cur.qty + 1, foil: cur.foil + (c.foil ? 1 : 0) };
  }
  cards.sort((a, b) => RAR_ORDER[a.rarity] - RAR_ORDER[b.rarity]);
  const best = cards[cards.length - 1].rarity;
  const root = screen("packscr", `
    <div class="pk-stage">
      <button class="pack" data-go="tear" style="--rc:${RAR_COLOR[best]}">
        <span class="pk-sheen"></span>
        <span class="pk-logo">${LOGO}</span>
        <b class="pk-name">Limiar</b>
        <span class="pk-n">3 cartas</span>
        <span class="pk-cut"></span>
      </button>
      <div class="pk-row" hidden></div>
    </div>
    <p class="pk-hint">Toque no pacote para abrir</p>
    <div class="pk-foot" hidden></div>`);
  const stage = root.querySelector(".pk-stage");
  const pack = root.querySelector(".pack");
  const row = root.querySelector(".pk-row");
  const hint = root.querySelector(".pk-hint");
  const foot = root.querySelector(".pk-foot");
  let opened = false, flipped = 0;
  if (!F.reduced()) pack.animate([{ transform: "translateY(40px) scale(.8)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 450, easing: "cubic-bezier(.2,.9,.3,1.2)" });

  const reveal = async (el) => {
    if (el.classList.contains("flipped")) return;
    const c = cards[+el.dataset.i];
    el.classList.add("flipped");
    flipped++;
    sfx.reveal(c.rarity);
    const ctr = F.center(el);
    if (c.rarity === "lendaria") {
      buzz(80);
      F.flash("#ffb547", 0.45);
      F.shake(document.body, 8);
      F.burst(ctr.x, ctr.y, { color: "#ffb547", n: 60, spread: 260, size: 6, life: 1400 });
      F.ring(ctr.x, ctr.y, "#ffb547", 520);
    } else if (c.rarity === "rara") {
      buzz(30);
      F.burst(ctr.x, ctr.y, { color: "#5b9bff", n: 28, spread: 150, size: 5 });
      F.ring(ctr.x, ctr.y, "#5b9bff", 300);
    } else if (c.rarity === "incomum") F.burst(ctr.x, ctr.y, { color: "#5fc8b4", n: 12, spread: 90, size: 4 });
    if (flipped === cards.length) {
      await F.wait(500);
      const left = S.pack?.tokens ?? 0;
      foot.innerHTML = `<button class="btn ghost" data-go="home">Início</button><button class="btn ghost" data-go="collection">Ver coleção</button>${left > 0 ? `<button class="btn primary" data-go="openPackFlow">Abrir outro (${left})</button>` : ""}`;
      foot.hidden = false;
      hint.textContent = left > 0 ? "" : "Próximo pacote em até 2 horas. Vitórias ranqueadas dão pacotes extras.";
      foot.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 300 });
    }
  };

  bindGo(root, {
    tear: async () => {
      if (opened) return;
      opened = true;
      hint.textContent = "";
      const red = F.reduced();
      for (let i = 0; i < 3; i++) {
        sfx.packShake();
        if (!red) await pack.animate([{ transform: "rotate(0)" }, { transform: `rotate(${(i + 1) * 2.2}deg) scale(${1 + i * 0.03})` }, { transform: `rotate(${-(i + 1) * 2.2}deg) scale(${1 + i * 0.03})` }, { transform: "rotate(0)" }], { duration: 260 - i * 40 }).finished;
        pack.style.setProperty("--glow", String((i + 1) / 3));
      }
      sfx.packTear();
      buzz(30);
      const r = pack.getBoundingClientRect();
      const ctr = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      F.flash(RAR_COLOR[best], best === "lendaria" ? 0.6 : 0.3);
      F.burst(ctr.x, r.top + r.height * 0.18, { color: "#ebe5d8", n: 24, spread: 120, size: 4 });
      if (!red) {
        const top = pack.cloneNode(true), bot = pack.cloneNode(true);
        for (const [h, clip, to] of [[top, "inset(0 0 82% 0)", "translate(40px,-160px) rotate(24deg)"], [bot, "inset(18% 0 0 0)", "translate(0,140%) rotate(-6deg)"]]) {
          Object.assign(h.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", margin: 0, clipPath: clip, zIndex: 40 });
          document.body.appendChild(h);
          h.animate([{ transform: "none", opacity: 1 }, { transform: to, opacity: 0 }], { duration: 650, easing: "cubic-bezier(.4,0,.6,1)" }).onfinish = () => h.remove();
        }
      }
      pack.remove();
      row.innerHTML = cards.map((c, i) => `<button class="pk-card r-${c.rarity}" data-i="${i}" style="--rc:${RAR_COLOR[c.rarity]}">
        <span class="pkc-in"><span class="pkc-back">${cardBack("", "sz-m")}</span><span class="pkc-front">${cardHTML(c.id, { size: "m", foil: c.foil })}${c.new ? `<i class="pk-new">Nova</i>` : ""}${c.foil ? `<i class="pk-foil">Brilhante</i>` : ""}<i class="pk-rar">${RARITY_NAME[c.rarity]}</i></span></span>
      </button>`).join("");
      row.hidden = false;
      if (!red) {
        row.querySelectorAll(".pk-card").forEach((el, i) => {
          const b = el.getBoundingClientRect();
          el.animate([{ transform: `translate(${ctr.x - b.left - b.width / 2}px, ${ctr.y - b.top - b.height / 2}px) scale(.5)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 520, delay: i * 110, easing: "cubic-bezier(.2,.9,.3,1.15)", fill: "backwards" });
        });
      }
      hint.innerHTML = `Toque nas cartas para revelar <button class="linkbtn" data-go="all">Revelar todas</button>`;
      stage.classList.add("open");
    },
    all: async () => {
      for (const el of row.querySelectorAll(".pk-card:not(.flipped)")) { await reveal(el); await F.wait(F.reduced() ? 0 : 380); }
    },
  });
  row.addEventListener("click", (e) => {
    const el = e.target.closest(".pk-card");
    if (!el) return;
    if (el.classList.contains("flipped")) return openCardModal(cards[+el.dataset.i].id);
    reveal(el);
  });
}

function openCardModal(id) {
  const d = DEFS[id];
  const o = owned(id), got = S.coll[id]?.qty || 0;
  modal(`<div class="cm">${cardHTML(id, { size: "l", foil: (S.coll[id]?.foil || 0) > 0, lazy: false })}
    <div class="cm-info"><h3>${esc(d.name)}</h3>
    <p class="cm-st"><span class="cm-c">${d.cost}</span> de custo · <span class="cm-p">${d.pow}</span> de força</p>
    <p>${esc(d.text || "Sem habilidade: só força.")}</p>
    <p class="hint">${isStarter(id) ? "Todo jogador já começa com esta carta." : o ? `Você ganhou esta carta${got > 1 ? ` ${got} vezes` : ""} em pacotes.` : "Você ainda não tem esta carta. Ela pode sair nos pacotes."} Cada carta entra uma vez por baralho.</p></div></div>`, { cls: "cardview" });
}

// ---------------------------------------------------------------- coleção
function collection() {
  const f = { s: "all", rar: "all", mine: false };
  const root = screen("coll", `${topbar("Coleção")}
    <div class="coll-head">
      <p class="coll-prog" id="cprog"></p>
      <div class="filters" id="cfil"></div>
    </div>
    <div class="cgrid" id="cgrid"></div>`);
  const total = POOL.length;
  const have = POOL.filter((d) => owned(d.id) > 0).length;
  root.querySelector("#cprog").innerHTML = `<b>${have}</b> de ${total} personagens<span class="bar"><i style="width:${(have / total) * 100}%"></i></span>`;
  const chips = (key, opts) => `<div class="chips" data-f="${key}">${opts.map(([v, l]) => `<button class="${f[key] === v ? "on" : ""}" data-v="${v}">${esc(l)}</button>`).join("")}</div>`;
  const draw = () => {
    root.querySelector("#cfil").innerHTML =
      chips("s", [["all", "Todas as seitas"], ...Object.values(SEITAS).map((x) => [x.id, x.name])]) +
      chips("rar", [["all", "Todas as raridades"], ...Object.entries(RARITY_NAME)]) +
      `<label class="chk"><input type="checkbox" ${f.mine ? "checked" : ""} data-mine> Só as que tenho</label>`;
    const list = POOL.filter((d) => (f.s === "all" || d.s === f.s) && (f.rar === "all" || d.rarity === f.rar) && (!f.mine || owned(d.id) > 0))
      .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
    root.querySelector("#cgrid").innerHTML = list.map((d) => {
      const o = owned(d.id);
      return `<button class="cslot ${o ? "" : "missing"}" data-id="${d.id}">${cardHTML(d.id, { size: "m", foil: (S.coll[d.id]?.foil || 0) > 0 })}${o ? "" : `<i class="lock">Pacotes</i>`}</button>`;
    }).join("") || `<p class="empty">Nenhuma carta com esses filtros.</p>`;
  };
  draw();
  bindGo(root);
  root.addEventListener("click", (e) => {
    const c = e.target.closest("[data-f] [data-v]");
    if (c) { f[c.parentElement.dataset.f] = c.dataset.v; sfx.tap(); return draw(); }
    const s = e.target.closest(".cslot");
    if (s) openCardModal(s.dataset.id);
  });
  root.addEventListener("change", (e) => { if (e.target.matches("[data-mine]")) { f.mine = e.target.checked; draw(); } });
}

// ---------------------------------------------------------------- baralhos
function decksScreen() {
  const list = allDecks();
  const root = screen("decks", `${topbar("Baralhos")}
    <p class="lede">Um baralho tem ${DECK_SIZE} personagens diferentes. Os três iniciais são de todos; copie um e troque cartas pelas que você ganhou nos pacotes.</p>
    <div class="dlist">${list.map((d) => {
      const errs = d.starter ? [] : deckErrors(d.data);
      const sk = deckSeita(d.data);
      return `<div class="drow a-${sk}">
        <span class="dt-face">${deckFace(d.data)}</span>
        <span class="dt-t"><b>${esc(d.name)}</b><small>${d.starter ? "Inicial" : errs.length ? `Incompleto: ${esc(errs[0])}` : "Pronto para jogar"} · ${esc(SEITAS[sk].name)}</small></span>
        <span class="dr-acts">${d.starter ? `<button class="btn sm" data-copy="${esc(d.id)}">Copiar e editar</button>` : `<button class="btn sm" data-edit="${esc(d.id)}">Editar</button><button class="btn sm ghost" data-del="${esc(d.id)}" aria-label="Apagar">Apagar</button>`}</span>
      </div>`;
    }).join("")}</div>`);
  bindGo(root);
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copy],[data-edit],[data-del]");
    if (!b) return;
    sfx.tap();
    if (b.dataset.copy) {
      const d = list.find((x) => x.id === b.dataset.copy);
      return builder({ id: null, name: `${d.name} (meu)`, data: { cards: [...d.data.cards] } });
    }
    if (b.dataset.edit) {
      const d = list.find((x) => x.id === b.dataset.edit);
      return builder({ id: d.id, name: d.name, data: { cards: [...(d.data.cards || [])] } });
    }
    if (b.dataset.del) {
      if (!await confirmBox("Apagar baralho?", "Essa ação não pode ser desfeita.", "Apagar", true)) return;
      try {
        if (S.online) { await N.deleteDeck(b.dataset.del); S.decks = S.decks.filter((x) => x.id !== b.dataset.del); }
        else setLocalDecks(localDecks().filter((x) => x.id !== b.dataset.del));
        decksScreen();
      } catch (er) { toast(N.niceError(er), "bad"); }
    }
  });
}

function builder(deck) {
  const d = deck.data;
  const f = { s: "all" };
  let tab = "pool";
  const root = screen("builder", `${topbar("Montar baralho", "decksScreen")}
    <div class="bd-tabs"><button data-tab="pool" class="on">Adicionar cartas</button><button data-tab="deck">Seu baralho <b id="bdcount"></b></button></div>
    <div class="bd">
      <section class="bd-pool"><div class="filters" id="bfil"></div><div class="cgrid sm" id="bpool"></div></section>
      <aside class="bd-deck" id="bdeck"></aside>
    </div>`);
  const draw = () => {
    root.querySelector("#bdcount").textContent = `${d.cards.length}/${DECK_SIZE}`;
    root.querySelector(".bd").dataset.tab = tab;
    root.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    const chips = (key, opts) => `<div class="chips" data-f="${key}">${opts.map(([v, l]) => `<button class="${f[key] === v ? "on" : ""}" data-v="${v}">${esc(l)}</button>`).join("")}</div>`;
    root.querySelector("#bfil").innerHTML = chips("s", [["all", "Todas"], ...Object.values(SEITAS).map((x) => [x.id, x.name])]);
    const pool = POOL.filter((x) => owned(x.id) > 0 && (f.s === "all" || x.s === f.s)).sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
    root.querySelector("#bpool").innerHTML = pool.map((x) => `<button class="cslot ${d.cards.includes(x.id) ? "inb" : ""}" data-add="${x.id}">${cardHTML(x.id, { size: "m" })}${d.cards.includes(x.id) ? `<i class="in-deck">No baralho</i>` : ""}</button>`).join("");
    const errs = deckErrors(d);
    const sorted = [...d.cards].sort((a, b) => DEFS[a].cost - DEFS[b].cost || DEFS[a].name.localeCompare(DEFS[b].name));
    const curve = [1, 2, 3, 4, 5, 6].map((c) => d.cards.filter((id) => DEFS[id].cost === c).length);
    const max = Math.max(3, ...curve);
    root.querySelector("#bdeck").innerHTML = `
      <label class="bd-lbl" for="dname">Nome</label><input id="dname" maxlength="40" value="${esc(deck.name)}">
      <div class="bd-meters"><span class="${d.cards.length === DECK_SIZE ? "ok" : ""}">Cartas <b>${d.cards.length}</b>/${DECK_SIZE}</span></div>
      <div class="curve" aria-label="Cartas por custo">${curve.map((n, i) => `<span><i style="height:${Math.round((n / max) * 46)}px"></i><b>${i + 1}</b></span>`).join("")}</div>
      <p class="hint">Custo das cartas. Tenha algumas baratas para os primeiros turnos.</p>
      <div class="bd-list"><ul>${sorted.map((id) => `<li class="${affClass(DEFS[id])}">
        <button class="bd-rm" data-rm="${id}" aria-label="Tirar">−</button>
        <span class="bd-n">${DEFS[id].cost}</span><span class="bd-name">${esc(DEFS[id].name)}</span><span class="bd-cost">força ${DEFS[id].pow}</span>
      </li>`).join("") || `<li class="empty">Toque nas cartas para adicionar.</li>`}</ul></div>
      ${errs.length ? `<ul class="bd-errs">${errs.slice(0, 3).map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : `<p class="bd-ok">Baralho válido.</p>`}
      <button class="btn primary big" data-save ${errs.length ? "disabled" : ""}>Salvar baralho</button>`;
  };
  draw();
  bindGo(root);
  root.addEventListener("input", (e) => { if (e.target.id === "dname") deck.name = e.target.value; });
  root.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-tab],[data-f] [data-v],[data-add],[data-rm],[data-save]");
    if (!t) return;
    if (t.dataset.tab) { tab = t.dataset.tab; sfx.tap(); return draw(); }
    if (t.dataset.v) { f[t.parentElement.dataset.f] = t.dataset.v; sfx.tap(); return draw(); }
    if (t.dataset.add) {
      const id = t.dataset.add;
      if (d.cards.includes(id)) { d.cards.splice(d.cards.indexOf(id), 1); sfx.tap(); return draw(); }
      if (d.cards.length >= DECK_SIZE) { toast(`O baralho já tem ${DECK_SIZE} cartas. Tire uma antes.`); return; }
      d.cards.push(id);
      sfx.card();
      draw();
      const k = root.querySelector(`[data-add="${id}"] .card`);
      if (k && !F.reduced()) k.animate([{ transform: "scale(.92)" }, { transform: "none" }], { duration: 160 });
      return;
    }
    if (t.dataset.rm) { d.cards.splice(d.cards.indexOf(t.dataset.rm), 1); sfx.tap(); return draw(); }
    if (t.hasAttribute("data-save")) {
      const name = (deck.name || "").trim() || "Meu baralho";
      t.disabled = true;
      try {
        if (S.online) {
          const id = await N.saveDeck(deck.id, name, { cards: d.cards });
          S.decks = await N.getDecks();
          S.deckPick = id;
        } else {
          const all = localDecks();
          const id = deck.id || "local:" + Date.now().toString(36);
          const i = all.findIndex((x) => x.id === id);
          const row = { id, name, data: { cards: d.cards } };
          if (i >= 0) all[i] = row; else all.unshift(row);
          setLocalDecks(all);
          S.deckPick = id;
        }
        localStorage.setItem("limiar.deck", S.deckPick);
        toast("Baralho salvo.");
        sfx.protect();
        decksScreen();
      } catch (er) { toast(N.niceError(er), "bad"); t.disabled = false; }
    }
  });
}

// ---------------------------------------------------------------- ranking
async function ranking() {
  const root = screen("rank", `${topbar("Ranking")}<div class="rk-me" id="rkme"></div><ol class="rk-list" id="rkl"><li class="empty">Carregando…</li></ol>`);
  bindGo(root, { password: () => passwordModal(), logout: () => logout() });
  if (S.online && S.profile) {
    const p = S.profile;
    root.querySelector("#rkme").innerHTML = `<div class="rk-card"><span class="rk-tri">${rupturaSVG(Math.min(5, Math.max(0, Math.floor((p.elo - 850) / 150))), 5)}</span><div><b>${esc(p.nick)}</b><p>${rankOf(p.elo)} · ${p.elo} pontos</p><small>${p.wins} vitórias · ${p.losses} derrotas · ${p.packs_opened} pacotes abertos</small>
      <div class="rk-acc"><button class="btn sm" data-go="password">${!N.hasPassword(S.user) ? "Criar senha" : "Trocar senha"}</button><button class="btn sm ghost" data-go="logout">Sair da conta</button></div></div></div>
      <p class="rk-ladder">${RANKS.slice().reverse().map(([m, n]) => `<span class="${p.elo >= m ? "on" : ""}">${n}<small>${m}</small></span>`).join("")}</p>`;
  }
  try {
    const rows = await N.leaderboard();
    const el = root.querySelector("#rkl");
    if (!rows.length) { el.innerHTML = `<li class="empty">Ninguém jogou uma ranqueada ainda. A primeira vitória põe você no topo.</li>`; return; }
    el.innerHTML = rows.map((r, i) => `<li class="${S.profile && r.nick === S.profile.nick ? "me" : ""} ${i < 3 ? "top" + (i + 1) : ""}">
      <span class="rk-pos">${i + 1}</span><span class="rk-nick">${esc(r.nick)}<small>${rankOf(r.elo)}</small></span>
      <span class="rk-wl">${r.wins}V ${r.losses}D</span><span class="rk-elo">${r.elo}</span></li>`).join("");
  } catch (e) {
    root.querySelector("#rkl").innerHTML = `<li class="empty">${esc(S.online ? N.niceError(e) : "O ranking aparece quando você entra com um apelido.")}</li>`;
  }
}

// ---------------------------------------------------------------- regras
function rules() {
  const root = screen("rules", `${topbar("Como jogar")}
    <article class="rules-a">
      <section><h3>Em uma frase</h3><p>São <b>6 turnos</b> e <b>3 altares</b>. No fim, quem tiver <b>mais força em 2 dos 3 altares</b> vence. Empatou nos altares? Ganha quem somar mais força no total.</p></section>
      <section><h3>Cada turno</h3><ul>
        <li>Você ganha <b>energia igual ao número do turno</b> (turno 1 = 1, turno 6 = 6) e compra 1 carta.</li>
        <li>Toque numa carta e depois num altar para colocá-la do seu lado. O número azul é o <b>custo</b>; o laranja é a <b>força</b>.</li>
        <li>Toque em <b>Revelar</b>. Os dois escolhem em segredo e as cartas viram juntas. Quem está vencendo mais altares revela primeiro.</li>
        <li>Energia que sobra não acumula. Cabem 4 personagens de cada lado por altar.</li></ul></section>
      <section><h3>Habilidades</h3><p><b>Ao revelar</b> acontece uma vez, quando a carta vira (ex.: tirar força de um inimigo no mesmo altar). As outras valem enquanto a carta estiver lá (ex.: aliados aqui ganham +1).</p></section>
      <section><h3>Altares</h3><p>Três altares são sorteados por partida, cada um com uma regra: bônus para uma seita, para cartas baratas ou caras, só 2 vagas, ou fecha depois do turno 4. Leia a placa no meio do altar.</p></section>
      <section><h3>As três seitas</h3>${Object.values(SEITAS).map((x) => `<p class="a-${x.id}"><b>${esc(x.name)}</b> · ${esc(x.cult)}. ${esc(x.blurb)}</p>`).join("")}</section>
      <section><h3>Online</h3><p>Ranqueadas valem pontos e a vitória dá 1 pacote extra. Todo jogador ganha 1 pacote a cada 2 horas (acumula até 3). Cada pacote tem 3 cartas e prefere as que você ainda não tem. Online, cada turno tem 60 segundos.</p></section>
      <section><h3>Baralhos</h3><p>${DECK_SIZE} personagens diferentes. Todos começam com as cartas comuns e incomuns; raras e lendárias saem nos pacotes.</p></section>
    </article>`);
  bindGo(root);
}

// ---------------------------------------------------------------- início do app
for (const ev of ["pointerdown", "touchend", "keydown"]) window.addEventListener(ev, unlockAudio, { passive: true });
music.mood = "menu";
document.addEventListener("visibilitychange", () => { if (!document.hidden) unlockAudio(); });
boot();
