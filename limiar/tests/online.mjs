// Teste online de ponta a ponta (usa o Supabase de verdade): dois navegadores entram com
// apelidos zzteste_*, um cria sala, o outro entra pelo link, jogam os 6 turnos e conferem o resultado.
// Uso: npm run build && node tests/online.mjs [url]   (depois apague as contas zzteste_ no banco)
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "tests/prints/online");
await mkdir(out, { recursive: true });
let base = process.argv[2];
let server;
if (!base) {
  server = createServer(async (req, res) => {
    const p = new URL(req.url, "http://x").pathname;
    try {
      const file = p.startsWith("/art/") ? join(root, "dist", p.replace(/\.\./g, "")) : join(root, "dist/index.html");
      const b = await readFile(file);
      res.writeHead(200, { "content-type": p.endsWith(".webp") ? "image/webp" : "text/html; charset=utf-8" });
      res.end(b);
    } catch { res.writeHead(404); res.end(); }
  }).listen(0);
  base = `http://localhost:${server.address().port}/`;
}

const browser = await chromium.launch();
const errors = [];
async function player(tag, opts) {
  const ctx = await browser.newContext({ ...opts, reducedMotion: "no-preference" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`[${tag}] ${e.message}`));
  return page;
}
async function login(page, url, nick) {
  await page.goto(url);
  await page.waitForSelector("#nick", { timeout: 20000 });
  await page.click('.nk-tabs [data-mode="signup"]');
  await page.fill("#nick", nick);
  await page.fill("#pass", "senha-teste-123");
  await page.click("#nickf button[type=submit]");
}

async function playMatch(page, tag, reloadAt = 0) {
  page.setDefaultTimeout(2500);
  let turns = 0;
  const end = Date.now() + 240000;
  while (Date.now() < end) {
    try {
      if (await page.locator(".result").count()) break;
      if (reloadAt && (await page.locator(".mt-turn b").textContent()) === String(reloadAt)) {
        reloadAt = 0;
        await page.reload();
        await page.waitForSelector(".mt", { timeout: 30000 });
        await page.screenshot({ path: join(out, `${tag}-recarregou.png`) });
        continue;
      }
      const co = page.locator(".coach [data-co=next]");
      if (await co.count()) { await co.click(); continue; }
      const go = page.locator('.mt-bar [data-act="go"]:not([disabled])');
      if (!(await go.count())) { await page.waitForTimeout(250); continue; }
      for (let k = 0; k < 4; k++) {
        const hc = page.locator(".mt-hand .hc:not(.cant)");
        const n = await hc.count();
        if (!n) break;
        await hc.nth(Math.floor(Math.random() * n)).click();
        const alts = page.locator(".alt.can");
        const m = await alts.count();
        if (!m) break;
        await alts.nth(Math.floor(Math.random() * m)).locator(".side.me").click({ force: true });
      }
      turns++;
      if (turns === 4) await page.screenshot({ path: join(out, `${tag}-turno4.png`) });
      await go.click();
      await page.waitForTimeout(400);
    } catch (e) { if (!/Timeout|detached|not attached|intercepts|outside/.test(e.message)) throw e; }
  }
  page.setDefaultTimeout(30000);
  await page.waitForSelector(".result", { timeout: 30000 });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: join(out, `${tag}-resultado.png`) });
  return { turns, title: await page.locator(".res-t").textContent(), why: await page.locator(".res-why").textContent(), alts: await page.locator(".res-alts").innerText() };
}

const sfx = Math.floor(Math.random() * 1e4);
const A = await player("A", { viewport: { width: 1280, height: 800 } });
const B = await player("B", { ...devices["iPhone 13"] });
await login(A, base, `zzteste_a${sfx}`);
await A.waitForSelector(".home", { timeout: 20000 });
// pacote
await A.click('[data-go="openPackFlow"]');
await A.waitForSelector(".pack");
await A.click(".pack");
await A.waitForSelector(".pk-card");
await A.click('[data-go="all"]');
await A.waitForSelector(".pk-foot:not([hidden])", { timeout: 15000 });
await A.screenshot({ path: join(out, "A-pacote.png") });
const got = await A.locator(".pk-card .cd-name").allTextContents();
await A.click('.pk-foot [data-go="home"]');
await A.waitForSelector(".home");
// sala
await A.click('[data-go="friend"]');
await A.click('[data-go="create"]');
await A.waitForSelector(".deckpick");
await A.click(".deckpick [data-ok]");
await A.waitForSelector(".room-code");
const code = (await A.locator(".room-code").innerText()).replace(/\s/g, "");
await login(B, `${base}?sala=${code}`, `zzteste_b${sfx}`);
await B.waitForSelector(".deckpick", { timeout: 20000 });
await B.click(".deckpick [data-deck='starter:K']");
await B.click(".deckpick [data-ok]");
await Promise.all([A.waitForSelector(".mt", { timeout: 30000 }), B.waitForSelector(".mt", { timeout: 30000 })]);
// B recarrega no meio do turno 2 para testar a retomada
const pa = playMatch(A, "A");
const pb = playMatch(B, "B", 3);
const [ra, rb] = await Promise.all([pa, pb]);
console.log("pacote:", got.join(", "));
console.log("A:", ra.title, "|", ra.why, "|", ra.alts.replace(/\n/g, " / "));
console.log("B:", rb.title, "|", rb.why, "|", rb.alts.replace(/\n/g, " / "));
const opposite = { "Vitória": "Derrota", "Derrota": "Vitória", "Empate": "Empate" };
let ok = opposite[ra.title.trim()] === rb.title.trim() && ra.why === rb.why;

async function concede(page) {
  await page.click('[data-act="menu"]');
  await page.click('[data-act="concede"]');
  await page.click('.mo-acts [data-v="1"]');
}
async function skipCoach(page) {
  for (let i = 0; i < 6; i++) { const co = page.locator(".coach [data-co=next]"); if (!(await co.count())) break; await co.click().catch(() => {}); }
}
// revanche: A pede na tela de resultado; B vê o convite e entra sem código
await A.click('.res-acts [data-go="again"]');
await A.waitForSelector(".waiting", { timeout: 15000 });
await A.screenshot({ path: join(out, "A-revanche-esperando.png") });
await B.waitForSelector(".btn.rm-ready", { timeout: 20000 });
await B.screenshot({ path: join(out, "B-revanche-convite.png") });
await B.click('.res-acts [data-go="again"]', { force: true });
await Promise.all([A.waitForSelector(".mt", { timeout: 30000 }), B.waitForSelector(".mt", { timeout: 30000 })]);
const rmNames = [await A.locator(".mt").count(), await B.locator(".mt").count()];
console.log("revanche: os dois entraram", rmNames);
await skipCoach(A);
await concede(A);
await Promise.all([A.waitForSelector(".result", { timeout: 30000 }), B.waitForSelector(".result", { timeout: 30000 })]);
const rmA = await A.locator(".res-t").textContent(), rmB = await B.locator(".res-t").textContent();
console.log("revanche:", rmA, "x", rmB);
ok = ok && rmA.trim() === "Derrota" && rmB.trim() === "Vitória";
// casual: busca automática junta os dois
for (const P of [A, B]) {
  await P.click('.res-acts [data-go="home"]');
  await P.waitForSelector(".home");
  await P.click('[data-go="friend"]');
  await P.waitForSelector(".fr-auto");
}
await A.screenshot({ path: join(out, "A-casual.png") });
await B.screenshot({ path: join(out, "B-casual.png") });
for (const P of [A, B]) {
  await P.click('.fr-auto [data-go="casual"]');
  await P.waitForSelector(".deckpick");
  await P.click(".deckpick [data-ok]");
}
await Promise.all([A.waitForSelector(".mt", { timeout: 40000 }), B.waitForSelector(".mt", { timeout: 40000 })]);
console.log("casual: os dois entraram na mesma partida");
await skipCoach(B);
await concede(B);
await Promise.all([A.waitForSelector(".result", { timeout: 30000 }), B.waitForSelector(".result", { timeout: 30000 })]);
const csA = await A.locator(".res-sub").textContent(), csT = await A.locator(".res-t").textContent();
console.log("casual:", csA, csT);
await A.waitForTimeout(3000);
await A.screenshot({ path: join(out, "A-casual-resultado.png") });
ok = ok && csA.trim() === "Casual" && csT.trim() === "Vitória" && !(await A.locator(".res-elo").count());
await browser.close();
server?.close();
if (errors.length) console.log("ERROS:\n" + [...new Set(errors)].join("\n"));
console.log(ok ? "ok: resultados coerentes" : "FALHA: resultados diferentes");
process.exit(ok && !errors.length ? 0 : 1);
