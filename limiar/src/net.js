// Servidor (Supabase): conta por apelido, coleção, pacotes, salas, fila e partidas.
import { createClient } from "@supabase/supabase-js";

export const SB_URL = "https://sbccdwjbdfldaulcopsi.supabase.co";
export const SB_KEY = "sb_publishable_vDmra-jI8SkTRdBz0X9Rog_vty4G2BA";

export const sb = createClient(SB_URL, SB_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: "limiar.auth" },
  realtime: { params: { eventsPerSecond: 20 } },
});

const ERR = {
  "apelido em uso": "Esse apelido já tem dono. Tente outro.",
  "sem pacotes": "Nenhum pacote disponível agora.",
  "sala não encontrada": "Sala não encontrada. Confira o código ou peça um novo.",
  anonymous_provider_disabled: "O servidor ainda não aceita entradas por apelido. O dono do jogo precisa ligar o login anônimo no Supabase.",
  "Invalid login credentials": "Usuário ou senha incorretos.",
  "Anonymous sign-ins are disabled": "O servidor ainda não aceita entradas por apelido. O dono do jogo precisa ligar o login anônimo no Supabase.",
};
export function niceError(e) {
  const m = e?.message || String(e);
  for (const [k, v] of Object.entries(ERR)) if (m.includes(k)) return v;
  if (/Failed to fetch|NetworkError|network/i.test(m)) return "Sem conexão com o servidor. Verifique a internet.";
  if (m.includes("profiles_nick_check")) return "Use de 3 a 16 letras, números ou _.";
  return m.replace(/^.*?:\s*/, "");
}

async function rpc(name, args = {}) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}

export async function currentUser() {
  const { data } = await sb.auth.getSession();
  return data.session?.user || null;
}
export async function signIn() {
  const u = await currentUser();
  if (u) return u;
  const { data, error } = await sb.auth.signInAnonymously();
  if (error) throw error;
  return data.user;
}
export async function getProfile() {
  const u = await currentUser();
  if (!u) return null;
  const { data, error } = await sb.from("profiles").select("*").eq("id", u.id).maybeSingle();
  if (error) throw error;
  return data;
}
export const createProfile = (nick) => rpc("ensure_profile", { p_nick: nick });

// Usuário e senha: o "e-mail" é interno, derivado do apelido (ninguém recebe e-mail).
export const emailFor = (nick) => "u" + [...new TextEncoder().encode(nick.trim().toLowerCase())].map((b) => b.toString(16).padStart(2, "0")).join("") + "@jogador.limiar-jogo.vercel.app";
export async function loginPassword(nick, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email: emailFor(nick), password });
  if (error) throw error;
  return data.user;
}
export async function setPassword(password) {
  const { data, error } = await sb.functions.invoke("conta", { body: { password } });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return data;
}
// salvar a senha encerra a sessão anônima no servidor: entra de novo já com usuário e senha
export async function setPasswordAndLogin(nick, password) {
  await setPassword(password);
  return loginPassword(nick, password);
}
// usuário direto do servidor (a sessão em cache pode ainda dizer "anônimo")
export async function freshUser() {
  const { data } = await sb.auth.getUser();
  return data.user || (await currentUser());
}
export const hasPassword = (u) => !!u && (!u.is_anonymous || !!u.email);
export async function nickTaken(nick) {
  const { data } = await sb.from("profiles").select("id").ilike("nick", nick.replace(/[\\%_]/g, (m) => "\\" + m)).limit(1);
  return !!data?.length;
}
export async function signOut() { await sb.auth.signOut().catch(() => {}); }

export async function getCollection() {
  const { data, error } = await sb.from("collection").select("card_id, qty, foil");
  if (error) throw error;
  return Object.fromEntries(data.map((r) => [r.card_id, { qty: r.qty, foil: r.foil }]));
}
export async function getDecks() {
  const { data, error } = await sb.from("decks").select("*").order("updated_at", { ascending: false });
  if (error) throw error;
  return data;
}
export const saveDeck = (id, name, data) => rpc("save_deck", { p_id: id, p_name: name, p_data: data });
export async function deleteDeck(id) {
  const { error } = await sb.from("decks").delete().eq("id", id);
  if (error) throw error;
}
export const packStatus = () => rpc("pack_status");
export const grantXp = (mode, result, match = null) => rpc("grant_xp", { p_mode: mode, p_result: result, p_match: match });
export const openPack = () => rpc("open_pack");
export const createRoom = (deck, goal) => rpc("create_room", { p_deck: deck, p_goal: goal });
export const joinRoom = (code, deck) => rpc("join_room", { p_code: code, p_deck: deck });
export const queueRanked = (deck) => rpc("queue_ranked", { p_deck: deck });
export const queueMatch = (deck, kind) => rpc("queue_match", { p_deck: deck, p_kind: kind });
export const rematch = (id) => rpc("rematch", { p_match: id });
export const pendingRematch = (id = null) => rpc("pending_rematch", { p_match: id }).catch(() => null);
export const cancelRoom = (id) => rpc("cancel_room", { p_match: id }).catch(() => {});
export const pollQueue = () => rpc("poll_queue");
export const leaveQueue = () => rpc("leave_queue").catch(() => {});
export const reportResult = (id, winner) => rpc("report_result", { p_match: id, p_winner: winner });
export const claimAbandon = (id) => rpc("claim_abandon", { p_match: id });
export const heartbeat = (id) => rpc("heartbeat", { p_match: id });
export async function getMatch(id) {
  const { data, error } = await sb.from("matches").select("*").eq("id", id).single();
  if (error) throw error;
  return data;
}
export async function leaderboard() {
  const { data, error } = await sb.from("leaderboard").select("*");
  if (error) throw error;
  return data;
}
export async function myOpenMatch() {
  const u = await currentUser();
  if (!u) return null;
  const { data } = await sb.from("matches").select("id, status, code, kind, created_at").eq("status", "playing").or(`p0.eq.${u.id},p1.eq.${u.id}`).order("created_at", { ascending: false }).limit(1);
  const m = data?.[0];
  if (!m) return null;
  if (Date.now() - new Date(m.created_at).getTime() > 3 * 3600e3) return null;
  return m;
}

// Espera a sala ser preenchida (Realtime + consulta periódica de reserva).
export function watchRoom(id, onPlaying) {
  let done = false;
  const ch = sb.channel("room-" + id).on("postgres_changes", { event: "UPDATE", schema: "public", table: "matches", filter: `id=eq.${id}` }, (p) => {
    if (!done && p.new.status === "playing") { done = true; onPlaying(); }
  }).subscribe();
  const iv = setInterval(async () => {
    try { const m = await getMatch(id); if (!done && m.status === "playing") { done = true; onPlaying(); } } catch {}
  }, 2500);
  return () => { done = true; clearInterval(iv); sb.removeChannel(ch); };
}

// Canal da partida: guarda as jogadas de cada turno (uma por jogador) e entrega a quem pedir.
export class Link {
  constructor(matchId, me) {
    this.id = matchId;
    this.me = me;
    this.store = new Map();
    this.waiters = [];
    this.onStatus = null;
  }
  key(player, t) { return `${player}:${t}`; }
  async start() {
    await this.fetch();
    this.initial = this.store.size;
    this.ch = sb.channel("match-" + this.id)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "moves", filter: `match_id=eq.${this.id}` }, (p) => this.add(p.new))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "matches", filter: `id=eq.${this.id}` }, (p) => this.onStatus?.(p.new))
      .subscribe();
    this.poll = setInterval(() => this.fetch().catch(() => {}), 3000);
    this.hb = setInterval(async () => {
      try { const s = await heartbeat(this.id); this.onBeat?.(s); } catch {}
    }, 12000);
    heartbeat(this.id).then((s) => this.onBeat?.(s)).catch(() => {});
  }
  async fetch() {
    const { data, error } = await sb.from("moves").select("seq, player, t, payload").eq("match_id", this.id).order("seq");
    if (error) throw error;
    for (const r of data) this.add(r);
  }
  add(r) {
    const t = r.t ?? r.payload?.t;
    const k = this.key(r.player, t);
    if (this.store.has(k)) return;
    this.store.set(k, r.payload);
    const w = this.waiters;
    this.waiters = [];
    w.forEach((f) => f());
  }
  has(player, t) { return this.store.has(this.key(player, t)); }
  get(player, t) { return this.store.get(this.key(player, t)); }
  async wait(player, t) {
    while (!this.has(player, t)) await new Promise((r) => this.waiters.push(r));
    return this.get(player, t);
  }
  async push(t, plays) {
    const payload = { t, plays };
    this.store.set(this.key(this.me, t), payload);
    for (let i = 0; i < 6; i++) {
      try { await rpc("push_play", { p_match: this.id, p_t: t, p_payload: payload }); return; }
      catch (e) {
        if (/encerrada|já enviada/.test(e.message)) return;
        await new Promise((r) => setTimeout(r, 600 * (i + 1)));
      }
    }
  }
  stop() {
    clearInterval(this.poll);
    clearInterval(this.hb);
    if (this.ch) sb.removeChannel(this.ch);
    this.waiters.forEach((f) => f());
    this.waiters = [];
  }
}

// Controladores das partidas online. Cada turno: o jogador local escolhe e envia;
// o remoto só espera a jogada chegar. Ao recarregar, as jogadas salvas são refeitas.
export function onlineLocal(ui, link) {
  return {
    async plan(g, pid) {
      if (link.has(pid, g.t)) return link.get(pid, g.t).plays;
      ui.catchUp?.();
      const plays = await ui.plan(g, pid);
      await link.push(g.t, plays);
      return plays;
    },
  };
}
export function onlineRemote(ui, link) {
  return {
    async plan(g, pid) {
      if (link.has(pid, g.t)) return link.get(pid, g.t).plays;
      ui.catchUp?.();
      ui.setOppStatus?.("thinking");
      const p = await link.wait(pid, g.t);
      ui.setOppStatus?.("ready");
      return p.plays;
    },
  };
}
